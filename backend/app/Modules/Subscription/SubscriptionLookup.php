<?php

namespace App\Modules\Subscription;

use App\Core\Errors\Errors;
use App\Core\Services\SettingsService;
use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use Illuminate\Database\Eloquent\Builder;

/**
 * Carga da assinatura, do plano e das configurações de cobrança, extraída de SubscriptionService sem alteração de
 * comportamento: mesmas consultas, mesmo eager loading e os mesmos erros de não encontrado e de campo.
 */
class SubscriptionLookup
{
    private const TENANT_COLUMNS = 'tenant:id,name,status,document,email,trialEndsAt,deletedAt,suspendedReason';

    public function __construct(private SettingsService $settings) {}

    /** @return array{firstDueDays: int|float, minProrationValue: int|float, trialFallbackPlanCode: ?string, sendInvoiceEmails: bool, asaasNotifyPayer: bool, fine: int|float, interest: int|float} */
    public function billingGeneral(): array
    {
        $saved = $this->settings->get('billing.general', []);

        return array_merge(SubscriptionService::BILLING_DEFAULTS, is_array($saved) ? $saved : []);
    }

    public function load(string $tenantId): Subscription
    {
        $s = Subscription::admin()->with(['plan.prices', self::TENANT_COLUMNS])->where('tenantId', $tenantId)->first();
        if (! $s) {
            throw Errors::notFound('Assinatura não encontrada.', 'SUBSCRIPTION_NOT_FOUND');
        }

        return $s;
    }

    public function loadById(string $id): Subscription
    {
        $tenantId = Subscription::admin()->where('id', $id)->value('tenantId');
        if (! $tenantId) {
            throw Errors::notFound('Assinatura não encontrada.', 'SUBSCRIPTION_NOT_FOUND');
        }

        return $this->load($tenantId);
    }

    /** Início da contratação em andamento: guarda o estado anterior e separa as faturas dela das do contrato antigo. */
    public function checkoutStart(Subscription $s): ?AuditLog
    {
        return AuditLog::admin()->where('action', 'subscription.checkout.start')->where('entityId', $s->id)->orderBy('createdAt', 'desc')->first();
    }

    /**
     * Faturas em aberto da contratação aguardando pagamento. Dívida do contrato anterior, avulsa e ajuste têm outra
     * origem e não acabam com ela. Sem o registro do início, o escritório nasceu aguardando pagamento (criado pelo Super
     * Admin): não há contrato anterior, e toda mensalidade em aberto é desta contratação.
     *
     * @param  list<string>  $remoteIds  cobranças da recorrência atual no provedor
     * @return Builder<PlatformInvoice>
     */
    public function contractInvoices(Subscription $s, array $remoteIds = []): Builder
    {
        $start = $this->checkoutStart($s);

        return PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('kind', 'SUBSCRIPTION')->whereIn('status', BillingUtil::OPEN_STATUSES)
            ->when($start, static fn ($q) => $q->where(static fn ($w) => $w->whereIn('asaasPaymentId', $remoteIds)->orWhere('createdAt', '>=', $start->createdAt)));
    }

    /**
     * `pendingId`: plano da contratação em andamento, que pode ser retomado mesmo depois de sair da vitrine.
     *
     * @param  array{requirePublic?: bool, pendingId?: ?string}  $opts
     */
    public function plan(string $code, array $opts = []): Plan
    {
        $p = Plan::admin()->with('prices')->where('code', $code)->first();
        $pending = $p && $p->id === ($opts['pendingId'] ?? null);
        if (! $p || (! $pending && (! $p->isActive || (! empty($opts['requirePublic']) && ! $p->isPublic)))) {
            throw Errors::field('planCode', 'Selecione um plano.');
        }

        return $p;
    }
}
