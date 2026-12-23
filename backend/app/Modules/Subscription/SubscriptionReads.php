<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Support\Js;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;

/**
 * Leituras da assinatura para o escritório, extraídas de SubscriptionService sem alteração de comportamento:
 * panorama atual, lista de faturas e os meios de pagamento de uma fatura em aberto. O cache do PIX e a gravação
 * da linha digitável do boleto ficam exatamente como estavam, com as mesmas chaves e os mesmos TTLs.
 */
class SubscriptionReads
{
    public function __construct(
        private PlanLimitsService $limits,
        private SubscriptionLookup $lookup,
        private SubscriptionViews $views,
        private SubscriptionGateway $gateway,
    ) {}

    /** GET /subscription (admin do escritório). */
    public function current(?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $s = $this->lookup->load($tenantId);
        $t = Tenant::admin()->findOrFail($tenantId);
        $summary = $this->limits->summary($tenantId);
        $mode = $this->gateway->asaas()->platformConfig()['mode'];
        $open = PlatformInvoice::admin()->where('tenantId', $tenantId)->whereIn('status', B::OPEN_STATUSES)->orderBy('dueDate')->get();
        $daysLeft = $t->trialEndsAt ? max(0, (int) ceil(($t->trialEndsAt->getTimestampMs() - Js::now()) / 86400000)) : null;
        $overdue = $open->firstWhere('status', 'OVERDUE');

        return [
            'mode' => $mode,
            // A fatura pode ser paga com cartão aqui mesmo (POST /subscription/invoices/:id/card), sem a página do Asaas.
            'cardInApp' => true,
            'tenant' => [
                'id' => $t->id,
                'name' => $t->name,
                'document' => $t->document,
                'email' => $t->email,
                'status' => $t->status,
                'trialEndsAt' => $t->trialEndsAt,
                'trialDaysLeft' => $t->status === 'TRIAL' ? $daysLeft : null,
                'readOnly' => $t->status === 'SUSPENDED' || $t->status === 'CANCELED' || ($t->status === 'TRIAL' && $t->trialEndsAt && $t->trialEndsAt->lt(Carbon::now())),
                'suspendedReason' => $t->suspendedReason,
            ],
            'subscription' => $this->views->subscriptionView($s),
            'limits' => $summary['limits'],
            'usage' => $summary['usage'],
            'openInvoice' => $open->first() ? SubscriptionViews::invoiceView($open->first(), $mode) : null,
            'overdueInvoice' => $overdue ? SubscriptionViews::invoiceView($overdue, $mode) : null,
        ];
    }

    public function invoices(?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $mode = $this->gateway->asaas()->platformConfig()['mode'];

        return PlatformInvoice::admin()->where('tenantId', $tenantId)->orderBy('dueDate', 'desc')->orderBy('createdAt', 'desc')->limit(200)->get()
            ->map(static fn (PlatformInvoice $i) => SubscriptionViews::invoiceView($i, $mode))->all();
    }

    /** O PIX guardado vale para o valor e o vencimento em que foi lido. */
    public static function pixCacheKey(PlatformInvoice $inv): string
    {
        return "asaas:pix:{$inv->asaasPaymentId}:".B::money2($inv->value).':'.B::isoOf($inv->dueDate);
    }

    public function invoicePix(string $invoiceId, ?string $tenantId = null): mixed
    {
        $inv = PlatformInvoice::admin()->find($invoiceId);
        if (! $inv || ($tenantId && $inv->tenantId !== $tenantId)) {
            throw Errors::notFound('Fatura não encontrada.');
        }
        if (! in_array($inv->status, ['PENDING', 'OVERDUE'], true)) {
            throw Errors::conflict('INVOICE_NOT_PAYABLE', 'Esta fatura não está disponível para um novo pagamento.');
        }
        if (! Js::truthy($inv->asaasPaymentId) || ! in_array($inv->billingType, ['PIX', 'UNDEFINED', null], true)) {
            throw Errors::conflict('NOT_PIX', 'Esta fatura não aceita PIX.');
        }
        $cacheKey = self::pixCacheKey($inv);
        $redis = Redis::connection();
        $cached = $redis->get($cacheKey);
        if ($cached) {
            $value = json_decode($cached, true);
            if (empty($value['expirationDate']) || Carbon::parse($value['expirationDate'])->getTimestampMs() > Js::now()) {
                return $value;
            }
            $redis->del($cacheKey);
        }
        // Fatura de outro ambiente (`sim_…` × real): 409 claro, em vez de um PIX fictício ou de "indisponível".
        $pix = B::arr($this->gateway->asaas()->platform($inv->asaasPaymentId)->pixQrCode($inv->asaasPaymentId));
        if (! $pix) {
            throw Errors::upstream('PIX indisponível para esta fatura.');
        }
        $ttl = ! empty($pix['expirationDate']) ? min(3600, (int) floor((Carbon::parse($pix['expirationDate'])->getTimestampMs() - Js::now()) / 1000)) : 3600;
        if ($ttl > 0) {
            $redis->set($cacheKey, json_encode($pix, Controller::JSON_FLAGS), 'EX', $ttl);
        }

        return $pix;
    }

    /** Linha digitável do boleto, consultada uma vez e guardada na fatura (o vencimento ou valor novo a descarta). */
    public function invoiceBoleto(string $invoiceId, ?string $tenantId = null): array
    {
        $inv = PlatformInvoice::admin()->find($invoiceId);
        if (! $inv || ($tenantId && $inv->tenantId !== $tenantId)) {
            throw Errors::notFound('Fatura não encontrada.');
        }
        if (! in_array($inv->status, ['PENDING', 'OVERDUE'], true)) {
            throw Errors::conflict('INVOICE_NOT_PAYABLE', 'Esta fatura não está disponível para um novo pagamento.');
        }
        if (! Js::truthy($inv->asaasPaymentId) || ! in_array($inv->billingType, ['BOLETO', 'UNDEFINED', null], true)) {
            throw Errors::conflict('NOT_BOLETO', 'Esta fatura não aceita boleto.');
        }
        $identificationField = $inv->identificationField;
        if (! Js::truthy($identificationField)) {
            // Só no ambiente da cobrança: o simulado inventaria uma linha para a cobrança real, e ela ficaria gravada.
            $identificationField = B::arr($this->gateway->asaas()->platform($inv->asaasPaymentId)->identificationField($inv->asaasPaymentId))['identificationField'] ?? null;
            if (! Js::truthy($identificationField)) {
                throw Errors::upstream('A linha digitável ainda não está disponível. Use o boleto em PDF ou tente novamente em instantes.');
            }
            $inv->update(['identificationField' => $identificationField]);
        }

        return ['identificationField' => $identificationField, 'bankSlipUrl' => $inv->bankSlipUrl, 'dueDate' => $inv->dueDate, 'value' => B::money2($inv->value)];
    }
}
