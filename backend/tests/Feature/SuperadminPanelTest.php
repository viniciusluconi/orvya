<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\FeatureFlag;
use App\Models\Session;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Endpoints do painel reformulado: indicadores, ações em lote, equipe, cobranças, funcionalidades e integrações. */
class SuperadminPanelTest extends TestCase
{
    public function test_indicadores_de_contas_contam_escritorios_e_pessoas_por_situacao(): void
    {
        $sa = $this->createSuperAdmin();
        $before = $sa['client']->get('/superadmin/accounts/stats');
        $this->assertSame(200, $before->status(), $before->getContent());
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        Tenant::admin()->whereKey($b['tenant']->id)->update(['status' => 'TRIAL', 'trialEndsAt' => Carbon::now()->addDays(3)]);
        $after = $sa['client']->get('/superadmin/accounts/stats');
        $this->assertSame($before->json('offices.total') + 2, $after->json('offices.total'));
        $this->assertSame($before->json('offices.trialExpiring7d') + 1, $after->json('offices.trialExpiring7d'));
        $this->assertSame($before->json('users.total') + 2, $after->json('users.total'));
        $this->assertSame(403, $this->createSuperAdmin('SUPER_ADMIN', ['BILLING'])['client']->get('/superadmin/accounts/stats')->status());

        $deleted = $sa['client']->get('/superadmin/tenants?deleted=only');
        $this->assertSame(200, $deleted->status());
        $this->assertTrue(collect($deleted->json('data'))->every(fn ($t) => $t['deletedAt'] !== null));
        $selected = $sa['client']->get('/superadmin/tenants?ids='.$a['tenant']->id);
        $this->assertSame([$a['tenant']->id], array_column($selected->json('data'), 'id'));
    }

    public function test_lote_de_escritorios_aplica_as_regras_da_acao_individual_item_a_item(): void
    {
        $sa = $this->createSuperAdmin();
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $suspend = $sa['client']->post('/superadmin/tenants/bulk', ['action' => 'suspend', 'ids' => [$a['tenant']->id, $b['tenant']->id, 'nao-existe'], 'reason' => 'OTHER', 'detail' => 'Teste em lote', 'notify' => false]);
        $this->assertSame(200, $suspend->status(), $suspend->getContent());
        $this->assertSame(2, $suspend->json('ok'));
        $this->assertSame(1, $suspend->json('failed'));
        $this->assertSame('SUSPENDED', Tenant::admin()->find($a['tenant']->id)->status);
        $this->assertTrue(AuditLog::admin()->where('entityId', $a['tenant']->id)->where('action', 'like', 'tenant.suspend%')->exists());

        // De novo: as regras da ação individual valem para cada item.
        $again = $sa['client']->post('/superadmin/tenants/bulk', ['action' => 'suspend', 'ids' => [$a['tenant']->id], 'reason' => 'OTHER']);
        $this->assertSame(0, $again->json('ok'));
        $this->assertNotEmpty($again->json('results.0.error'));

        // Reativar exige a área Cobrança, como a ação individual.
        $clients = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $this->assertSame(403, $clients['client']->post('/superadmin/tenants/bulk', ['action' => 'reactivate', 'ids' => [$a['tenant']->id]])->status());
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $this->assertSame(403, $support['client']->post('/superadmin/tenants/bulk', ['action' => 'revoke-sessions', 'ids' => [$a['tenant']->id]])->status());
        $this->assertSame(422, $sa['client']->post('/superadmin/tenants/bulk', ['action' => 'delete', 'ids' => [$a['tenant']->id]])->status());
        $this->assertSame(422, $sa['client']->post('/superadmin/tenants/bulk', ['action' => 'suspend', 'ids' => array_fill(0, 101, $a['tenant']->id), 'reason' => 'OTHER'])->status());
    }

    public function test_lote_de_usuarios_respeita_contas_de_plataforma_e_nao_derruba_a_propria_sessao(): void
    {
        $sa = $this->createSuperAdmin();
        $owner = $this->createTenantWithOwner();
        $platform = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $limited = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $r = $limited['client']->post('/superadmin/users/bulk', ['action' => 'revoke-sessions', 'ids' => [$owner['user']->id, $platform['user']->id, $limited['user']->id]]);
        $this->assertSame(200, $r->status(), $r->getContent());
        $byId = collect($r->json('results'))->keyBy('id');
        $this->assertTrue($byId[$owner['user']->id]['ok']);
        $this->assertFalse($byId[$platform['user']->id]['ok'], 'Só quem tem acesso total gerencia contas de plataforma.');
        $this->assertFalse($byId[$limited['user']->id]['ok'], 'A própria sessão fica de fora do lote.');
        $this->assertSame(0, Session::admin()->where('userId', $owner['user']->id)->whereNull('revokedAt')->count());
        $this->assertSame(200, $limited['client']->get('/superadmin/users')->status());

        User::admin()->whereKey($owner['user']->id)->update(['failedLoginCount' => 5, 'lockedUntil' => Carbon::now()->addHour()]);
        $unlock = $sa['client']->post('/superadmin/users/bulk', ['action' => 'unlock', 'ids' => [$owner['user']->id]]);
        $this->assertSame(1, $unlock->json('ok'));
        $this->assertNull(User::admin()->find($owner['user']->id)->lockedUntil);
    }

    public function test_equipe_nao_altera_nem_remove_o_proprio_acesso(): void
    {
        $sa = $this->createSuperAdmin();
        $self = $sa['client']->patch("/superadmin/admins/{$sa['user']->id}", ['role' => 'SUPPORT', 'platformAreas' => ['CLIENTS']]);
        $this->assertSame(422, $self->status());
        $this->assertSame('SELF_PLATFORM_ACCESS', $self->json('error.code'));
        $this->assertSame(422, $sa['client']->del("/superadmin/admins/{$sa['user']->id}")->status());
        $this->assertSame('SUPER_ADMIN', User::admin()->find($sa['user']->id)->platformRole);
        $limited = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS', 'BILLING', 'PLATFORM']);
        $this->assertSame(403, $limited['client']->patch("/superadmin/admins/{$sa['user']->id}", ['role' => 'SUPPORT', 'platformAreas' => ['CLIENTS']])->status());
    }

    public function test_resumo_de_cobrancas_e_so_da_plataforma(): void
    {
        $billing = $this->createSuperAdmin('SUPER_ADMIN', ['BILLING']);
        $r = $billing['client']->get('/superadmin/billing/summary');
        $this->assertSame(200, $r->status(), $r->getContent());
        foreach (['mode', 'mrr', 'payingSubscriptions', 'complimentary', 'receivedMonth', 'receivedCount', 'openValue', 'openCount', 'overdueValue', 'overdueCount', 'delinquentTenants', 'reconciliationOpen', 'webhookFailed'] as $key) {
            $this->assertArrayHasKey($key, $r->json());
        }
        $this->assertMatchesRegularExpression('/^\d+\.\d{2}$/', $r->json('mrr'));
        $this->assertSame(403, $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS'])['client']->get('/superadmin/billing/summary')->status());
    }

    public function test_catalogo_de_funcionalidades_mostra_a_regra_efetiva_e_as_excecoes(): void
    {
        $ops = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        $t = $this->createTenantWithOwner();
        $this->assertSame(200, $ops['client']->put("/superadmin/feature-flags/lawsuitSearch/tenants/{$t['tenant']->id}", ['enabled' => false])->status());
        $catalog = $ops['client']->get('/superadmin/features');
        $this->assertSame(200, $catalog->status(), $catalog->getContent());
        $items = collect($catalog->json('items'))->keyBy('key');
        $this->assertSame('server', $items['lawsuitSearch']['enforcement']);
        $this->assertSame('flag', $items['lawsuitSearch']['control']);
        $this->assertContains($t['tenant']->id, array_column($items['lawsuitSearch']['overrides'], 'tenantId'));
        $this->assertSame('plan', $items['calculations']['control']);
        $this->assertSame('monitoramento', $items['lawsuitSearch']['reviewKey']);
        $this->assertStringContainsString('Exceção do escritório', $items['publications']['rule']);
        $this->assertSame(FeatureFlag::admin()->count() - count(array_filter($catalog->json('items'), fn ($i) => $i['control'] === 'flag' && $i['enabledGlobal'] !== null)), count($catalog->json('unknown')));

        $office = collect($ops['client']->get("/superadmin/features/tenants/{$t['tenant']->id}")->json())->keyBy('key');
        $this->assertFalse($office['lawsuitSearch']['enabled']);
        $this->assertSame('tenant', $office['lawsuitSearch']['source']);
        $this->assertFalse($office['calculations']['overridable']);
        // Sem a exceção, volta ao padrão global — a mesma resolução do aplicativo (escritório, depois global).
        $ops['client']->put("/superadmin/feature-flags/lawsuitSearch/tenants/{$t['tenant']->id}", ['enabled' => null]);
        $this->assertSame('global', collect($ops['client']->get("/superadmin/features/tenants/{$t['tenant']->id}")->json())->keyBy('key')['lawsuitSearch']['source']);
        $this->assertSame(403, $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS'])['client']->get('/superadmin/features')->status());
    }

    public function test_visao_geral_das_integracoes_por_area(): void
    {
        $platform = $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM']);
        $r = $platform['client']->get('/superadmin/integrations/overview');
        $this->assertSame(200, $r->status(), $r->getContent());
        $keys = array_column($r->json('items'), 'key');
        $this->assertSame(['asaas', 'office-charges', 'smtp', 'storage', 'google', 'whatsapp', 'odsign', 'ads-conversions', 'fabrica-calculos'], $keys);
        // Conversões de anúncios: desligadas por padrão, sem pixel.
        $this->assertSame('off', collect($r->json('items'))->firstWhere('key', 'ads-conversions')['state']);
        // Fábrica de Cálculos: nasce desligada e sem chave.
        $fabrica = collect($r->json('items'))->firstWhere('key', 'fabrica-calculos');
        $this->assertSame('off', $fabrica['state']);
        $this->assertSame('Não configurada', $fabrica['stateLabel']);
        $asaas = collect($r->json('items'))->firstWhere('key', 'asaas');
        $this->assertSame('simulated', $asaas['state']);
        $this->assertSame('integration.asaas', $asaas['reviewKey']);
        $this->assertStringNotContainsString('orvya-synthetic-webhook-token', $r->getContent());
        // ODSign: o aplicativo Orvya no ODSign (Conectar com ODSign), da área Plataforma.
        $odsign = collect($r->json('items'))->firstWhere('key', 'odsign');
        $this->assertSame('ODSign', $odsign['name']);
        $this->assertContains($odsign['state'], ['off', 'env', 'untested', 'active', 'error']);

        $ops = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        $opsKeys = array_column($ops['client']->get('/superadmin/integrations/overview')->json('items'), 'key');
        $this->assertSame(['courts', 'indices', 'anthropic', 'ai-offices', 'openai', 'github'], $opsKeys);
        // OpenAI: nasce desligada (sem chave nem conexão, "não configurada").
        $this->assertSame('off', collect($ops['client']->get('/superadmin/integrations/overview')->json('items'))->firstWhere('key', 'openai')['state']);
        // As 9 da área Plataforma (com a Fábrica de Cálculos) e as 6 da Operação (com a IA dos escritórios; o SMS+ saiu
        // com a remoção do SMS).
        $this->assertSame(15, count($this->createSuperAdmin()['client']->get('/superadmin/integrations/overview')->json('items')));
        $this->assertSame(422, $platform['client']->put('/superadmin/integrations/google/enabled', ['enabled' => true])->status());
    }
}
