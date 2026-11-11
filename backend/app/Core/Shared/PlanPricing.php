<?php

namespace App\Core\Shared;

use App\Core\Support\Js;
use Illuminate\Support\Carbon;
use Throwable;

/** Preço promocional vigente de um plano (packages/shared/src/planPricingRuntime.js). */
final class PlanPricing
{
    /**
     * Limite de validade exclusivo, o mesmo usado pela API, pelo app e pelo site.
     *
     * @param  array<string, mixed>|object  $price  com promoValue e promoEndsAt
     * @param  int|null  $now  milissegundos (padrão: agora)
     */
    public static function effectivePlanPromo(array|object $price, ?int $now = null): mixed
    {
        $promoValue = is_array($price) ? ($price['promoValue'] ?? null) : ($price->promoValue ?? null);
        $promoEndsAt = is_array($price) ? ($price['promoEndsAt'] ?? null) : ($price->promoEndsAt ?? null);
        if ($promoValue === null) {
            return null;
        }
        if (Js::truthy($promoEndsAt)) {
            try {
                $ends = $promoEndsAt instanceof \DateTimeInterface ? Carbon::instance($promoEndsAt)->getTimestampMs() : Carbon::parse((string) $promoEndsAt)->getTimestampMs();
            } catch (Throwable) {
                // `new Date(x).getTime()` inválido é NaN: a comparação falha e a promoção não vale.
                return null;
            }
            if (! ($ends > ($now ?? Js::now()))) {
                return null;
            }
        }

        return $promoValue;
    }
}
