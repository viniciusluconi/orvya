<?php

namespace App\Modules\Asaas;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\FinancialAccount;
use App\Models\WebhookEvent;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Pipeline único de webhooks Asaas (doc 06 §A.6): persiste `WebhookEvent` (único por provider+externalId),
 * enfileira `asaas.webhook.process` e processa de forma idempotente (claim atômico RECEIVED|FAILED → PROCESSING).
 * Usado pelos endpoints públicos, pelo simulador e pela conciliação (eventos sintéticos).
 *
 * Singleton (AsaasModule): os handlers por escopo vivem nesta instância. O ODSign grava os eventos dele na mesma tabela e
 * tem tratador próprio (por provedor): a varredura e o reprocessamento valem para os dois.
 */
class WebhooksService
{
    public const MAX_WEBHOOK_ATTEMPTS = 8;

    /** Lease do processamento: o `sweep` retoma um evento `PROCESSING` sem renovação há mais que isso (REV-022). */
    public const LEASE_SECONDS = 600;

    /** Lease em segundos (os testes encurtam). */
    public static int $leaseSeconds = self::LEASE_SECONDS;

    /** Formato das colunas timestamp(3): o token CAS precisa bater em milissegundos. */
    private const STAMP = 'Y-m-d H:i:s.v';

    /** @var array<string, callable(WebhookEvent): string> */
    private array $handlers = [];

    public function __construct(private JobsService $jobs) {}

    /**
     * @param  string  $key  escopo (TENANT, PLATFORM) ou provedor com tratador próprio, que vale antes do escopo
     * @param  callable(WebhookEvent): string  $handler  devolve PROCESSED, IGNORED ou IGNORED_STALE
     */
    public function registerHandler(string $key, callable $handler): void
    {
        $this->handlers[$key] = $handler;
    }

    /** Converte "2026-10-26 10:15:03" (horário de Brasília) ou ISO em data. */
    public static function parseAsaasDate(mixed $v): ?Carbon
    {
        if (! Js::truthy($v) || ! is_string($v)) {
            return null;
        }
        if (preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/D', $v)) {
            return self::parseOrNull(str_replace(' ', 'T', $v).'-03:00');
        }
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/D', $v)) {
            return self::parseOrNull("{$v}T00:00:00Z");
        }

        return self::parseOrNull($v);
    }

    private static function parseOrNull(string $v): ?Carbon
    {
        try {
            return Carbon::parse($v)->utc();
        } catch (Throwable) {
            return null;
        }
    }

    /** Id da cobrança (ou da assinatura) do evento, só quando é texto. */
    private static function refOf(array $p): ?string
    {
        foreach (['payment', 'subscription'] as $key) {
            $id = is_array($p[$key] ?? null) ? ($p[$key]['id'] ?? null) : null;
            if (is_string($id) || is_int($id)) {
                return (string) $id;
            }
        }

        return null;
    }

    private static function stamp(?int $ms = null): string
    {
        return Carbon::createFromTimestampMsUTC($ms ?? Js::now())->format(self::STAMP);
    }

    private static function stampOf(?Carbon $at): ?string
    {
        return $at?->copy()->utc()->format(self::STAMP);
    }

    /**
     * Persiste o evento; duplicado → `['duplicate' => true]` sem reprocessar.
     *
     * @param  array{scope: string, provider?: string, tenantId?: ?string, accountId?: ?string, payload: mixed}  $input
     * @param  array{inline?: bool|string}  $opts  `inline`: true processa após a resposta; 'await' processa agora; false só enfileira
     * @return array{duplicate: bool, id: ?string}
     */
    public function ingest(array $input, array $opts = ['inline' => true]): array
    {
        $p = is_array($input['payload'] ?? null) ? $input['payload'] : [];
        // `id` e `event` textuais: lista ou objeto no lugar viraria "Array" (ou erro 500) na chave de idempotência.
        if (! Js::truthy($p['id'] ?? null) || ! Js::truthy($p['event'] ?? null) || ! (is_string($p['id']) || is_int($p['id'])) || ! is_string($p['event'])) {
            throw new AppError(400, 'INVALID_PAYLOAD', 'Evento inválido.');
        }
        // Dados de cartão ficam só no Asaas: o token (enviado quando a tokenização está ativa) nunca é gravado com o evento.
        if (is_array($p['payment'] ?? null) && is_array($p['payment']['creditCard'] ?? null)) {
            unset($p['payment']['creditCard']['creditCardToken']);
        }
        $provider = $input['provider'] ?? 'ASAAS';
        $scope = $input['scope'];
        $tenantId = $input['tenantId'] ?? null;
        $accountId = $input['accountId'] ?? null;
        $externalId = $scope === 'TENANT' ? "$tenantId:{$p['id']}" : (string) $p['id'];
        $account = $scope === 'TENANT' && Js::truthy($tenantId) && Js::truthy($accountId)
            ? FinancialAccount::admin()->where('id', $accountId)->where('tenantId', $tenantId)->first(['id'])
            : null;
        $invalidAccount = $scope === 'TENANT' && ! $account;
        try {
            $evt = WebhookEvent::admin()->create([
                'provider' => $provider,
                'externalId' => $externalId,
                'eventType' => (string) $p['event'],
                'payload' => $p,
                'scope' => $scope,
                'tenantId' => $tenantId,
                'accountId' => $account?->id,
                'status' => $invalidAccount ? 'IGNORED' : 'RECEIVED',
                'error' => $invalidAccount ? 'Conta inexistente ou fora do escritório.' : null,
                'eventCreatedAt' => self::parseAsaasDate($p['dateCreated'] ?? null) ?? Carbon::now(),
                'paymentRef' => self::refOf($p),
            ]);
        } catch (UniqueConstraintViolationException) {
            return ['duplicate' => true, 'id' => null];
        }
        // Eventos inválidos ficam registrados, mas não criam referência cruzada nem
        // seguem para a fila. Preserva o contrato de ingestão/auditoria de rejeitados.
        if ($invalidAccount) {
            return ['duplicate' => false, 'id' => $evt->id];
        }
        try {
            $this->jobs->enqueue('asaas.webhook.process', ['id' => $evt->id, '__tenantId' => $evt->tenantId], [
                'jobId' => "whk-{$evt->id}", 'delay' => 15000, 'attempts' => self::MAX_WEBHOOK_ATTEMPTS, 'backoff' => ['type' => 'exponential', 'delay' => 30000],
            ]);
        } catch (Throwable $e) {
            Log::warning("[AsaasWebhooks] Falha ao enfileirar webhook {$evt->id}: {$e->getMessage()}");
        }
        $inline = $opts['inline'] ?? false;
        if ($inline === 'await') {
            $this->processQuietly($evt->id);
        } elseif ($inline === true) {
            $this->afterResponse($evt->id);
        }

        return ['duplicate' => false, 'id' => $evt->id];
    }

    /** `setImmediate` do original: roda depois de responder, sem atrasar o 200 do provedor. */
    private function afterResponse(string $id): void
    {
        $ran = false;
        app()->terminating(function () use ($id, &$ran): void {
            if (! $ran) {
                $ran = true;
                $this->processQuietly($id);
            }
        });
    }

    private function processQuietly(string $id): void
    {
        try {
            $this->process($id);
        } catch (Throwable) {
            // a fila repete; o estado já ficou registrado no evento
        }
    }

    /**
     * Processa um evento (idempotente). Lança erro para a fila repetir; após 8 tentativas fica FAILED.
     *
     * @return array{status: string, skipped?: bool}
     */
    public function process(string $id): array
    {
        $attemptAt = self::stamp();
        $claimed = WebhookEvent::admin()->where('id', $id)->whereIn('status', ['RECEIVED', 'FAILED'])->where('attempts', '<', self::MAX_WEBHOOK_ATTEMPTS)
            ->update(['status' => 'PROCESSING', 'lastAttemptAt' => $attemptAt, 'attempts' => Db::admin()->raw('"attempts" + 1')]);
        if (! $claimed) {
            return ['status' => WebhookEvent::admin()->where('id', $id)->value('status') ?? 'NOT_FOUND', 'skipped' => true];
        }
        $evt = WebhookEvent::admin()->findOrFail($id);
        $owned = static fn (string $token) => WebhookEvent::admin()->where('id', $id)->where('status', 'PROCESSING')->where('attempts', $evt->attempts)->where('lastAttemptAt', $token);
        // A lease é renovada enquanto o handler roda (REV-022); o CAS final usa o `lastAttemptAt` vigente.
        $lease = WebhookLease::start($id, (int) $evt->attempts, $attemptAt);
        try {
            $handler = $this->handlers[$evt->provider] ?? $this->handlers[$evt->scope] ?? null;
            $result = $handler ? $handler($evt) : 'IGNORED';
        } catch (Throwable $e) {
            $token = $lease->stop();
            $msg = mb_substr($e->getMessage(), 0, 2000);
            $failed = $evt->attempts >= self::MAX_WEBHOOK_ATTEMPTS;
            $owned($token)->update(['status' => $failed ? 'FAILED' : 'RECEIVED', 'error' => $msg]);
            Log::warning("[AsaasWebhooks] Webhook $id ({$evt->eventType}) falhou (tentativa {$evt->attempts}): $msg");
            throw $e;
        }
        $completed = $owned($lease->stop())->update(['status' => $result, 'processedAt' => self::stamp(), 'error' => null]);
        if (! $completed) {
            return ['status' => WebhookEvent::admin()->where('id', $id)->value('status') ?? 'NOT_FOUND', 'skipped' => true];
        }

        return ['status' => $result];
    }

    /**
     * Reprocessa eventos parados (API reiniciada antes do processamento ou worker ausente).
     *
     * @return array{swept: int}
     */
    public function sweep(): array
    {
        $now = Js::now();
        $receivedBefore = self::stamp($now - 2 * 60000);
        $leaseBefore = self::stamp($now - self::$leaseSeconds * 1000);
        $cursor = null;
        $n = 0;
        for (; ;) {
            $query = WebhookEvent::admin()->where(static function ($q) use ($receivedBefore, $leaseBefore) {
                $q->where(static fn ($a) => $a->where('status', 'RECEIVED')->where('receivedAt', '<', $receivedBefore)->where('attempts', '<', self::MAX_WEBHOOK_ATTEMPTS))
                    ->orWhere(static fn ($a) => $a->where('status', 'PROCESSING')->where('lastAttemptAt', '<', $leaseBefore));
            });
            if ($cursor !== null) {
                $query->where(static function ($q) use ($cursor) {
                    $q->where('receivedAt', '>', $cursor['receivedAt'])->orWhere(static fn ($a) => $a->where('receivedAt', $cursor['receivedAt'])->where('id', '>', $cursor['id']));
                });
            }
            $stuck = $query->orderBy('receivedAt')->orderBy('id')->limit(200)->get();
            if ($stuck->isEmpty()) {
                break;
            }
            $last = $stuck->last();
            $cursor = ['receivedAt' => self::stampOf($last->receivedAt), 'id' => $last->id];
            foreach ($stuck as $e) {
                if ($e->status === 'PROCESSING') {
                    // O snapshot pode ter sido concluído/retomado por outro worker após a consulta.
                    $expired = WebhookEvent::admin()->where('id', $e->id)->where('status', 'PROCESSING')->where('attempts', $e->attempts)->where('lastAttemptAt', self::stampOf($e->lastAttemptAt))
                        ->update(['status' => $e->attempts >= self::MAX_WEBHOOK_ATTEMPTS ? 'FAILED' : 'RECEIVED', 'error' => 'Processamento interrompido; lease expirou.']);
                    if (! $expired) {
                        continue;
                    }
                }
                $this->processQuietly($e->id);
                $n++;
            }
            if ($stuck->count() < 200) {
                break;
            }
        }

        return ['swept' => $n];
    }

    /**
     * Reprocessamento manual (FAILED/IGNORED_STALE/IGNORED).
     *
     * @return array{status: string, skipped?: bool, error?: string}|null
     */
    public function reprocess(string $id): ?array
    {
        $r = WebhookEvent::admin()->where('id', $id)->whereIn('status', ['FAILED', 'IGNORED_STALE', 'IGNORED', 'RECEIVED'])->update(['status' => 'RECEIVED', 'attempts' => 0, 'error' => null]);
        if (! $r) {
            return null;
        }
        try {
            return $this->process($id);
        } catch (Throwable $e) {
            return ['status' => 'RECEIVED', 'error' => $e->getMessage()];
        }
    }

    /** Compara o token do header com o hash armazenado em tempo constante. */
    public function tokenMatches(?string $headerToken, ?string $storedHash): bool
    {
        if (! Js::truthy($headerToken) || ! Js::truthy($storedHash)) {
            return false;
        }

        return Crypto::safeEqual(Crypto::sha256($headerToken), $storedHash);
    }
}
