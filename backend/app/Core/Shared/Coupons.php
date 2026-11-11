<?php

namespace App\Core\Shared;

/** Regras dos cupons de desconto das assinaturas da plataforma (packages/shared/src/schemas/coupons.ts). */
final class Coupons
{
    public const COUPON_DISCOUNT_TYPES = ['PERCENT', 'FIXED'];

    public const COUPON_DISCOUNT_TYPE_LABEL = ['PERCENT' => 'Percentual', 'FIXED' => 'Valor fixo'];

    /** Teto do percentual: cupom não concede gratuidade, que é feita por cortesia ou plano gratuito. */
    public const COUPON_MAX_PERCENT = 95;

    /** Menor valor recorrente aceito depois do desconto. */
    public const COUPON_MIN_FINAL_VALUE = 5;

    public const COUPON_CODE_RE = '/^[A-Z0-9][A-Z0-9_-]{2,29}$/D';

    /**
     * Desconto arredondado em centavos sobre o valor de uma contratação.
     *
     * @param  array{discountType: string, discountValue: int|float}  $coupon
     * @return array{discount: float, finalValue: float}
     */
    public static function applyCouponDiscount(array $coupon, int|float $price): array
    {
        $priceCents = Money::toCents($price);
        if ($coupon['discountType'] === 'PERCENT') {
            // Percentual com até 4 casas, em inteiros: centavos × (pct × 10⁴) / 10⁶, arredondando para cima na metade.
            $units = (int) Money::round($coupon['discountValue'] * 10000);
            $discount = intdiv($priceCents * $units + 500000, 1000000);
        } else {
            $discount = Money::toCents($coupon['discountValue']);
        }
        $discount = min($priceCents, $discount);

        return ['discount' => (float) ($discount / 100), 'finalValue' => (float) (($priceCents - $discount) / 100)];
    }
}
