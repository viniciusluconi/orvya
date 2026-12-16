<?php

namespace App\Modules\Alerts;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\MailService;
use App\Core\Shared\NotificationPrefs;
use App\Models\Alert;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\PushDevice;
use App\Models\UserPreference;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Notificações push do app do iPhone (APNs). Cada aviso gravado na área de notificações vira um push nos aparelhos do
 * destinatário: o job relê o aviso e reconfere vínculo, acesso e preferências na hora do envio, como o e-mail.
 * Sem a chave do APNs (config/orvya.php › apns), nada é enfileirado.
 */
class PushService
{
    public const JOB = 'push.alert.send';

    /** Corte do texto do push; o aviso completo abre no app. */
    private const BODY_MAX = 180;

    private const TITLE_MAX = 120;

    /** Avisos por job: um lote grande (faturas vencidas) não vira dezenas de pushes de uma vez. */
    private const MAX_PER_JOB = 10;

    /** Aviso mais antigo que isto (fila parada) não vira push: já chegaria fora de hora. */
    private const MAX_AGE_HOURS = 6;

    public function __construct(private JobsService $jobs, private ApnsClient $apns) {}

    public function enabled(): bool
    {
        return $this->apns->configured() || app(FcmClient::class)->configured();
    }

    /**
     * Enfileira o push dos avisos `$alertIds` de `$userId`. Dentro de transação, o job só entra na fila depois do commit
     * (sem ele, não há aviso para enviar). `$scope` diz o que reconferir no envio: `prefKey` (preferência que desliga o
     * aviso), `matterId` (processo), `activityId` (atividade), `documentId` (documento) e `consultationId` (atendimento).
     * Falha aqui não desfaz o aviso: o push é melhor esforço.
     *
     * @param  list<string>  $alertIds
     * @param  array{prefKey?: ?string, matterId?: ?string, activityId?: ?string, documentId?: ?string, consultationId?: ?string}  $scope
     */
    public function queue(string $tenantId, string $userId, array $alertIds, array $scope = []): void
    {
        $alertIds = array_values(array_unique(array_filter($alertIds)));
        if ($alertIds === [] || ! $this->enabled()) {
            return;
        }
        $data = array_filter([
            '__tenantId' => $tenantId,
            'tenantId' => $tenantId,
            'userId' => $userId,
            'alertIds' => $alertIds,
            'prefKey' => $scope['prefKey'] ?? null,
            'matterId' => $scope['matterId'] ?? null,
            'activityId' => $scope['activityId'] ?? null,
            'documentId' => $scope['documentId'] ?? null,
            'consultationId' => $scope['consultationId'] ?? null,
        ], static fn ($v) => $v !== null && $v !== '');
        Database::connection('admin')->afterCommit(function () use ($userId, $data) {
            try {
                // Sem aparelho registrado, nenhum job: a maior parte dos usuários não usa o app do iPhone.
                if (! PushDevice::admin()->where('userId', $userId)->exists()) {
                    return;
                }
                $this->jobs->enqueue(self::JOB, $data, [
                    'attempts' => 5,
                    'backoff' => ['type' => 'exponential', 'delay' => 10_000],
                    'removeOnComplete' => ['age' => 3600],
                    'removeOnFail' => ['age' => 86400],
                ]);
            } catch (Throwable $e) {
                Log::warning('Push não enfileirado: '.$e->getMessage());
            }
        });
    }

    // ------------------------------------------------------------------ aparelhos (Meu perfil, app do iPhone)

    /**
     * Cria ou atualiza o aparelho pelo token: um token que já existia passa ao usuário e à sessão atuais (troca de conta
     * no mesmo iPhone). Impersonação não registra aparelho: os avisos da pessoa iriam para o celular de quem opera.
     *
     * @param  array{token: string, environment: string, platform: string, appVersion?: ?string}  $input
     */
    public function registerDevice(array $input): void
    {
        $ctx = Ctx::get();
        if ($ctx->impersonatedBy) {
            throw Errors::notFound();
        }
        Db::adminTx(function () use ($ctx, $input) {
            if ($input['platform'] === 'ANDROID') {
                // Serializa a rotação do token com a revogação da sessão.
                $session = Db::admin()->selectOne('SELECT id FROM "Session" WHERE id = ? AND "revokedAt" IS NULL FOR UPDATE', [$ctx->sessionId]);
                if (! $session) {
                    throw Errors::notFound();
                }
                PushDevice::admin()->where('sessionId', $ctx->sessionId)->where('platform', 'ANDROID')->where('token', '!=', $input['token'])->delete();
            }
            $now = Carbon::now();
            Db::admin()->statement(<<<'SQL'
                INSERT INTO "PushDevice" ("id", "userId", "sessionId", "token", "environment", "platform", "appVersion", "createdAt", "lastSeenAt")
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT ("token") DO UPDATE SET "userId" = EXCLUDED."userId", "sessionId" = EXCLUDED."sessionId",
                  "environment" = EXCLUDED."environment", "platform" = EXCLUDED."platform", "appVersion" = EXCLUDED."appVersion",
                  "lastSeenAt" = EXCLUDED."lastSeenAt"
                SQL, [Cuid::generate(), Ctx::userId(), $ctx->sessionId, $input['token'], $input['environment'], $input['platform'], $input['appVersion'] ?? null, $now, $now]);
        });
    }

    /** Remove o aparelho, se for de quem pede. Token desconhecido ou de outra pessoa: nada muda, sem erro. */
    public function removeDevice(string $token): void
    {
        PushDevice::admin()->where('platform', 'IOS')->where('token', strtolower(trim($token)))->where('userId', Ctx::userId())->delete();
    }

    public function removeAndroidDevice(): void
    {
        PushDevice::admin()->where('sessionId', Ctx::get()->sessionId)->where('userId', Ctx::userId())->where('platform', 'ANDROID')->delete();
    }

    // ------------------------------------------------------------------ job

    /**
     * Job `push.alert.send`. Envia só o aviso que ainda existe e não foi lido, para vínculo ativo com acesso ao registro e
     * com a preferência ligada na área de notificações e no celular.
     *
     * @param  array{tenantId: string, userId: string, alertIds: list<string>, prefKey?: string, matterId?: string, activityId?: string, documentId?: string, consultationId?: string}  $data
     * @return array{sent: int, removed: int}
     */
    public function sendJob(array $data): array
    {
        $result = ['sent' => 0, 'removed' => 0];
        $tenantId = (string) $data['tenantId'];
        $userId = (string) $data['userId'];
        if (! $this->enabled()) {
            return $result;
        }
        $alerts = Alert::admin()->where('tenantId', $tenantId)->where('userId', $userId)->whereIn('id', (array) $data['alertIds'])
            ->whereNull('readAt')->where('createdAt', '>=', Carbon::now()->subHours(self::MAX_AGE_HOURS))
            ->orderBy('createdAt')->orderBy('id')->get();
        if ($alerts->isEmpty()) {
            return $result;
        }
        if ($alerts->count() > self::MAX_PER_JOB) {
            $alerts = $alerts->slice(-self::MAX_PER_JOB)->values();
        }
        $prefs = UserPreference::admin()->where('userId', $userId)->value('notificationPrefs');
        $devices = $this->devices($userId);
        if ($devices->isEmpty()) {
            return $result;
        }
        $access = [];
        $retry = null;
        $badge = null;
        foreach ($alerts as $alert) {
            $prefKey = $data['prefKey'] ?? ($alert->movementMatterId ? 'movements' : null);
            if ($prefKey !== null && (! NotificationPrefs::inAppEnabled($prefs, $prefKey) || ! NotificationPrefs::pushEnabled($prefs, $prefKey))) {
                continue;
            }
            $matterId = $alert->movementMatterId ?? ($data['matterId'] ?? null);
            $activityId = $data['activityId'] ?? null;
            $documentId = $data['documentId'] ?? null;
            $consultationId = $data['consultationId'] ?? null;
            $key = implode('|', [$matterId ?? '', $activityId ?? '', $documentId ?? '', $consultationId ?? '']);
            $access[$key] ??= MailService::recipientHasAccess($tenantId, $userId, $matterId, $activityId, documentId: $documentId, consultationId: $consultationId);
            if (! $access[$key]) {
                continue;
            }
            $badge ??= $this->unreadCount($userId);
            $payload = $this->payload($alert, $badge);
            foreach ($devices as $index => $device) {
                if ($device->platform === 'ANDROID') {
                    $fcm = app(FcmClient::class);
                    if (! $fcm->configured() || ! $device->session()->where('tenantId', $tenantId)->whereNull('revokedAt')->where('expiresAt', '>', Carbon::now())->exists()) {
                        continue;
                    }
                    try {
                        $outcome = $fcm->send($device->token, ['alertId' => $alert->id, 'tenantId' => $tenantId, 'userId' => $userId]);
                        if ($outcome === 'removed') {
                            PushDevice::admin()->where('id', $device->id)->where('sessionId', $device->sessionId)->where('token', $device->token)->delete();
                            $devices->forget($index);
                        }
                        $result[$outcome]++;
                    } catch (Throwable) {
                        $retry = 'Falha no envio pelo FCM.';
                    }

                    continue;
                }
                if (! $this->apns->configured()) {
                    continue;
                }
                $response = $this->apns->send($device->environment, $device->token, $payload, $alert->id);
                $status = $response['status'];
                if ($status === 200) {
                    $result['sent']++;
                } elseif ($status === 410 || ($status === 400 && in_array($response['reason'], ['BadDeviceToken', 'DeviceTokenNotForTopic'], true))) {
                    PushDevice::admin()->where('id', $device->id)->where('token', $device->token)->delete();
                    $devices->forget($index);
                    $result['removed']++;
                } elseif ($status === 429 || $status >= 500 || in_array($response['reason'], ['ExpiredProviderToken', 'InvalidProviderToken'], true)) {
                    $retry = "APNs respondeu $status".($response['reason'] ? " ({$response['reason']})" : '');
                } else {
                    Log::warning("Push recusado pelo APNs: $status ".($response['reason'] ?? ''));
                }
            }
        }
        if ($retry !== null) {
            // Nova tentativa do job inteiro: os aparelhos que já receberam ganham o mesmo push, que substitui o anterior
            // (apns-collapse-id é o id do aviso).
            throw new RuntimeException($retry);
        }

        return $result;
    }

    /** @return Collection<int, PushDevice> aparelhos com a sessão que os registrou ainda válida */
    private function devices(string $userId): Collection
    {
        return PushDevice::admin()->where('userId', $userId)
            ->whereHas('session', static fn ($s) => $s->whereNull('revokedAt')->where('absoluteExpiresAt', '>', Carbon::now()))
            ->orderBy('createdAt')->orderBy('id')->get(['id', 'token', 'environment', 'platform', 'sessionId']);
    }

    /** Não lidas somando os escritórios em que a pessoa tem vínculo ativo: o número do ícone do app. */
    private function unreadCount(string $userId): int
    {
        $tenants = Membership::admin()->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))->pluck('tenantId')->all();

        return $tenants === [] ? 0 : Alert::admin()->where('userId', $userId)->whereIn('tenantId', $tenants)->whereNull('readAt')->count();
    }

    /**
     * Conteúdo do push (contrato do app: OrvyaKit/Sources/OrvyaKit/Push). Andamento leva texto genérico, sem o conteúdo do
     * processo, que ficaria na tela bloqueada.
     *
     * @return array<string, mixed>
     */
    private function payload(Alert $alert, int $badge): array
    {
        $body = $alert->body;
        if ($alert->movementMatterId) {
            $title = Matter::admin()->where('id', $alert->movementMatterId)->where('tenantId', $alert->tenantId)->value('title');
            $count = count($alert->movementIds);
            $body = $title ? ($count > 1 ? 'Novos andamentos em ' : 'Novo andamento em ').$title : null;
        }
        $aps = [
            'alert' => array_filter(['title' => self::cut($alert->title, self::TITLE_MAX), 'body' => $body !== null ? self::cut($body, self::BODY_MAX) : null], static fn ($v) => $v !== null && $v !== ''),
            'sound' => 'default',
            'badge' => $badge,
            'thread-id' => $alert->category,
        ];

        return [
            'aps' => $aps,
            'alertId' => $alert->id,
            'tenantId' => $alert->tenantId,
            'link' => $alert->link,
            'movementMatterId' => $alert->movementMatterId,
        ];
    }

    private static function cut(string $text, int $max): string
    {
        $text = trim((string) preg_replace('/\s+/u', ' ', $text));

        return mb_strlen($text) > $max ? rtrim(mb_substr($text, 0, $max - 1)).'…' : $text;
    }
}
