<?php

namespace Tests\Feature;

use App\Core\Services\FeatureAccess;
use App\Models\FeatureFlag;
use App\Models\Plan;
use App\Models\Subscription;
use App\Modules\Superadmin\PlatformConfigService;
use Tests\TestCase;

/**
 * Funções do plano (Super Admin › Planos › Funções): o plano tira módulos dos escritórios dele; a exceção do escritório
 * decide quando existe; o plano não liga módulo desligado para todos.
 */
class PlanFunctionsTest extends TestCase
{
    private const CNJ = '1000123-64.2026.8.26.0100';

    /** @param array<string, bool> $features */
    private function officeOnPlan(array $features): array
    {
        $plan = Plan::admin()->create(['code' => 'FUNCOES_'.strtoupper(self::uid()), 'name' => 'Plano Funções '.self::uid(), 'maxUsers' => 10, 'monitoredLawsuits' => 0, 'publicationNames' => 0, 'features' => $features ?: new \stdClass]);
        $t = $this->createTenantWithOwner();
        Subscription::admin()->create(['tenantId' => $t['tenant']->id, 'planId' => $plan->id, 'cycle' => 'MONTHLY', 'status' => 'ACTIVE']);

        return $t + ['plan' => $plan];
    }

    /**
     * Roda `$check` com a chave global alterada e devolve a chave como estava (o banco dos testes é compartilhado).
     *
     * @param  array{enabledGlobal: bool}  $changes
     */
    private function withFlag(string $key, array $changes, callable $check): void
    {
        $flag = FeatureFlag::admin()->find($key);
        $previous = $flag?->only(['enabledGlobal', 'tenantOverrides']);
        FeatureFlag::upsertOne(['key' => $key], $changes + ['description' => $key], $changes, 'admin');
        try {
            $check();
        } finally {
            if ($previous === null) {
                FeatureFlag::admin()->where('key', $key)->delete();
            } else {
                FeatureFlag::admin()->where('key', $key)->update(['enabledGlobal' => $previous['enabledGlobal'], 'tenantOverrides' => json_encode($previous['tenantOverrides'] ?? new \stdClass)]);
            }
        }
    }

    public function test_plano_tira_o_modulo_e_a_api_bloqueia(): void
    {
        $t = $this->officeOnPlan(['workflows' => false, 'lawsuitSearch' => false, 'odsign' => false, 'customerPortal' => false, 'financial' => true]);
        $other = $this->officeOnPlan([]);

        $me = $t['client']->get('/auth/me')->assertOk();
        $this->assertFalse($me->json('features.workflows'));
        $this->assertFalse($me->json('features.lawsuitSearch'));
        // Sem chave cadastrada, o ODSign também sai quando o plano o tira.
        $this->assertFalse($me->json('features.odsign'));
        // Fora das funções vendidas por plano, a marcação não muda nada: o portal do cliente segue a chave global.
        $this->assertNotSame(false, $me->json('features.customerPortal'));
        $this->assertNotSame(false, $me->json('features.publications'));

        $mine = $other['client']->get('/auth/me')->assertOk();
        $this->assertNotSame(false, $mine->json('features.workflows'));
        $this->assertTrue($mine->json('features.odsign'));

        $t['client']->get('/odsign/envelopes')->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');
        $this->assertNotSame('FEATURE_DISABLED', $other['client']->get('/odsign/envelopes')->json('error.code'));
        $t['client']->post('/matters/lookup', ['cnjNumber' => self::CNJ])->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');
        $this->assertFalse(app(PlatformConfigService::class)->isEnabled($t['tenant']->id, 'workflows'));
        $this->assertTrue(app(PlatformConfigService::class)->isEnabled($other['tenant']->id, 'workflows'));
    }

    public function test_excecao_do_escritorio_decide_e_o_plano_nao_liga_o_que_esta_desligado_para_todos(): void
    {
        $ops = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        $t = $this->officeOnPlan(['workflows' => false]);
        $other = $this->officeOnPlan(['workflows' => true]);

        $this->withFlag('workflows', ['enabledGlobal' => true], function () use ($ops, $t, $other) {
            // A exceção do escritório vale acima do plano.
            $ops['client']->put("/superadmin/feature-flags/workflows/tenants/{$t['tenant']->id}", ['enabled' => true])->assertOk();
            $this->assertTrue($t['client']->get('/auth/me')->json('features.workflows'));
            $office = collect($ops['client']->get("/superadmin/features/tenants/{$t['tenant']->id}")->json())->keyBy('key');
            $this->assertSame(['enabled' => true, 'source' => 'tenant'], ['enabled' => $office['workflows']['enabled'], 'source' => $office['workflows']['source']]);

            // Sem a exceção, o plano tira o módulo e aparece como a origem da decisão.
            $ops['client']->put("/superadmin/feature-flags/workflows/tenants/{$t['tenant']->id}", ['enabled' => null])->assertOk();
            $this->assertFalse($t['client']->get('/auth/me')->json('features.workflows'));
            $office = collect($ops['client']->get("/superadmin/features/tenants/{$t['tenant']->id}")->json())->keyBy('key');
            $this->assertSame(['enabled' => false, 'source' => 'plan', 'planName' => $t['plan']->name], ['enabled' => $office['workflows']['enabled'], 'source' => $office['workflows']['source'], 'planName' => $office['workflows']['planName']]);

            // O catálogo mostra o plano de fora e, sem marcação, a função incluída.
            $catalog = collect($ops['client']->get('/superadmin/features')->assertOk()->json('items'))->keyBy('key');
            $plans = collect($catalog['workflows']['plans'])->keyBy('code');
            $this->assertFalse($plans[$t['plan']->code]['included']);
            $this->assertTrue($plans[$other['plan']->code]['included']);
            $this->assertStringContainsString($t['plan']->name, $catalog['workflows']['rule']);
            $this->assertTrue(collect($catalog['publications']['plans'])->keyBy('code')[$t['plan']->code]['included']);
        });

        // Desligado para todos: o plano que inclui o módulo não o liga.
        $this->withFlag('workflows', ['enabledGlobal' => false], function () use ($ops, $other) {
            $this->assertFalse($other['client']->get('/auth/me')->json('features.workflows'));
            $this->assertFalse(FeatureAccess::enabled('workflows', $other['tenant']->id));
            $office = collect($ops['client']->get("/superadmin/features/tenants/{$other['tenant']->id}")->json())->keyBy('key');
            $this->assertSame('global', $office['workflows']['source']);
            $options = collect($ops['client']->get('/superadmin/options/feature-flags')->assertOk()->json())->keyBy('key');
            $this->assertFalse($options['workflows']['enabledGlobal']);
        });
    }
}
