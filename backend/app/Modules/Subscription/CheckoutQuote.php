<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use App\Models\Plan;
use App\Models\Subscription;
use App\Modules\Coupons\CouponsService;
use App\Modules\Subscription\BillingUtil as B;

/**
 * Prévia da contratação, extraída de SubscriptionService sem alteração de comportamento: sem efeito financeiro
 * nenhum, com o mesmo preço de tabela, o mesmo tratamento de valor negociado, a mesma cotação de cupom e o mesmo
 * token que vincula valores, vencimento e ambiente à conta.
 */
class CheckoutQuote
{
    public function __construct(
        private CouponsService $coupons,
        private SubscriptionLookup $lookup,
        private SubscriptionGateway $gateway,
    ) {}

    /** O preço negociado vale para o plano e o ciclo em que foi acordado, não para outra contratação. */
    public function keepsNegotiatedPrice(Subscription $s, Plan $plan, string $cycle): bool
    {
        return $s->customPrice !== null && $s->planId === $plan->id && $s->cycle === $cycle;
    }

    public function checkoutPrice(Subscription $s, Plan $plan, string $cycle): ?float
    {
        return $this->keepsNegotiatedPrice($s, $plan, $cycle) ? (float) Js::number($s->customPrice) : B::planPrice($plan, $cycle);
    }

    /**
     * Cupom da contratação nova: quem já tem preço negociado ou uma contratação em aberto mantém essas condições.
     *
     * @return array<string, mixed>|null
     */
    public function couponQuote(?string $code, Subscription $s, Plan $plan, string $cycle, float $price): ?array
    {
        if (! Js::truthy($code) || $s->status === 'PENDING_PAYMENT') {
            return null;
        }
        if ($this->keepsNegotiatedPrice($s, $plan, $cycle)) {
            throw Errors::field('couponCode', 'Esta assinatura já tem um valor negociado e não aceita cupom.');
        }

        return $this->coupons->quote($code, ['tenantId' => $s->tenantId, 'planCode' => $plan->code, 'cycle' => $cycle, 'price' => $price]);
    }

    /**
     * Prévia sem efeitos financeiros; o token vincula valores, vencimento e ambiente à conta.
     *
     * @param  array{planCode: string, cycle: string, couponCode?: ?string}  $input
     */
    public function previewCheckout(array $input, ?string $tenantId = null, string $actor = 'TENANT'): array
    {
        $tenantId ??= Ctx::tenantId();
        $s = $this->lookup->load($tenantId);
        if ($s->tenant->deletedAt) {
            throw Errors::notFound('Escritório não encontrado.');
        }
        $cycle = $input['cycle'];
        $plan = $this->lookup->plan($input['planCode'], ['requirePublic' => $actor === 'TENANT', 'allowArchivedId' => $actor === 'ADMIN' && $s->status === 'PENDING_PAYMENT' ? $s->planId : null]);
        $basePrice = $s->status === 'PENDING_PAYMENT' && $s->planId === $plan->id && $s->cycle === $cycle ? B::subscriptionValue($s, $s->plan) : $this->checkoutPrice($s, $plan, $cycle);
        if ($basePrice === null) {
            throw Errors::field('cycle', 'Este plano não está disponível neste ciclo.');
        }
        $applied = $this->couponQuote($input['couponCode'] ?? null, $s, $plan, $cycle, $basePrice);
        $price = $applied['finalValue'] ?? $basePrice;
        $config = $this->lookup->billingGeneral();
        $mode = $this->gateway->asaas()->platformConfig()['mode'];
        $row = $plan->prices->firstWhere('cycle', $cycle);
        if (! $row) {
            // Preço negociado num ciclo sem linha no catálogo: o subtotal de tabela não existe. No original, 500
            // (`prices.find(...)!.value`); aqui, recusa no campo do ciclo.
            throw Errors::field('cycle', 'Este plano não tem preço de tabela neste ciclo. Escolha outro ciclo ou fale com o suporte.');
        }
        $subtotal = max($price, (float) Js::number($row->value));
        $quote = [
            'planCode' => $plan->code, 'planName' => $plan->name, 'cycle' => $cycle, 'subtotal' => B::fixed2($subtotal), 'discount' => B::fixed2(max(0, $subtotal - $price)),
            'value' => B::fixed2($price), 'dueDate' => $price > 0 ? B::addDaysIso(B::todaySP(), $config['firstDueDays']) : null, 'mode' => $mode,
            'coupon' => $applied ? ['code' => $applied['code'], 'discount' => B::fixed2($applied['discount'])] : null,
        ];

        return $quote + ['quoteToken' => SubscriptionRows::token($quote + ['tenantId' => $tenantId, 'version' => SubscriptionRows::iso($s->updatedAt)])];
    }
}
