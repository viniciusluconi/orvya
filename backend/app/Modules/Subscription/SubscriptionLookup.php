<?php

namespace App\Modules\Subscription;

use App\Core\Errors\Errors;
use App\Core\Services\SettingsService;
use App\Models\Plan;
use App\Models\Subscription;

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

    /** @param array{requirePublic?: bool, allowArchivedId?: ?string} $opts */
    public function plan(string $code, array $opts = []): Plan
    {
        $p = Plan::admin()->with('prices')->where('code', $code)->first();
        if (! $p || (! $p->isActive && $p->id !== ($opts['allowArchivedId'] ?? null)) || (! empty($opts['requirePublic']) && ! $p->isPublic)) {
            throw Errors::field('planCode', 'Selecione um plano.');
        }

        return $p;
    }
}
