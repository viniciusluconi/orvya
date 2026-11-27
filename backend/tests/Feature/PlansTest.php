<?php

namespace Tests\Feature;

use App\Core\Shared\PlanPricing;
use App\Modules\Subscription\BillingUtil;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/** Doc 05 §4.5: catálogo de planos e add-ons (plans.api.test.ts e plan-promotion.test.ts). */
class PlansTest extends TestCase
{
    use PlanosFixtures;

    private function input(string $code): array
    {
        return [
            'code' => $code, 'name' => "Plano $code", 'description' => "Destaque 1\nDestaque 2", 'isPublic' => true, 'isActive' => true, 'trialDays' => 10, 'maxUsers' => 3,
            'monitoredLawsuits' => 100, 'publicationNames' => 2, 'features' => ['workflows' => true],
            'prices' => [['cycle' => 'MONTHLY', 'value' => '199.00'], ['cycle' => 'YEARLY', 'value' => '1990.00']],
            'addons' => [['type' => 'EXTRA_USER', 'included' => 0, 'maxQuantity' => 10, 'unitPrice' => '49.90']],
        ];
    }

    private static function codigo(string $prefix): string
    {
        return $prefix.strtoupper(self::uid());
    }

    public function test_persiste_validade_e_remove_promocao_expirada_do_catalogo_publico(): void
    {
        $sa = $this->createSuperAdmin();
        $created = $sa['client']->post('/superadmin/plans', array_merge($this->input(self::codigo('B')), ['prices' => [
            ['cycle' => 'MONTHLY', 'value' => '199.00', 'promoValue' => '159.20', 'promoEndsAt' => '2099-12-01T03:00:00.000Z'],
            ['cycle' => 'YEARLY', 'value' => '1990.00', 'promoValue' => '995.00', 'promoEndsAt' => '2020-12-01T03:00:00.000Z'],
        ]]));
        $created->assertStatus(201);
        $yearly = collect($created->json('prices'))->firstWhere('cycle', 'YEARLY');
        $this->assertSame('2020-12-01T03:00:00.000Z', $yearly['promoEndsAt']);
        $prices = collect($sa['client']->get('/plans')->json())->firstWhere('id', $created->json('id'))['prices'];
        $this->assertSame('159.20', $prices['MONTHLY']['promoValue']);
        $this->assertNull($prices['YEARLY']['promoValue']);
        $this->assertSame('1990.00', $prices['YEARLY']['value']);
        $sa['client']->del("/superadmin/plans/{$created->json('id')}")->assertStatus(204);
    }

    public function test_seed_com_valores_de_referencia(): void
    {
        $sa = $this->createSuperAdmin();
        $rows = collect($sa['client']->get('/superadmin/plans')->json());
        foreach (['ESSENCIAL', 'PROFISSIONAL', 'BUSINESS', 'ENTERPRISE', 'INTERNO'] as $code) {
            $this->assertTrue($rows->contains('code', $code), $code);
        }
        $business = $rows->firstWhere('code', 'BUSINESS');
        $this->assertSame('5028.00', collect($business['prices'])->firstWhere('cycle', 'YEARLY')['value']);
        $this->assertFalse($rows->firstWhere('code', 'INTERNO')['isPublic']);
    }

    public function test_crud_com_codigo_unico_e_validacao(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $code = self::codigo('T');
        $c = $sa->post('/superadmin/plans', $this->input($code));
        $c->assertStatus(201);
        // Armazenamento ilimitado em todos os planos: sem cota no plano nem add-on de espaço.
        $this->assertArrayNotHasKey('storageBytes', $c->json());
        $this->assertSame(0, $c->json('subscribers'));
        $this->assertSame(100, $c->json('monitoredLawsuits'));
        $id = $c->json('id');
        $sa->patch("/superadmin/plans/$id", ['monitoredLawsuits' => -1])->assertStatus(422);
        $sa->patch("/superadmin/plans/$id", ['monitoredLawsuits' => 1.5])->assertStatus(422);
        $this->assertSame(0, $sa->patch("/superadmin/plans/$id", ['monitoredLawsuits' => 0])->json('monitoredLawsuits'));
        $sa->post('/superadmin/plans', $this->input($code))->assertStatus(409);
        $sa->post('/superadmin/plans', array_merge($this->input(self::codigo('X')), ['code' => 'minúsculo']))->assertStatus(422);
        $addon = $this->input('A')['addons'][0];
        $sa->post('/superadmin/plans', array_merge($this->input(self::codigo('D')), ['addons' => [$addon, $addon]]))->assertStatus(422);
        $sa->post('/superadmin/plans', array_merge($this->input(self::codigo('E')), ['addons' => [['type' => 'EXTRA_STORAGE'] + $addon]]))->assertStatus(422);
        $u = $sa->patch("/superadmin/plans/$id", ['name' => 'Plano Editado', 'highlightTag' => 'Mais escolhido pelos escritórios']);
        $u->assertOk();
        $this->assertSame('Plano Editado', $u->json('name'));
        $this->assertArrayNotHasKey('highlightTag', $u->json());
        $this->assertCount(1, $sa->patch("/superadmin/plans/$id", ['prices' => [['cycle' => 'MONTHLY', 'value' => '209.00', 'promoValue' => '189.00']]])->json('prices'));
        $d = $sa->post("/superadmin/plans/$id/duplicate", ['code' => "{$code}_B", 'name' => 'Cópia']);
        $d->assertStatus(201);
        $this->assertFalse($d->json('isPublic'));
        $this->assertSame(0, $d->json('monitoredLawsuits'));
        $dupId = $d->json('id');
        $sa->post('/superadmin/plans/reorder', ['ids' => [$dupId, $id]])->assertStatus(204);
        $this->assertSame(0, $sa->get("/superadmin/plans/$dupId")->json('sortOrder'));
        $publico = collect($this->escritorio()['client']->get('/plans')->json())->firstWhere('code', $code);
        $this->assertSame('189.00', $publico['prices']['MONTHLY']['promoValue']);
        $this->assertArrayNotHasKey('storageBytes', $publico);
        $sa->del("/superadmin/plans/$dupId")->assertStatus(204);
        $sa->del("/superadmin/plans/$id")->assertStatus(204);
    }

    public function test_plano_com_assinantes_nao_exclui_e_codigo_e_imutavel(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $code = self::codigo('S');
        $c = $sa->post('/superadmin/plans', $this->input($code));
        $id = $c->json('id');
        $this->escritorio($code);
        $del = $sa->del("/superadmin/plans/$id");
        $del->assertStatus(409);
        $this->assertSame('PLAN_HAS_SUBSCRIPTIONS', $del->json('error.code'));
        $this->assertSame('PLAN_CODE_IMMUTABLE', $sa->patch("/superadmin/plans/$id", ['code' => "{$code}_NOVO"])->json('error.code'));
        $arc = $sa->post("/superadmin/plans/$id/archive");
        $this->assertFalse($arc->json('isActive'));
        $this->assertFalse($arc->json('isPublic'));
        $this->assertTrue($arc->json('everSubscribed'));
        $sup = $this->createSuperAdmin('SUPPORT')['client'];
        $sup->post('/superadmin/plans', $this->input(self::codigo('Z')))->assertStatus(403);
    }

    public function test_previa_de_reajuste_nao_altera_e_status_inexistente_e_404(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $c = $sa->post('/superadmin/plans', $this->input(self::codigo('R')));
        $id = $c->json('id');
        $preview = $sa->post("/superadmin/plans/$id/reprice-preview", ['prices' => [['cycle' => 'MONTHLY', 'value' => '250.00']]]);
        $preview->assertOk();
        $this->assertSame(['total' => 0, 'eligible' => 0, 'exceptions' => 0], $preview->json());
        $sa->get("/superadmin/plans/$id/reprices/nao-existe")->assertStatus(404);
    }

    public function test_promocao_respeita_o_ultimo_instante_e_preco_contratado(): void
    {
        $end = '2026-12-01T03:00:00.000Z';
        $ms = strtotime($end) * 1000;
        $this->assertSame('0.00', PlanPricing::effectivePlanPromo(['promoValue' => '0.00', 'promoEndsAt' => $end], $ms - 1));
        $this->assertNull(PlanPricing::effectivePlanPromo(['promoValue' => '0.00', 'promoEndsAt' => $end], $ms));
        $this->assertSame('80.00', PlanPricing::effectivePlanPromo(['promoValue' => '80.00'], $ms));
        $plan = ['prices' => [['cycle' => 'MONTHLY', 'value' => '100.00', 'promoValue' => '80.00', 'promoEndsAt' => '2020-01-01T00:00:00.000Z']]];
        $this->assertSame(100.0, BillingUtil::planPrice($plan, 'MONTHLY'));
        $this->assertSame(80.0, BillingUtil::subscriptionValue(['cycle' => 'MONTHLY', 'customPrice' => null, 'contractedPrice' => '80.00'], $plan));
        $this->assertNull(BillingUtil::planPrice($plan, 'YEARLY'));
    }
}
