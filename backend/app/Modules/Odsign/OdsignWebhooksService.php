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
 * Webhooks de saída do ODSign (https://docs.odsign.com.br/integracoes/webhooks).
 *
 * A URL leva o escritório e um token próprio (conferido em tempo constante contra o sha256 salvo); o corpo bruto é
 * conferido pelo `X-Signature` (HMAC-SHA256 com o segredo `whsec_...`, em hexadecimal minúsculo). O evento é gravado
 * em `WebhookEvent` (único por evento, envelope, destinatário e `sent_at`, porque a mesma entrega pode chegar mais de
 * uma vez) e processado em fila: a resposta 2xx sai em poucos segundos, como o ODSign pede.
 */
class OdsignWebhooksService
{
    public const PROVIDER = 'ODSIGN';

    public const MAX_ATTEMPTS = 6;

    public function __construct(private JobsService $jobs, private OdsignEnvelopesService $envelopes) {}

    private static function tokenMatches(string $token, ?string $storedHash): bool
    {
        return $token !== '' && $storedHash !== null && $storedHash !== '' && Crypto::safeEqual($storedHash, Crypto::sha256($token));
    }

    /** @return array<string, mixed> */
    public function receive(string $tenantId, string $token, string $raw, string $signature, string $eventHeader): array
    {
        $tenant = Tenant::admin()->where('id', $tenantId)->first(['id', 'deletedAt', 'purgedAt']);
        if (! $tenant || $tenant->deletedAt || $tenant->purgedAt) {
            Log::warning("[ODSignWebhooks] Evento para escritório inexistente ou excluído $tenantId");

            return ['received' => true, 'ignored' => true];
        }
        $connection = OdsignConnection::admin()->where('tenantId', $tenantId)->first();
        if (! $connection || ! self::tokenMatches($token, $connection->webhookTokenHash)) {
            throw new AppError(401, 'WEBHOOK_UNAUTHORIZED', 'Token do webhook inválido.');
        }
        if ($connection->webhookSecretEnc === null) {
            throw new AppError(401, 'WEBHOOK_SECRET_MISSING', 'Cadastre no Orvya o segredo do webhook (whsec_...) para receber os eventos.');
        }
        $signature = strtolower(trim($signature));
        if (! preg_match('/^[0-9a-f]{64}$/D', $signature) || ! Crypto::safeEqual(Crypto::hmac(Crypto::decrypt($connection->webhookSecretEnc), $raw), $signature)) {
            throw new AppError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Assinatura do webhook inválida.');
        }
        $payload = json_decode($raw, true);
        if (! is_array($payload)) {
            throw new AppError(400, 'INVALID_PAYLOAD', 'Evento inválido.');
        }
        $event = is_string($payload['event'] ?? null) && $payload['event'] !== '' ? $payload['event'] : trim($eventHeader);
        $now = Carbon::now();
        OdsignConnection::admin()->where('id', $connection->id)->update(['lastWebhookAt' => $now, 'lastWebhookEvent' => mb_substr($event, 0, 60)]);
        if ($event === 'test.ping') {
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
                'payload' => $payload,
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
            // A conferência periódica (`odsign.sync`) alcança o envelope mesmo sem a fila.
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
            $result = Ctx::runAsTenant((string) $evt->tenantId, fn () => $this->envelopes->handleEvent($evt->eventType, $odsignId));
            WebhookEvent::admin()->where('id', $id)->update(['status' => $result, 'processedAt' => Carbon::now(), 'error' => null]);

            return $result;
        } catch (Throwable $e) {
            WebhookEvent::admin()->where('id', $id)->update(['status' => 'FAILED', 'error' => mb_substr($e->getMessage(), 0, 500)]);
            throw $e;
        }
    }
}
