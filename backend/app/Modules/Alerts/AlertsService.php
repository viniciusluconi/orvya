<?php

namespace App\Modules\Alerts;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Db;
use App\Core\Services\EventsService;
use App\Core\Services\MailService;
use App\Core\Shared\NotificationPrefs;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\TeamMember;
use App\Models\UserPreference;
use App\Modules\Activities\ActivityUtils;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Alertas internos: ponto único usado por todos os módulos (alerts.service.ts).
 * Cria linhas `Alert` no escritório, publica `alert.created` no SSE de cada usuário e enfileira o push do app do iPhone.
 */
class AlertsService
{
    public function __construct(private EventsService $events, private MailService $mail, private AlertMail $alertMail, private PushService $push) {}

    /** Atualiza os avisos anteriores à separação de audiências, sem reenviar SSE ou e-mail. Roda ao fim de `orvya:setup` (AlertsModule). */
    public function onModuleInit(): void
    {
        while (true) {
            $pending = Alert::admin()->whereNotNull('movementMatterId')->whereNull('movementGroupKey')->limit(100)->get(['tenantId', 'userId', 'movementMatterId']);
            if ($pending->isEmpty()) {
                return;
            }
            foreach ($pending as $row) {
                Ctx::runAsTenant($row->tenantId, fn () => Db::tx(function () use ($row) {
                    $this->lockMovementAlerts('pgsql', $row->tenantId, $row->userId, $row->movementMatterId);
                    $this->splitLegacyMovementAlert('pgsql', $row->tenantId, $row->userId, $row->movementMatterId);
                }));
            }
        }
    }

    /**
     * Persistência do alerta participa do commit; SSE é apenas uma indicação após commit.
     * Com e-mail, o chamador precisa de transação administrativa (OutboundMessage é restrito).
     *
     * @param  list<string>|string  $userIds
     * @param  array<string, mixed>  $input
     * @param  string  $connection  conexão da transação em andamento: 'admin' ou 'pgsql'
     * @param  list<callable>  $afterCommit  executar depois do commit
     */
    public function notifyInTransaction(array|string $userIds, array $input, string $connection, array &$afterCommit): int
    {
        return $this->createNotifications($userIds, $input, $connection, $afterCommit);
    }

    /**
     * Destinatários que não desligaram `$prefKey` na área de notificações (Meu perfil › Notificações), para os avisos
     * gravados em lote, fora de `notify`.
     *
     * @param  list<string>  $userIds
     * @return list<string>
     */
    public static function withInApp(array $userIds, string $prefKey): array
    {
        if ($userIds === []) {
            return [];
        }
        $off = UserPreference::admin()->whereIn('userId', $userIds)->get(['userId', 'notificationPrefs'])
            ->reject(static fn (UserPreference $p) => NotificationPrefs::inAppEnabled($p->notificationPrefs, $prefKey))
            ->pluck('userId')->flip();

        return array_values(array_filter($userIds, static fn ($id) => ! isset($off[$id])));
    }

    /** @param list<string>|string $userIds @param array<string, mixed> $input */
    public function notify(array|string $userIds, array $input): int
    {
        return $this->createNotifications($userIds, $input);
    }

    /**
     * @param  list<string>|string  $userIds
     * @param  array<string, mixed>  $input
     * @param  list<callable>|null  $afterCommit
     */
    private function createNotifications(array|string $userIds, array $input, ?string $connection = null, ?array &$afterCommit = null): int
    {
        $ids = array_values(array_unique(array_filter(is_array($userIds) ? $userIds : [$userIds], Js::truthy(...))));
        if ($ids === []) {
            return 0;
        }
        $tenantId = $input['tenantId'] ?? Ctx::get()->tenantId;
        if (! $tenantId) {
            throw new RuntimeException('AlertsService.notify sem escritório');
        }

        return Ctx::runAsTenant($tenantId, function () use ($ids, $input, $tenantId, $connection, &$afterCommit) {
            // Destinatários persistidos em tarefas/publicações podem ter perdido acesso
            // antes de o job executar. Validar antes de criar alertas ou enfileirar e-mail.
            $identity = ! empty($input['movement']) && $connection !== null ? $connection : 'admin';
            $members = Membership::on($identity)->where('tenantId', $tenantId)->whereIn('userId', $ids)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
                ->whereHas('user', static fn ($u) => $u->where('isActive', true))
                ->with('user:id,email,name')
                ->get(['userId', 'profile', 'isAdmin', 'canAccessFinancial', 'canAccessHonoraries']);
            $ids = $members->pluck('userId')->all();
            $db = $connection ?? 'pgsql';
            if (! empty($input['movement'])) {
                $movement = $input['movement'];
                $matter = Matter::on($db)->where('id', $movement['matterId'])->where('tenantId', $tenantId)->whereNull('deletedAt')->first();
                if (! $matter) {
                    return 0;
                }
                $team = $matter->teamId ? TeamMember::on($db)->where('tenantId', $tenantId)->where('teamId', $matter->teamId)->pluck('userId')->flip() : collect();
                $ids = $members->filter(static fn ($member) => Permissions::canViewMatter(MemberCtx::from($member, $matter->teamId && isset($team[$member->userId]) ? [$matter->teamId] : []), $matter))->pluck('userId')->values()->all();
                // Não permite associar ao alerta IDs de outro processo ou escritório.
                $valid = Movement::on($db)->where('tenantId', $tenantId)->where('matterId', $matter->id)->whereIn('id', $movement['movementIds'])->pluck('id')->flip();
                $input['movement'] = ['matterId' => $matter->id, 'movementIds' => array_values(array_filter($movement['movementIds'], static fn ($id) => isset($valid[$id])))];
                if ($input['movement']['movementIds'] === []) {
                    return 0;
                }
            }
            // Responsável, participante ou mencionado não ganha acesso ao registro de processo que não vê (atividade,
            // documento ou atendimento): título e conteúdo ficariam no aviso de quem recebe 404 ao abri-lo.
            $scoped = array_filter([
                [Activity::class, $input['activityId'] ?? null, ActivityUtils::visibleActivityWhere(...)],
                [Document::class, $input['documentId'] ?? null, ActivityUtils::visibleDocumentWhere(...)],
                [Consultation::class, $input['consultationId'] ?? null, ActivityUtils::visibleConsultationWhere(...)],
                [Matter::class, $input['matterId'] ?? null, ActivityUtils::visibleMatterWhere(...)],
            ], static fn ($check) => ! empty($check[1]));
            if ($scoped !== [] && $ids !== []) {
                $teams = TeamMember::on($db)->where('tenantId', $tenantId)->whereIn('userId', $ids)->get(['userId', 'teamId']);
                $visible = [];
                foreach ($members->filter(static fn ($m) => in_array($m->userId, $ids, true)) as $member) {
                    $ctx = MemberCtx::from($member, $teams->where('userId', $member->userId)->pluck('teamId')->values()->all());
                    $sees = true;
                    foreach ($scoped as [$model, $recordId, $where]) {
                        $sees = $sees && $model::on($db)->where('id', $recordId)->where('tenantId', $tenantId)->where($where($ctx))->exists();
                    }
                    if ($sees) {
                        $visible[] = $member->userId;
                    }
                }
                $ids = $visible;
            }
            if ($ids === []) {
                return 0;
            }
            // Quem entrou pelo convite e ainda não abriu o perfil não tem a linha de preferências: valem os padrões. Por isso
            // o e-mail e o nome vêm do vínculo, nunca daqui.
            $prefBy = UserPreference::on($identity)->whereIn('userId', $ids)->get()->keyBy('userId');
            $created = 0;
            $prefKey = $input['prefKey'] ?? null;
            // O que o e-mail reproduz é lido uma vez, no primeiro destinatário que o recebe.
            $content = null;
            foreach ($ids as $userId) {
                $np = ($prefBy[$userId] ?? null)?->notificationPrefs;
                $np = is_array($np) ? $np : [];
                $inApp = ! Js::truthy($prefKey) || ($np['inApp'][$prefKey] ?? null) !== false;
                if ($inApp) {
                    $body = $input['body'] ?? null;
                    $data = [
                        'tenantId' => $tenantId,
                        'userId' => $userId,
                        'category' => $input['category'],
                        'title' => mb_substr($input['title'], 0, 300),
                        'body' => $input['category'] === 'MOVEMENT' || $body === null ? $body : mb_substr($body, 0, 2000),
                        'link' => $input['link'] ?? null,
                        'important' => Js::truthy($input['important'] ?? null),
                    ];
                    if (Js::truthy($input['dedupeKey'] ?? null)) {
                        $data['dedupeKey'] = mb_substr((string) $input['dedupeKey'], 0, 300);
                    }
                    // A caixa de avisos reconfere o registro na leitura: quem deixa de vê-lo deixa de ver o aviso.
                    foreach (AlertsInboxService::SCOPES as $column => $_) {
                        if (Js::truthy($input[$column] ?? null)) {
                            $data[$column] = (string) $input[$column];
                        }
                    }
                    $grouped = $input['category'] === 'MOVEMENT' && ! empty($input['movement'])
                        ? $this->movementNotification($userId, $tenantId, $input['movement'], $data, $connection)
                        : null;
                    // Andamentos já avisados (sincronização repetida): nem notificação em tempo real nem e-mail de novo.
                    if ($grouped && ! $grouped['changed']) {
                        continue;
                    }
                    $alerts = $grouped ? $grouped['alerts'] : (isset($data['dedupeKey']) ? $this->createOnce($data, $connection) : [Alert::on($db)->create($data)]);
                    // Evento já avisado a este usuário (webhook repetido, nova sincronização): nada de novo.
                    if ($alerts === []) {
                        continue;
                    }
                    $created += count($alerts);
                    // O SSE é uma invalidação, não transporta conteúdo processual que pode ter sido revogado.
                    foreach ($alerts as $alert) {
                        $payload = ['id' => $alert->id, 'category' => $alert->category, 'title' => $alert->title, 'link' => ! empty($input['movement']) ? '/app/alerts' : $alert->link];
                        if (! empty($input['movement'])) {
                            $payload['matterId'] = $input['movement']['matterId'];
                        }
                        $publish = fn () => $this->events->publish($userId, 'alert.created', $payload, $tenantId);
                        if ($connection !== null) {
                            $afterCommit[] = $publish;
                        } else {
                            $publish();
                        }
                    }
                    // O job relê o aviso e reconfere acesso e preferências no envio (o andamento, pelo processo do aviso).
                    if ($this->push->enabled()) {
                        $scope = ['prefKey' => Js::truthy($prefKey) ? $prefKey : null, 'activityId' => $input['activityId'] ?? null]
                            + array_filter(['documentId' => $input['documentId'] ?? null, 'consultationId' => $input['consultationId'] ?? null, 'matterId' => $input['matterId'] ?? null], Js::truthy(...));
                        $push = fn () => $this->push->queue($tenantId, $userId, array_map(static fn (Alert $alert) => $alert->id, $alerts), $scope);
                        if ($connection !== null) {
                            $afterCommit[] = $push;
                        } else {
                            $push();
                        }
                    }
                }
                $member = $members->firstWhere('userId', $userId);
                $user = $member?->user;
                if (! empty($input['email']) && Js::truthy($user?->email) && (! Js::truthy($prefKey) || NotificationPrefs::emailPrefEnabled($np['email'] ?? null, $prefKey))) {
                    $mail = $this->alertEmail($input, $content, $member, (string) $user->name, $tenantId, $db);
                    $this->queueEmail($input, $mail, $userId, $user->email, $tenantId, $prefKey, $connection, $afterCommit);
                }
            }

            return $created;
        });
    }

    /**
     * A notificação completa e o registro a que ela se refere (`AlertMail`), conforme as permissões do destinatário. Se a
     * montagem falhar, sai o e-mail anterior, só com o convite para abrir as notificações: o aviso não se perde e a
     * transação de quem notificou (a coleta de andamentos, por exemplo) não é desfeita.
     *
     * @param  array<string, mixed>  $input
     * @param  array<string, mixed>|null  $content  lido no primeiro destinatário e reaproveitado nos demais
     * @return array{subject: string, html: string}
     */
    private function alertEmail(array $input, ?array &$content, ?object $member, string $name, string $tenantId, string $db): array
    {
        try {
            // Savepoint: uma consulta com erro não invalida a transação de quem notificou.
            return Database::connection($db)->transaction(function () use ($input, &$content, $member, $name, $tenantId, $db) {
                $content ??= $this->alertMail->prepare($input, $tenantId, $db);

                return $member ? $this->alertMail->render($content, $input, $name, $member, $tenantId, $db) : AlertMail::fallback($input);
            });
        } catch (Throwable $e) {
            Log::warning('E-mail do aviso sem o conteúdo completo: '.$e->getMessage());
        }

        return AlertMail::fallback($input);
    }

    /**
     * @param  array<string, mixed>  $input
     * @param  array{subject: string, html: string}  $mail
     * @param  list<callable>|null  $afterCommit
     */
    private function queueEmail(array $input, array $mail, string $userId, string $email, string $tenantId, ?string $prefKey, ?string $connection, ?array &$afterCommit): void
    {
        $category = strtolower($input['category']);
        $message = [
            'to' => $email,
            'subject' => $mail['subject'],
            'html' => $mail['html'],
            'template' => "alert.$category",
            'tenantId' => $tenantId,
            // O e-mail reproduz o conteúdo: no envio, o MailService confere de novo o vínculo, o acesso e a preferência.
            'authorization' => array_filter(['userId' => $userId, 'prefKey' => $prefKey, 'activityId' => $input['activityId'] ?? null, 'documentId' => $input['documentId'] ?? null, 'consultationId' => $input['consultationId'] ?? null, 'matterId' => $input['matterId'] ?? null], Js::truthy(...)),
        ];
        $dedupeKey = null;
        if (! empty($input['movement'])) {
            $message['authorization'] = ['userId' => $userId, 'matterId' => $input['movement']['matterId'], 'prefKey' => $prefKey ?? 'movements'];
            $movementIds = $input['movement']['movementIds'];
            sort($movementIds, SORT_STRING);
            $dedupeKey = "movement:$tenantId:$userId:".implode(',', $movementIds);
        }
        if ($connection !== null) {
            $out = $this->mail->persist($message, $connection, $dedupeKey);
            $afterCommit[] = fn () => $this->mail->enqueuePersisted($out);

            return;
        }
        try {
            $out = $this->mail->persist($message, 'admin', $dedupeKey);
            $this->mail->enqueuePersisted($out);
        } catch (Throwable $e) {
            Log::warning('Falha ao enfileirar e-mail de alerta: '.$e->getMessage());
        }
    }

    /**
     * Aviso único por evento e usuário (`dedupeKey`): a trava e a conferência evitam o segundo aviso quando o mesmo
     * evento chega duas vezes ao mesmo tempo; o índice único do banco é a última garantia.
     *
     * @param  array<string, mixed>  $data
     * @return list<Alert>
     */
    private function createOnce(array $data, ?string $transaction): array
    {
        $save = static function (string $conn) use ($data): array {
            Database::connection($conn)->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["{$data['tenantId']}:alert-dedupe:{$data['userId']}:{$data['dedupeKey']}"]);
            if (Alert::on($conn)->where('tenantId', $data['tenantId'])->where('userId', $data['userId'])->where('dedupeKey', $data['dedupeKey'])->exists()) {
                return [];
            }

            return [Alert::on($conn)->create($data)];
        };

        return $transaction !== null ? $save($transaction) : Ctx::runAsTenant($data['tenantId'], static fn () => Db::tx(static fn () => $save('pgsql')));
    }

    /**
     * @param  array{matterId: string, movementIds: list<string>}  $movement
     * @param  array<string, mixed>  $data
     * @return array{alerts: list<Alert>, changed: bool}
     */
    private function movementNotification(string $userId, string $tenantId, array $movement, array $data, ?string $transaction): array
    {
        $save = function (string $conn) use ($userId, $tenantId, $movement, $data) {
            $matterId = $movement['matterId'];
            $this->lockMovementAlerts($conn, $tenantId, $userId, $matterId);
            $this->splitLegacyMovementAlert($conn, $tenantId, $userId, $matterId);
            $previous = Alert::on($conn)->where('tenantId', $tenantId)->where('userId', $userId)->where('movementMatterId', $matterId)->get();
            $received = [];
            foreach ($previous as $alert) {
                foreach ($alert->movementIds as $id) {
                    $received[$id] = true;
                }
            }
            $fresh = array_values(array_filter($movement['movementIds'], static fn ($id) => ! isset($received[$id])));
            if ($fresh === []) {
                return ['alerts' => [], 'changed' => false];
            }
            $ordinary = $previous->first(static fn ($alert) => $alert->movementGroupKey === "matter:$matterId");
            $all = [...($ordinary?->movementIds ?? []), ...$fresh];
            $movements = $this->movementContents($conn, $tenantId, $matterId, $all);
            $groups = MovementNotifications::movementNotificationGroups($matterId, $all, $movements);
            $freshIds = array_flip($fresh);
            $alerts = [];
            foreach ($groups as $group) {
                if (! array_filter($group['movementIds'], static fn ($id) => isset($freshIds[$id]))) {
                    continue;
                }
                $old = $previous->first(static fn ($alert) => $alert->movementGroupKey === $group['key']);
                $grouped = array_merge($data, [
                    'title' => $group['title'],
                    'body' => $group['body'] ?? $data['body'],
                    'link' => $group['link'] ?? $data['link'],
                    'important' => $data['important'] || $group['important'],
                    'movementIds' => $group['movementIds'],
                    'movementMatterId' => $matterId,
                    'movementGroupKey' => $group['key'],
                ]);
                if ($old) {
                    $old->update(array_merge($grouped, [
                        'important' => $old->important || $grouped['important'],
                        'readAt' => null,
                        'createdAt' => Carbon::createFromTimestampMsUTC(max(Js::now(), $old->createdAt->getTimestampMs() + 1)),
                    ]));
                    $alerts[] = $old;
                } else {
                    $alerts[] = Alert::on($conn)->create($grouped);
                }
            }

            return ['alerts' => $alerts, 'changed' => $alerts !== []];
        };

        return $transaction !== null ? $save($transaction) : Ctx::runAsTenant($tenantId, static fn () => Db::tx(static fn () => $save('pgsql')));
    }

    private function lockMovementAlerts(string $conn, string $tenantId, string $userId, string $matterId): void
    {
        Database::connection($conn)->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:movement-alert:$userId:$matterId"]);
    }

    /** @param list<string> $movementIds */
    private function movementContents(string $conn, string $tenantId, string $matterId, array $movementIds): mixed
    {
        return Movement::on($conn)->where('tenantId', $tenantId)->where('matterId', $matterId)->whereIn('id', $movementIds)->where('source', 'AUTOMATIC')
            ->orderByDesc('occurredAt')->orderByDesc('createdAt')->orderByDesc('id')->get(['id', 'contentHtml']);
    }

    private function splitLegacyMovementAlert(string $conn, string $tenantId, string $userId, string $matterId): void
    {
        /** @var Alert|null $legacy */
        $legacy = Alert::on($conn)->where('tenantId', $tenantId)->where('userId', $userId)->where('movementMatterId', $matterId)->whereNull('movementGroupKey')->first();
        if (! $legacy) {
            return;
        }
        $movements = $this->movementContents($conn, $tenantId, $matterId, $legacy->movementIds);
        $groups = MovementNotifications::movementNotificationGroups($matterId, $legacy->movementIds, $movements);
        foreach ($groups as $index => $group) {
            $grouped = [
                'tenantId' => $legacy->tenantId, 'userId' => $legacy->userId, 'category' => $legacy->category, 'readAt' => $legacy->readAt, 'createdAt' => $legacy->createdAt,
                'movementMatterId' => $legacy->movementMatterId,
                'important' => $legacy->important || $group['important'],
                'movementGroupKey' => $group['key'],
                'movementIds' => $group['movementIds'],
                'handledMovementIds' => array_values(array_filter($legacy->handledMovementIds, static fn ($id) => in_array($id, $group['movementIds'], true))),
                'title' => $group['movementIds'] !== [] ? $group['title'] : $legacy->title,
                'body' => $group['body'] ?? $legacy->body,
                'link' => $group['link'] ?? $legacy->link,
            ];
            if ($index === 0) {
                Alert::on($conn)->where('id', $legacy->id)->where('tenantId', $tenantId)->firstOrFail()->update($grouped);
            } else {
                Alert::on($conn)->create($grouped);
            }
        }
    }
}
