<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Support\Crypto;
use App\Models\OdsignConnection;
use App\Models\Tenant;
use App\Models\WebhookEvent;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Eventos do aplicativo do ODSign ("Conectar com ODSign", docs.odsign.com.br/integracoes/aplicativos-conectados): uma
 * URL só para todos os escritórios (`POST /api/v1/webhooks/odsign`), no lugar do webhook cadastrado à mão por conta.
 *
 * O corpo bruto é conferido pelo `X-Signature` (HMAC-SHA256 com o segredo dos eventos do aplicativo, em hexadecimal
 * minúsculo); o escritório sai de `connection.id` (a conexão no ODSign), com o papel administrativo. Conexão
 * desconhecida responde 2xx com `ignored`, para o ODSign não repetir. Os eventos de envelope são gravados em
 * `WebhookEvent` (único por evento, envelope, destinatário e `sent_at`, porque a mesma entrega pode chegar mais de uma
 * vez), o estado em curso vai na hora e o resto em fila: a resposta 2xx sai em poucos segundos. `connection.revoked`
 * desfaz a conexão e avisa os administradores; `account.plan_changed` relê a conta.
 */
class OdsignWebhooksService
{
    public const PROVIDER = 'ODSIGN';

    public const MAX_ATTEMPTS = 6;

    public function __construct(private JobsService $jobs, private OdsignEnvelopesService $envelopes, private OdsignConnectionService $connections, private OdsignPlatform $platform) {}

    /** @return array<string, mixed> */
    public function receive(string $raw, string $signature, string $eventHeader, string $deliveryHeader = ''): array
    {
        $secret = $this->platform->eventsSecret();
        if ($secret === null || $secret === '') {
            throw new AppError(503, 'WEBHOOK_SECRET_MISSING', 'Os eventos do ODSign ainda não estão configurados no Orvya.');
        }
        $signature = strtolower(trim($signature));
        if (! preg_match('/^[0-9a-f]{64}$/D', $signature) || ! Crypto::safeEqual(Crypto::hmac($secret, $raw), $signature)) {
            throw new AppError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Assinatura do evento inválida.');
        }
        $payload = json_decode($raw, true);
        if (! is_array($payload)) {
            throw new AppError(400, 'INVALID_PAYLOAD', 'Evento inválido.');
        }
        $event = is_string($payload['event'] ?? null) && $payload['event'] !== '' ? $payload['event'] : trim($eventHeader);
        $connectionId = isset($payload['connection']['id']) ? (string) $payload['connection']['id'] : '';
        $connection = $connectionId !== '' ? OdsignConnection::admin()->where('odsignConnectionId', $connectionId)->first() : null;
        if (! $connection) {
            Log::info("[ODSignWebhooks] Evento {$event} de conexão desconhecida ignorado.");

            return ['received' => true, 'ignored' => true];
        }
        $tenantId = $connection->tenantId;
        $tenant = Tenant::admin()->where('id', $tenantId)->first(['id', 'deletedAt', 'purgedAt']);
        if (! $tenant || $tenant->deletedAt || $tenant->purgedAt) {
            return ['received' => true, 'ignored' => true];
        }
        $now = Carbon::now();
        OdsignConnection::admin()->where('id', $connection->id)->update(['lastWebhookAt' => $now, 'lastWebhookEvent' => mb_substr($event, 0, 60)]);
        if ($event === 'connection.revoked') {
            Ctx::runAsTenant($tenantId, fn () => $this->connections->revokedByOdsign($connection, is_string($payload['reason'] ?? null) ? $payload['reason'] : null));

            return ['received' => true];
        }
        if ($event === 'account.plan_changed') {
            try {
                $this->jobs->enqueue('odsign.account.refresh', ['__tenantId' => $tenantId], ['jobId' => "odsign-account-{$tenantId}-".$now->getTimestamp(), 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 15000]]);
            } catch (Throwable $e) {
                Log::warning("[ODSignWebhooks] Releitura da conta não enfileirada: {$e->getMessage()}");
            }

            return ['received' => true];
        }
        if (! in_array($event, OdsignCatalog::WEBHOOK_EVENTS, true)) {
            return ['received' => true, 'ignored' => true];
        }
        $envelope = is_array($payload['envelope'] ?? null) ? $payload['envelope'] : [];
        $odsignId = is_string($envelope['id'] ?? null) ? $envelope['id'] : '';
        if ($odsignId === '' || strlen($odsignId) > 64) {
            throw new AppError(400, 'INVALID_PAYLOAD', 'Evento sem envelope.');
        }
        $recipientId = is_array($payload['recipient'] ?? null) ? (string) ($payload['recipient']['id'] ?? '') : '';
        $sentAt = is_string($payload['sent_at'] ?? null) ? $payload['sent_at'] : '';
        try {
            $eventCreatedAt = $sentAt !== '' ? Carbon::parse($sentAt)->utc() : $now;
        } catch (Throwable) {
            $eventCreatedAt = $now;
        }
        try {
            $evt = WebhookEvent::admin()->create([
                'provider' => self::PROVIDER,
                'externalId' => $tenantId.':'.Crypto::sha256("$event|$odsignId|$recipientId|$sentAt"),
                'eventType' => $event,
                'payload' => $payload + ($deliveryHeader !== '' ? ['delivery' => mb_substr($deliveryHeader, 0, 40)] : []),
                'scope' => 'TENANT',
                'tenantId' => $tenantId,
                'status' => 'RECEIVED',
                'eventCreatedAt' => $eventCreatedAt,
            ]);
        } catch (UniqueConstraintViolationException) {
            return ['received' => true, 'duplicate' => true];
        }
        try {
            Ctx::runAsTenant($tenantId, fn () => $this->envelopes->applyWebhookStatus($envelope));
        } catch (Throwable $e) {
            Log::info('[ODSignWebhooks] Estado do envelope não aplicado na recepção: '.$e->getMessage());
        }
        try {
            $this->jobs->enqueue('odsign.webhook.process', ['id' => $evt->id, '__tenantId' => $tenantId], [
                'jobId' => "odsign-whk-{$evt->id}", 'attempts' => self::MAX_ATTEMPTS, 'backoff' => ['type' => 'exponential', 'delay' => 15000],
            ]);
        } catch (Throwable $e) {
            // A conferência periódica alcança o envelope que ainda está na conta: a situação final não foi gravada.
            Log::warning("[ODSignWebhooks] Falha ao enfileirar o evento {$evt->id}: {$e->getMessage()}");
        }

        return ['received' => true];
    }

    /** Processa um evento gravado: atualiza o envelope pelo ODSign e conclui o que depende dele (avisos, arquivamento). */
    public function process(string $id): string
    {
        $evt = WebhookEvent::admin()->where('id', $id)->where('provider', self::PROVIDER)->first();
        if (! $evt || in_array($evt->status, ['PROCESSED', 'IGNORED'], true) || ! $evt->tenantId) {
            return 'SKIPPED';
        }
        WebhookEvent::admin()->where('id', $id)->update(['status' => 'PROCESSING', 'attempts' => Database::raw('"attempts" + 1'), 'lastAttemptAt' => Carbon::now()]);
        $payload = is_array($evt->payload) ? $evt->payload : [];
        $odsignId = (string) ($payload['envelope']['id'] ?? '');
        try {
            $result = Ctx::runAsTenant((string) $evt->tenantId, fn () => $this->envelopes->handleEvent($evt->eventType, $odsignId, (array) ($payload['envelope'] ?? [])));
            WebhookEvent::admin()->where('id', $id)->update(['status' => $result, 'processedAt' => Carbon::now(), 'error' => null]);

            return $result;
        } catch (Throwable $e) {
            WebhookEvent::admin()->where('id', $id)->update(['status' => 'FAILED', 'error' => mb_substr($e->getMessage(), 0, 500)]);
            throw $e;
        }
    }
}
