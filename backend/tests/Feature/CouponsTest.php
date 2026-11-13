<?php

namespace Tests\Feature;

use App\Core\Shared\Coupons;
use App\Models\Coupon;
use App\Models\CouponRedemption;
use App\Modules\Subscription\BillingUtil;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/** Cupons de assinatura (coupons.api.test.ts). */
class CouponsTest extends TestCase
{
    use PlanosFixtures;

    private function cupom(array $sa, array $over = []): array
    {
        $r = $sa['client']->post('/superadmin/coupons', $over + ['code' => 'T'.strtoupper(self::uid()), 'discountType' => 'PERCENT', 'discountValue' => 20]);
        $r->assertStatus(201);

        return $r->json();
    }

    private function trialMes(): array
    {
        $t = $this->escritorio();
        $this->tenantRow($t)->update(['status' => 'TRIAL', 'trialEndsAt' => BillingUtil::addCycle(Carbon::now(), 'MONTHLY')]);
        $this->sub($t)->update(['status' => 'TRIAL', 'isComplimentary' => false]);

        return $t;
    }

    public function test_aplica_desconto_na_previa_e_na_cobranca(): void
    {
        $sa = $this->createSuperAdmin();
        $coupon = $this->cupom($sa);
        $t = $this->trialMes();
        $base = $t['client']->post('/subscription/checkout/preview', ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY']);
        $preview = $t['client']->post('/subscription/checkout/preview', ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY', 'couponCode' => strtolower($coupon['code'])]);
        $preview->assertOk();
        $expected = number_format(BillingUtil::cents($base->json('value')) * 80 / 10000, 2, '.', '');
        $this->assertSame($expected, $preview->json('value'));
        $this->assertSame($coupon['code'], $preview->json('coupon.code'));
        $this->assertNotSame($base->json('quoteToken'), $preview->json('quoteToken'));

        $co = $t['client']->post('/subscription/checkout', array_merge($this->corpo(), ['couponCode' => $coupon['code'], 'quoteToken' => $preview->json('quoteToken')]));
        $co->assertOk();
        $this->assertSame($expected, $co->json('invoice.value'));
        $this->assertSame($expected, BillingUtil::fixed2($this->sub($t)->customPrice));
        $this->assertSame(1, Coupon::admin()->findOrFail($coupon['id'])->redeemedCount);
        $this->assertSame(1, CouponRedemption::admin()->where('couponId', $coupon['id'])->where('tenantId', $t['tenant']->id)->count());

        $this->sub($t)->update(['status' => 'CANCELED', 'customPrice' => null, 'asaasSubscriptionId' => null]);
        $t['client']->post('/subscription/checkout/preview', ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY', 'couponCode' => $coupon['code']])->assertStatus(422);
    }

    public function test_desistir_devolve_uso_e_preco_anterior(): void
    {
        $sa = $this->createSuperAdmin();
        $coupon = $this->cupom($sa, ['maxRedemptions' => 1]);
        $t = $this->trialMes();
        $t['client']->post('/subscription/checkout', array_merge($this->corpo(), ['couponCode' => $coupon['code']]))->assertOk();
        $blocked = $this->trialMes();
        $preview = ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY', 'couponCode' => $coupon['code']];
        $blocked['client']->post('/subscription/checkout/preview', $preview)->assertStatus(422);
        $t['client']->del('/subscription/checkout')->assertOk();
        $this->assertSame(0, Coupon::admin()->findOrFail($coupon['id'])->redeemedCount);
        $this->assertNull($this->sub($t)->customPrice);
        $blocked['client']->post('/subscription/checkout/preview', $preview)->assertOk();
    }

    public function test_respeita_plano_ciclo_validade_e_valor_minimo(): void
    {
        $sa = $this->createSuperAdmin();
        $t = $this->trialMes();
        $post = fn (string $code, string $cycle = 'MONTHLY') => $t['client']->post('/subscription/checkout/preview', ['planCode' => 'PROFISSIONAL', 'cycle' => $cycle, 'couponCode' => $code]);
        $post($this->cupom($sa, ['planCodes' => ['ENTERPRISE']])['code'])->assertStatus(422);
        $post($this->cupom($sa, ['cycles' => ['YEARLY']])['code'])->assertStatus(422);
        $post($this->cupom($sa, ['validUntil' => Carbon::now()->subSecond()->toIso8601ZuluString()])['code'])->assertStatus(422);
        $post($this->cupom($sa, ['discountType' => 'FIXED', 'discountValue' => 99999])['code'])->assertStatus(422);
        $post($this->cupom($sa, ['cycles' => ['YEARLY']])['code'], 'YEARLY')->assertOk();
        $post('NAOEXISTE')->assertStatus(422);
    }

    public function test_editar_um_campo_preserva_as_demais_condicoes(): void
    {
        $sa = $this->createSuperAdmin();
        $coupon = $this->cupom($sa, ['planCodes' => ['PROFISSIONAL'], 'cycles' => ['MONTHLY'], 'maxRedemptions' => 7]);
        $r = $sa['client']->patch("/superadmin/coupons/{$coupon['id']}", ['isActive' => false]);
        $r->assertOk();
        $this->assertFalse($r->json('isActive'));
        $this->assertSame(['PROFISSIONAL'], $r->json('planCodes'));
        $this->assertSame(['MONTHLY'], $r->json('cycles'));
        $this->assertSame(7, $r->json('maxRedemptions'));
    }

    public function test_exige_permissao_de_cobranca_e_limita_percentual(): void
    {
        $sa = $this->createSuperAdmin();
        $this->createSuperAdmin('SUPPORT')['client']->post('/superadmin/coupons', ['code' => 'S'.strtoupper(self::uid()), 'discountType' => 'PERCENT', 'discountValue' => 10])->assertStatus(403);
        $sa['client']->post('/superadmin/coupons', ['code' => 'P'.strtoupper(self::uid()), 'discountType' => 'PERCENT', 'discountValue' => 96])->assertStatus(422);
        $coupon = $this->cupom($sa);
        $this->assertSame([], $sa['client']->get("/superadmin/coupons/{$coupon['id']}")->json('redemptions'));
        $sa['client']->del("/superadmin/coupons/{$coupon['id']}")->assertOk();
    }

    public function test_desconto_calculado_em_centavos(): void
    {
        $this->assertSame(['discount' => 15.0, 'finalValue' => 84.9], Coupons::applyCouponDiscount(['discountType' => 'PERCENT', 'discountValue' => 15.015], 99.9));
        $this->assertSame(['discount' => 89.8, 'finalValue' => 10.1], Coupons::applyCouponDiscount(['discountType' => 'FIXED', 'discountValue' => 89.8], 99.9));
        $this->assertSame(['discount' => 99.9, 'finalValue' => 0.0], Coupons::applyCouponDiscount(['discountType' => 'FIXED', 'discountValue' => 500], 99.9));
    }
}
