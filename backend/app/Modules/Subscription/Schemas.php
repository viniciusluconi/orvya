<?php

namespace App\Modules\Subscription;

use App\Core\Shared\Schemas\Common;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use App\Modules\Coupons\Schemas as CouponSchemas;

/**
 * Plano de uso / assinatura do escritório e cobranças da plataforma no Super Admin
 * (packages/shared/src/schemas/subscription.ts, parte A1; as cobranças do escritório ficam no módulo Asaas).
 */
final class Schemas
{
    /**
     * Formas de pagamento do plano: a forma é escolhida na contratação (ou trocada depois) e vale para todas as faturas.
     * Cartão é pago na página segura do provedor; no Asaas a recorrência segue `UNDEFINED` (ver `hostedBillingType`).
     */
    public const BILLING_TYPES = ['PIX', 'BOLETO', 'CREDIT_CARD'];

    public const DEFAULT_BILLING_TYPE = 'PIX';

    public const BILLING_TYPE_LABEL = ['PIX' => 'PIX', 'BOLETO' => 'Boleto', 'CREDIT_CARD' => 'Cartão de crédito'];

    public const SUBSCRIPTION_STATUS_LABEL = [
        'TRIAL' => 'Trial', 'PENDING_PAYMENT' => 'Aguardando pagamento', 'ACTIVE' => 'Ativa', 'PAST_DUE' => 'Inadimplente',
        'SUSPENDED' => 'Suspensa', 'CANCELED' => 'Cancelada',
    ];

    public const INVOICE_STATUS_LABEL = [
        'PENDING' => 'Em aberto', 'AWAITING_RISK_ANALYSIS' => 'Em análise', 'CONFIRMED' => 'Confirmada', 'RECEIVED' => 'Recebida',
        'RECEIVED_IN_CASH' => 'Recebida em dinheiro', 'OVERDUE' => 'Vencida', 'REFUND_REQUESTED' => 'Estorno solicitado',
        'REFUND_IN_PROGRESS' => 'Estorno em andamento', 'REFUNDED' => 'Estornada', 'CHARGEBACK_REQUESTED' => 'Chargeback',
        'CHARGEBACK_DISPUTE' => 'Disputa de chargeback', 'AWAITING_CHARGEBACK_REVERSAL' => 'Aguardando reversão', 'CANCELED' => 'Cancelada',
    ];

    public const INVOICE_PAID = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'];

    public const INVOICE_OPEN = ['PENDING', 'AWAITING_RISK_ANALYSIS', 'OVERDUE'];

    public const INVOICE_KIND_LABEL = ['SUBSCRIPTION' => 'Assinatura', 'PRORATION' => 'Pro-rata', 'MANUAL' => 'Avulsa'];

    public const ADDON_TYPES = ['WHATSAPP_INTEGRATION', 'EXTRA_USER', 'EXTRA_STORAGE'];

    public const ADDON_LABEL = [
        'WHATSAPP_INTEGRATION' => 'Integração WhatsApp', 'EXTRA_USER' => 'Usuário adicional', 'EXTRA_STORAGE' => 'Armazenamento adicional (GB)',
    ];

    /** Rótulos dos limites do plano (schemas/superadmin.ts). */
    public const LIMIT_LABEL = [
        'maxUsers' => 'Usuários', 'storageBytes' => 'Armazenamento', 'monitoredLawsuits' => 'Processos monitorados', 'publicationNames' => 'Nomes de publicação',
    ];

    private const BILLING_TYPE_ERROR = 'Selecione PIX, boleto ou cartão de crédito.';

    public static function isBillingType(mixed $v): bool
    {
        return in_array($v, self::BILLING_TYPES, true);
    }

    /** Preferência gravada da assinatura; valores legados (`UNDEFINED`) caem no padrão. */
    public static function planBillingType(mixed $v): string
    {
        return self::isBillingType($v) ? $v : self::DEFAULT_BILLING_TYPE;
    }

    /**
     * Rótulo da forma de uma fatura do plano. `UNDEFINED` é a forma remota da fatura paga na página segura do provedor
     * (cartão) ou de faturas legadas; exibe a preferência da assinatura quando conhecida.
     */
    public static function invoiceBillingTypeLabel(?string $invoiceType, ?string $preferred = null): string
    {
        if (! Js::truthy($invoiceType)) {
            return '—';
        }
        if (self::isBillingType($invoiceType)) {
            return self::BILLING_TYPE_LABEL[$invoiceType];
        }
        if ($invoiceType === 'UNDEFINED') {
            return self::isBillingType($preferred) ? self::BILLING_TYPE_LABEL[$preferred] : 'Página de pagamento';
        }

        return $invoiceType;
    }

    private static function optText(int $max): Schema
    {
        return Z::string()->trim()->max($max)->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    public static function billingCustomer(): Schema
    {
        return Z::object([
            'name' => Z::string()->trim()->min(2, 'Informe o nome ou razão social.')->max(120),
            'cpfCnpj' => Z::string('Informe o CPF/CNPJ.')
                ->refine(static fn ($v) => Validators::isValidCpfCnpj($v), 'CPF/CNPJ inválido.')
                ->transform(static fn ($v) => Validators::onlyDigits($v)),
            'email' => Common::email(),
            'phone' => self::optText(20),
            'postalCode' => self::optText(9),
            'address' => self::optText(200),
            'addressNumber' => self::optText(20),
            'complement' => self::optText(100),
            'province' => self::optText(100),
            'city' => self::optText(100),
            'state' => self::optText(2),
        ]);
    }

    public static function checkout(): Schema
    {
        return Z::object([
            'quoteToken' => Z::string()->length(64)->optional(),
            'planCode' => Z::string()->min(1, 'Selecione um plano.'),
            'cycle' => Z::enum(['MONTHLY', 'YEARLY'])->default('MONTHLY'),
            'billingType' => Z::enum(self::BILLING_TYPES, self::BILLING_TYPE_ERROR)->default(self::DEFAULT_BILLING_TYPE),
            'customer' => self::billingCustomer(),
            'couponCode' => CouponSchemas::couponCode()->optional()->nullable()->or(Z::literal('')->transform(static fn () => null))->transform(static fn ($v) => $v ?? null),
        ]);
    }

    public static function checkoutPreview(): Schema
    {
        return self::checkout()->pick(['planCode', 'cycle', 'couponCode']);
    }

    public static function changePlan(): Schema
    {
        return Z::object([
            'quoteToken' => Z::string()->length(64)->optional(),
            'planCode' => Z::string()->min(1, 'Selecione um plano.'),
            'cycle' => Z::enum(['MONTHLY', 'YEARLY'])->default('MONTHLY'),
        ]);
    }

    public static function cancelSubscription(): Schema
    {
        return Z::object([
            'reason' => Z::string()->trim()->min(1, 'Informe o motivo.')->max(100),
            'detail' => self::optText(1000),
        ]);
    }

    public static function billingType(): Schema
    {
        return Z::object(['billingType' => Z::enum(self::BILLING_TYPES, self::BILLING_TYPE_ERROR)]);
    }

    // ---------------- Super Admin — cobranças ----------------

    public static function invoiceCreate(): Schema
    {
        return Z::object([
            'operationId' => Z::string()->uuid(),
            'tenantId' => Z::string()->min(1, 'Selecione o escritório.'),
            'value' => Common::money()->refine(static fn ($v) => Js::number($v) >= 5, 'Valor mínimo de R$ 5,00.'),
            'dueDate' => Common::isoDate(),
            'description' => Z::string()->trim()->min(1, 'Informe a descrição.')->max(500),
            'billingType' => Z::enum(self::BILLING_TYPES, self::BILLING_TYPE_ERROR)->default(self::DEFAULT_BILLING_TYPE),
        ]);
    }

    public static function invoiceReason(): Schema
    {
        return Z::object(['reason' => Z::string()->trim()->min(1, 'Informe o motivo.')->max(500)]);
    }

    public static function receiveInCash(): Schema
    {
        return Z::object(['paymentDate' => Common::isoDate(), 'value' => Common::money(), 'notifyCustomer' => Z::boolean()->default(false)]);
    }

    public static function refund(): Schema
    {
        return Z::object(['value' => Common::money()->optional()->nullable(), 'reason' => Z::string()->trim()->min(1, 'Informe o motivo.')->max(500)]);
    }

    public static function resendInvoice(): Schema
    {
        return Z::object(['to' => Z::array(Common::email())->optional()]);
    }

    public static function dueDateUpdate(): Schema
    {
        return Z::object(['dueDate' => Common::isoDate()]);
    }

    public static function dunningPause(): Schema
    {
        return Z::object(['days' => Z::coerceNumber()->int()->min(1)->max(60), 'reason' => Z::string()->trim()->min(1, 'Informe o motivo.')->max(500)]);
    }

    public static function dunningPolicy(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean()->default(true),
            'reminderBeforeDueDays' => Z::array(Z::coerceNumber()->int()->min(0)->max(90))->default([3]),
            'overdueNoticeDays' => Z::array(Z::coerceNumber()->int()->min(0)->max(90))->default([1, 5, 10]),
            'suspendAfterDays' => Z::coerceNumber()->int()->min(1)->max(90)->default(15),
            'cancelAfterDays' => Z::coerceNumber()->int()->min(0)->max(365)->default(60),
            'notifyAllAdmins' => Z::boolean()->default(true),
            'skipComplimentary' => Z::boolean()->default(true),
        ])->superRefine(static function ($v, $ctx) {
            foreach (['reminderBeforeDueDays', 'overdueNoticeDays'] as $key) {
                if (count(array_unique($v[$key], SORT_REGULAR)) !== count($v[$key])) {
                    $ctx->addIssue(['code' => 'custom', 'path' => [$key], 'message' => 'Não repita os dias.']);
                }
            }
            if ($v['cancelAfterDays'] !== 0 && $v['cancelAfterDays'] <= $v['suspendAfterDays']) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['cancelAfterDays'], 'message' => 'Deve ser maior que os dias para suspensão (ou 0 = nunca).']);
            }
        });
    }

    public static function reconcileRun(): Schema
    {
        return Z::object(['scope' => Z::enum(['PLATFORM', 'TENANTS'])->default('PLATFORM')]);
    }

    public static function reconcileResolve(): Schema
    {
        return Z::object(['action' => Z::enum(['APPLY_REMOTE', 'IGNORE']), 'note' => self::optText(500)]);
    }

    public static function subscriptionAdminChangePlan(): Schema
    {
        return Z::object([
            'quoteToken' => Z::string()->length(64)->optional(),
            'planCode' => Z::string()->min(1, 'Selecione um plano.'),
            'cycle' => Z::enum(['MONTHLY', 'YEARLY']),
            'when' => Z::enum(['NOW_PRORATA', 'NOW_NO_CHARGE', 'NEXT_RENEWAL'])->default('NOW_PRORATA'),
            'customPrice' => Common::money()->optional()->nullable(),
        ]);
    }

    public static function subscriptionAdminCancel(): Schema
    {
        return Z::object(['when' => Z::enum(['PERIOD_END', 'NOW'])->default('PERIOD_END'), 'reason' => Z::string()->trim()->min(1, 'Informe o motivo.')->max(500)]);
    }

    public static function subscriptionReactivate(): Schema
    {
        return Z::object(['planCode' => Z::string()->optional()->nullable(), 'cycle' => Z::enum(['MONTHLY', 'YEARLY'])->optional()->nullable()]);
    }

    public static function simulateInvoice(): Schema
    {
        return Z::object(['event' => Z::enum(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED', 'PAYMENT_OVERDUE', 'PAYMENT_REFUNDED'])]);
    }
}
