<?php

namespace App\Modules\Coupons;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Coupons;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Models\Coupon;
use App\Models\CouponRedemption;
use App\Modules\Subscription\BillingUtil;
use Illuminate\Support\Carbon;

/**
 * Cupons de assinatura da plataforma. O desconto é gravado como preço negociado (`customPrice`), que a contratação,
 * as renovações e o provedor de cobrança já respeitam enquanto o plano e o ciclo forem mantidos.
 */
class CouponsService
{
    public function __construct(private AuditService $audit) {}

    private static function invalid(string $message): AppError
    {
        return Errors::field('couponCode', $message);
    }

    /** O cupom está dentro da validade, ativo e com usos disponíveis? */
    public static function couponAvailable(Coupon $c, ?Carbon $now = null): bool
    {
        $now ??= Carbon::now();
        if (! $c->isActive) {
            return false;
        }
        if ($c->validFrom && $c->validFrom->gt($now)) {
            return false;
        }
        if ($c->validUntil && $c->validUntil->lte($now)) {
            return false;
        }

        return $c->maxRedemptions === null || $c->redeemedCount < $c->maxRedemptions;
    }

    public static function couponDiscountLabel(Coupon $c): string
    {
        return $c->discountType === 'PERCENT' ? Js::number($c->discountValue).'%' : Money::formatBRL(Js::number($c->discountValue));
    }

    /** @return array<string, mixed> */
    private function view(Coupon $c): array
    {
        return array_merge($c->attributesToArray(), ['discountValue' => BillingUtil::fixed2($c->discountValue), 'available' => self::couponAvailable($c)]);
    }

    /** @param array<string, mixed> $q */
    public function list(array $q): array
    {
        $num = static function (mixed $v): int|float {
            $n = Js::number($v ?? NAN);

            return is_float($n) && is_nan($n) ? 0 : $n;
        };
        $page = max(1, $num($q['page'] ?? null) ?: 1);
        $pageSize = min(100, max(1, $num($q['pageSize'] ?? null) ?: 25));
        $term = $q['q'] ?? null;
        $where = static function ($query) use ($term) {
            if (Js::truthy($term) && is_string($term)) {
                $query->where(static fn ($w) => $w->where('code', 'like', '%'.Db::likeEscape(mb_strtoupper($term, 'UTF-8')).'%')
                    ->orWhere('description', 'ilike', '%'.Db::likeEscape($term).'%'));
            }
        };
        $rows = Coupon::admin()->where($where)->orderBy('createdAt', 'desc')->offset((int) (($page - 1) * $pageSize))->limit((int) $pageSize)->get();
        $total = Coupon::admin()->where($where)->count();

        return ['data' => $rows->map(fn (Coupon $c) => $this->view($c))->all(), 'page' => $page, 'pageSize' => $pageSize, 'total' => $total];
    }

    public function detail(string $id): array
    {
        $c = Coupon::admin()->find($id);
        if (! $c) {
            throw Errors::notFound('Cupom não encontrado.');
        }
        $redemptions = CouponRedemption::admin()->with('tenant:id,name')->where('couponId', $id)->orderBy('createdAt', 'desc')->limit(100)->get();

        return array_merge($this->view($c), [
            'redemptions' => $redemptions->map(static fn (CouponRedemption $r) => [
                'id' => $r->id, 'tenant' => $r->tenant ? ['id' => $r->tenant->id, 'name' => $r->tenant->name] : null, 'planCode' => $r->planCode, 'cycle' => $r->cycle,
                'createdAt' => $r->createdAt, 'releasedAt' => $r->releasedAt,
                'originalValue' => BillingUtil::fixed2($r->originalValue), 'discountValue' => BillingUtil::fixed2($r->discountValue), 'finalValue' => BillingUtil::fixed2($r->finalValue),
            ])->all(),
        ]);
    }

    /** @param array<string, mixed> $input */
    public function create(array $input): array
    {
        if ($input['discountType'] === 'PERCENT' && $input['discountValue'] > Coupons::COUPON_MAX_PERCENT) {
            throw Errors::field('discountValue', 'O percentual máximo é '.Coupons::COUPON_MAX_PERCENT.'%.');
        }
        if (Coupon::admin()->where('code', $input['code'])->exists()) {
            throw Errors::field('code', 'Já existe um cupom com este código.');
        }
        $data = array_merge($input, [
            'validFrom' => Js::truthy($input['validFrom'] ?? null) ? Carbon::parse($input['validFrom'])->utc() : null,
            'validUntil' => Js::truthy($input['validUntil'] ?? null) ? Carbon::parse($input['validUntil'])->utc() : null,
            'createdById' => Ctx::get()->userId ?? null,
        ]);

        return Db::adminTx(function () use ($data, $input) {
            $c = Coupon::admin()->create($data);
            $this->audit->log(['action' => 'coupon.create', 'entity' => 'Coupon', 'entityId' => $c->id, 'tenantId' => null, 'after' => $input]);

            return $this->view($c);
        });
    }

    /** @param array<string, mixed> $input */
    public function update(string $id, array $input): array
    {
        $cur = Coupon::admin()->find($id);
        if (! $cur) {
            throw Errors::notFound('Cupom não encontrado.');
        }
        $date = static fn (string $key, ?Carbon $current) => ! array_key_exists($key, $input) ? $current : (Js::truthy($input[$key]) ? Carbon::parse($input[$key])->utc() : null);
        $validFrom = $date('validFrom', $cur->validFrom);
        $validUntil = $date('validUntil', $cur->validUntil);
        if ($validFrom && $validUntil && $validUntil->lte($validFrom)) {
            throw Errors::field('validUntil', 'O fim da validade deve ser posterior ao início.');
        }
        if (Js::truthy($input['maxRedemptions'] ?? null) && $input['maxRedemptions'] < $cur->redeemedCount) {
            throw Errors::field('maxRedemptions', "Este cupom já tem {$cur->redeemedCount} usos.");
        }

        return Db::adminTx(function () use ($id, $input, $cur, $validFrom, $validUntil) {
            $before = $this->view($cur);
            $c = Coupon::admin()->findOrFail($id);
            $c->update(array_merge($input, ['validFrom' => $validFrom, 'validUntil' => $validUntil]));
            $this->audit->log(['action' => 'coupon.update', 'entity' => 'Coupon', 'entityId' => $id, 'tenantId' => null, 'before' => $before, 'after' => $this->view($c)]);

            return $this->view($c);
        });
    }

    /** Remove apenas cupons nunca usados; os demais são desativados para preservar o histórico. */
    public function remove(string $id): array
    {
        $c = Coupon::admin()->find($id);
        if (! $c) {
            throw Errors::notFound('Cupom não encontrado.');
        }
        $used = CouponRedemption::admin()->where('couponId', $id)->count();
        if ($used) {
            throw Errors::conflict('COUPON_IN_USE', 'Este cupom já foi usado. Desative-o para impedir novos usos.');
        }
        Db::adminTx(function () use ($c, $id, $used) {
            Coupon::admin()->where('id', $id)->delete();
            $this->audit->log(['action' => 'coupon.delete', 'entity' => 'Coupon', 'entityId' => $id, 'tenantId' => null, 'before' => $this->view($c) + ['_count' => ['redemptions' => $used]]]);
        });

        return ['removed' => true];
    }

    /**
     * Valida o código para uma contratação e calcula o valor final. Não reserva o uso.
     *
     * @param  array{tenantId: string, planCode: string, cycle: string, price: int|float}  $ctx
     * @return array{tenantId: string, planCode: string, cycle: string, price: int|float, coupon: Coupon, code: string, discount: float, finalValue: float}
     */
    public function quote(string $rawCode, array $ctx): array
    {
        $code = mb_strtoupper(Js::trim($rawCode), 'UTF-8');
        $coupon = Coupon::admin()->where('code', $code)->first();
        if (! $coupon || ! self::couponAvailable($coupon)) {
            throw self::invalid('Cupom inválido ou expirado.');
        }
        $planCodes = $coupon->planCodes ?? [];
        if (count($planCodes) && ! in_array($ctx['planCode'], $planCodes, true)) {
            throw self::invalid('Este cupom não vale para o plano escolhido.');
        }
        $cycles = $coupon->cycles ?? [];
        if (count($cycles) && ! in_array($ctx['cycle'], $cycles, true)) {
            throw self::invalid('Este cupom não vale para o ciclo escolhido.');
        }
        $used = CouponRedemption::admin()->where('couponId', $coupon->id)->where('tenantId', $ctx['tenantId'])->first();
        if ($used && ! $used->releasedAt) {
            throw self::invalid('Este cupom já foi usado por este escritório.');
        }
        if ($ctx['price'] <= 0) {
            throw self::invalid('Este cupom não se aplica a um plano sem cobrança.');
        }
        $r = Coupons::applyCouponDiscount(['discountType' => $coupon->discountType, 'discountValue' => Js::number($coupon->discountValue)], $ctx['price']);
        if ($r['finalValue'] < Coupons::COUPON_MIN_FINAL_VALUE) {
            throw self::invalid('Com este cupom o valor ficaria abaixo do mínimo de '.Money::formatBRL(Coupons::COUPON_MIN_FINAL_VALUE).'.');
        }

        return $ctx + ['coupon' => $coupon, 'code' => $code, 'discount' => $r['discount'], 'finalValue' => $r['finalValue']];
    }

    /**
     * Reserva o uso na transação da contratação (chamar dentro de `Db::adminTx`); o limite é conferido de forma atômica.
     *
     * @param  array<string, mixed>  $q  resultado de `quote`
     */
    public function reserve(array $q): void
    {
        $claimed = Db::admin()->update(
            'UPDATE "Coupon" SET "redeemedCount" = "redeemedCount" + 1, "updatedAt" = now() WHERE id = ? AND "isActive" AND ("maxRedemptions" IS NULL OR "redeemedCount" < "maxRedemptions")',
            [$q['coupon']->id],
        );
        if (! $claimed) {
            throw self::invalid('Cupom inválido ou expirado.');
        }
        $values = [
            'planCode' => $q['planCode'], 'cycle' => $q['cycle'], 'originalValue' => BillingUtil::fixed2($q['price']),
            'discountValue' => BillingUtil::fixed2($q['discount']), 'finalValue' => BillingUtil::fixed2($q['finalValue']),
        ];
        CouponRedemption::upsertOne(
            ['couponId' => $q['coupon']->id, 'tenantId' => $q['tenantId']],
            $values,
            $values + ['releasedAt' => null, 'createdAt' => Carbon::now()],
            'admin',
        );
    }

    /** Devolve o uso de uma contratação abandonada, identificada pelo preço que o cupom gravou na assinatura. Chamar dentro de `Db::adminTx`. */
    public function release(string $tenantId, mixed $customPrice): void
    {
        if ($customPrice === null) {
            return;
        }
        $row = CouponRedemption::admin()->where('tenantId', $tenantId)->whereNull('releasedAt')->where('finalValue', $customPrice)->orderBy('createdAt', 'desc')->first();
        if (! $row) {
            return;
        }
        $row->update(['releasedAt' => Carbon::now()]);
        Db::admin()->update('UPDATE "Coupon" SET "redeemedCount" = GREATEST("redeemedCount" - 1, 0), "updatedAt" = now() WHERE id = ?', [$row->couponId]);
    }
}
