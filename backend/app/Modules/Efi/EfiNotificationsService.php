<?php

namespace App\Modules\Efi;

use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Support\Js;
use App\Models\FinancialAccount;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Charges\ProviderChargeMirrorService;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Notificações da API Cobranças da Efí: o POST traz só um token; o histórico vem de `GET /v1/notification/:token`
 * (a Efí só considera a notificação entregue após essa consulta). Para cada cobrança do histórico, o estado atual
 * é lido no provedor e entra no pipeline de webhooks como evento sintético, deduplicado por cobrança + evento.
 */
class EfiNotificationsService
{
    public function __construct(
        private EfiService $efi,
        private JobsService $jobs,
        private ProviderChargeMirrorService $mirror,
    ) {}

    public function validToken(mixed $token): bool
    {
        return is_string($token) && preg_match('/^[A-Za-z0-9_-]{1,200}$/D', $token) === 1;
    }

    /** Consulta já; se a Efí não responder, a fila repete com backoff (a notificação não se perde). */
    public function receive(string $tenantId, string $accountId, string $token): array
    {
        try {
            return $this->fetch($tenantId, $accountId, $token);
        } catch (Throwable $e) {
            Log::warning("[EfiNotifications] Notificação Efí da conta $accountId será repetida: ".$e->getMessage());
            try {
                $this->jobs->enqueue('efi.notification.fetch', ['tenantId' => $tenantId, 'accountId' => $accountId, 'token' => $token, '__tenantId' => $tenantId], [
                    'jobId' => "efi-$accountId-$token-".Js::now(),
                    'delay' => 30000,
                    'attempts' => 8,
                    'backoff' => ['type' => 'exponential', 'delay' => 60000],
                ]);
            } catch (Throwable $err) {
                // Efí e fila fora ao mesmo tempo: sem 2xx a própria Efí repete; responder sucesso perderia o evento.
                Log::warning('[EfiNotifications] Falha ao enfileirar notificação Efí: '.$err->getMessage());
                throw new AppError(503, 'NOTIFICATION_RETRY', 'Notificação não processada. Reenvie.');
            }

            return ['queued' => true];
        }
    }

    public function fetch(string $tenantId, string $accountId, string $token): array
    {
        $account = FinancialAccount::admin()->where('id', $accountId)->where('tenantId', $tenantId)->where('chargeProvider', 'EFI')->where('chargeEnabled', true)->first();
        if (! $account) {
            return ['ignored' => true];
        }
        $gw = $this->efi->forAccount($account);
        if (! $gw instanceof RealEfiGateway) {
            return ['ignored' => true];
        }
        $events = $gw->notification($token);
        // Por cobrança, o evento mais recente (pelo id sequencial; a ordem do array não é garantida).
        $latest = [];
        foreach ($events as $e) {
            $chargeId = $e['identifiers']['charge_id'] ?? null;
            if ($chargeId === null || ! in_array($e['type'] ?? null, ['charge', 'carnet_charge', 'subscription_charge'], true)) {
                continue;
            }
            $key = (string) $chargeId;
            $cur = $latest[$key] ?? null;
            if ($cur === null || Js::number($e['id'] ?? null) > Js::number($cur['id'] ?? null)) {
                $latest[$key] = $e;
            }
        }
        $ingested = 0;
        foreach ($latest as $chargeId => $e) {
            $chargeId = (string) $chargeId;
            if (in_array($e['status']['current'] ?? null, ['paid', 'approved'], true) && is_numeric($e['value'] ?? null) && $e['value'] > 0) {
                $gw->rememberPaidValue($chargeId, (int) $e['value']);
            }
            $p = $gw->getPayment($chargeId);
            if ($p === null) {
                continue;
            }
            if (! Js::truthy($p['paymentDate'] ?? null) && Js::truthy($e['received_by_bank_at'] ?? null)) {
                $p['paymentDate'] = $p['clientPaymentDate'] = substr((string) $e['received_by_bank_at'], 0, 10);
            }
            $this->mirror->upsert($account, [$p]);
            $r = app(TenantAsaasService::class)->ingestRemoteState($account, 'EFI', $p, ['eventId' => "efi_{$chargeId}_{$e['id']}", 'eventAt' => $e['created_at'] ?? null]);
            if (! Js::truthy($r['duplicate'] ?? null)) {
                $ingested++;
            }
        }

        // O espelho já recebeu as cobranças consultadas: a aba Cobranças não precisa listar a Efí de novo.
        return ['events' => count($events), 'charges' => count($latest), 'ingested' => $ingested];
    }
}
