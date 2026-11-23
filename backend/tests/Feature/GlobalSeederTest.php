<?php

namespace Tests\Feature;

use App\Models\Court;
use App\Models\FeatureFlag;
use App\Models\GlobalSetting;
use App\Models\Holiday;
use App\Models\InstallationState;
use App\Models\Plan;
use App\Models\PlanAddon;
use App\Models\PlanPrice;
use App\Models\StakeholderRole;
use App\Modules\Subscription\BillingUtil;
use Database\Seeders\GlobalSeeder;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * O seed global roda num schema próprio, com cópias vazias das tabelas que ele grava, e a conexão administrativa
 * enxerga só esse schema durante o teste. As contagens absolutas valem em qualquer estado do orvya_test (outros
 * testes criam planos, feriados e qualificações), e nenhuma tabela compartilhada é tocada.
 */
class GlobalSeederTest extends TestCase
{
    private const TABLES = ['Court', 'StakeholderRole', 'Holiday', 'Plan', 'PlanPrice', 'PlanAddon', 'FeatureFlag', 'GlobalSetting', 'InstallationState'];

    private string $schema;

    protected function setUp(): void
    {
        parent::setUp();
        $this->schema = 'global_seed_'.self::uid();
        $owner = DB::connection('owner');
        $owner->statement(sprintf('CREATE SCHEMA "%s"', $this->schema));
        foreach (self::TABLES as $table) {
            $owner->statement(sprintf('CREATE TABLE "%s"."%s" (LIKE public."%s" INCLUDING ALL)', $this->schema, $table, $table));
        }
        $admin = (string) config('database.connections.admin.username');
        $owner->statement(sprintf('GRANT USAGE ON SCHEMA "%s" TO "%s"', $this->schema, $admin));
        $owner->statement(sprintf('GRANT ALL ON ALL TABLES IN SCHEMA "%s" TO "%s"', $this->schema, $admin));
        // Sem `public` no caminho: uma tabela que o seed grave e não esteja na lista falha, em vez de cair na compartilhada.
        DB::connection('admin')->statement(sprintf('SET search_path TO "%s"', $this->schema));
        (new GlobalSeeder)->run();
    }

    protected function tearDown(): void
    {
        DB::connection('admin')->statement('SET search_path TO public');
        DB::connection('owner')->statement(sprintf('DROP SCHEMA IF EXISTS "%s" CASCADE', $this->schema));
        parent::tearDown();
    }

    public function test_catalogo_de_orgaos_tem_220_codigos_unicos(): void
    {
        $courts = GlobalSeeder::courts();
        $this->assertCount(220, $courts);
        $this->assertCount(220, array_unique(array_column($courts, 'code')));
        $this->assertSame(220, Court::admin()->count());
        $this->assertSame(['name' => 'Tribunal Regional do Trabalho da 15ª Região', 'kind' => 'TRABALHO', 'uf' => 'SP'], Court::admin()->where('code', 'TRT15')->first(['name', 'kind', 'uf'])->only(['name', 'kind', 'uf']));
        $this->assertNull(Court::admin()->where('code', 'STF')->value('uf'));
    }

    public function test_qualificacoes_em_pares_feriados_planos_flags_e_configuracoes(): void
    {
        $this->assertSame(51, StakeholderRole::admin()->whereNull('tenantId')->count());
        $autor = StakeholderRole::admin()->whereNull('tenantId')->where('name', 'Autor')->first();
        $reu = StakeholderRole::admin()->whereNull('tenantId')->where('name', 'Réu')->first();
        $this->assertSame($reu->id, $autor->oppositeId);
        $this->assertSame($autor->id, $reu->oppositeId);
        $this->assertNull(StakeholderRole::admin()->whereNull('tenantId')->where('name', 'Juiz')->value('oppositeId'));

        $this->assertSame(91, Holiday::admin()->whereNull('tenantId')->count());
        $this->assertSame('Carnaval (terça-feira)', Holiday::admin()->whereNull('tenantId')->whereDate('date', '2026-02-17')->value('name'));
        $this->assertSame('NACIONAL', Holiday::admin()->whereNull('tenantId')->whereDate('date', '2026-11-20')->value('scope'));

        // Os planos de orvya.net/planos e o Interno do primeiro escritório, nessa ordem.
        $plans = Plan::admin()->orderBy('sortOrder')->get()->keyBy('code');
        $this->assertSame(['ESSENCIAL', 'PROFISSIONAL', 'BUSINESS', 'ENTERPRISE', 'INTERNO'], $plans->keys()->all());
        $this->assertSame(10, PlanPrice::admin()->count());
        $this->assertSame(0, PlanAddon::admin()->whereIn('type', ['WHATSAPP_INTEGRATION', 'EXTRA_STORAGE'])->count());
        // Armazenamento ilimitado em todos os planos: o plano não guarda mais cota de espaço.
        $this->assertArrayNotHasKey('storageBytes', $plans['ESSENCIAL']->getAttributes());
        $limits = $plans->map(static fn (Plan $p) => [$p->isPublic, $p->maxUsers, $p->monitoredLawsuits, $p->publicationNames, $p->trialDays])->all();
        $this->assertSame([
            'ESSENCIAL' => [true, 1, 150, 1, 7],
            'PROFISSIONAL' => [true, 3, 400, 2, 7],
            'BUSINESS' => [true, 10, 1500, 5, 7],
            'ENTERPRISE' => [true, 20, 3000, 10, 7],
            'INTERNO' => [false, 30, 3000, 15, 10],
        ], $limits);
        $this->assertSame('MAIS ESCOLHIDO', $plans['PROFISSIONAL']->highlightTag);
        $this->assertSame(['PROFISSIONAL'], $plans->filter(static fn (Plan $p) => $p->highlightTag !== null)->keys()->all());
        $this->assertSame('Para advogados autônomos e profissionais que estão começando.', $plans['ESSENCIAL']->audience);
        $site = ['kanban' => true, 'onboarding' => true, 'calculations' => true, 'publications' => true, 'lawsuitSearch' => true, 'customerPortal' => true];
        $this->assertEqualsCanonicalizing($site + ['billing' => true, 'financial' => true], $plans['ESSENCIAL']->features);
        foreach (['PROFISSIONAL', 'BUSINESS', 'ENTERPRISE'] as $code) {
            $this->assertEqualsCanonicalizing($site, $plans[$code]->features, $code);
        }
        $this->assertEqualsCanonicalizing(['financial' => true, 'kanban' => true, 'workflows' => true, 'publications' => true, 'customerPortal' => true, 'billing' => true], $plans['INTERNO']->features);
        $prices = PlanPrice::admin()->get()->map(static fn (PlanPrice $x) => [$plans->firstWhere('id', $x->planId)->code, $x->cycle, BillingUtil::fixed2($x->value), $x->promoValue === null ? null : BillingUtil::fixed2($x->promoValue), $x->promoEndsAt?->utc()->toIso8601ZuluString()])->sort()->values()->all();
        $promo = '2026-12-01T03:00:00Z';
        $this->assertSame([
            ['BUSINESS', 'MONTHLY', '419.00', '335.20', $promo], ['BUSINESS', 'YEARLY', '5028.00', '2514.00', $promo],
            ['ENTERPRISE', 'MONTHLY', '1098.00', '878.40', $promo], ['ENTERPRISE', 'YEARLY', '13176.00', '6588.00', $promo],
            ['ESSENCIAL', 'MONTHLY', '119.00', '95.20', $promo], ['ESSENCIAL', 'YEARLY', '1428.00', '714.00', $promo],
            ['INTERNO', 'MONTHLY', '1989.00', null, null], ['INTERNO', 'YEARLY', '21468.00', null, null],
            ['PROFISSIONAL', 'MONTHLY', '219.00', '175.20', $promo], ['PROFISSIONAL', 'YEARLY', '2628.00', '1314.00', $promo],
        ], $prices);
        $addon = PlanAddon::admin()->sole();
        $this->assertSame([$plans['INTERNO']->id, 'EXTRA_USER', 0, 20, '59.00'], [$addon->planId, $addon->type, $addon->included, $addon->maxQuantity, BillingUtil::fixed2($addon->unitPrice)]);

        $this->assertSame(6, FeatureFlag::admin()->count());
        $this->assertTrue((bool) FeatureFlag::admin()->where('key', 'kanban')->value('enabledGlobal'));
        $this->assertNull(FeatureFlag::admin()->find('whatsapp'));

        $this->assertEqualsCanonicalizing(['reminderDays' => [1, 5], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60], GlobalSetting::admin()->findOrFail('billing.dunning')->value);
        $this->assertSame('PROFISSIONAL', GlobalSetting::admin()->findOrFail('signup.trialPlanCode')->value);
        $this->assertNull(GlobalSetting::admin()->find('signup.trialDays'));
        $this->assertNotNull(InstallationState::admin()->find(1));
    }

    public function test_e_idempotente(): void
    {
        $before = [Court::admin()->count(), StakeholderRole::admin()->whereNull('tenantId')->count(), Holiday::admin()->whereNull('tenantId')->count(), Plan::admin()->count(), PlanPrice::admin()->count(), PlanAddon::admin()->count(), FeatureFlag::admin()->count()];
        (new GlobalSeeder)->run();
        $this->assertSame([220, 51, 91, 5, 10, 1, 6], $before);
        $this->assertSame($before, [Court::admin()->count(), StakeholderRole::admin()->whereNull('tenantId')->count(), Holiday::admin()->whereNull('tenantId')->count(), Plan::admin()->count(), PlanPrice::admin()->count(), PlanAddon::admin()->count(), FeatureFlag::admin()->count()]);
    }

    public function test_seed_nao_recria_planos_removidos_e_create_plans_completa_os_ausentes(): void
    {
        // As cópias do schema de teste não têm as chaves estrangeiras: preços e add-ons saem junto à mão.
        $removed = Plan::admin()->whereIn('code', ['BUSINESS', 'INTERNO'])->pluck('id');
        PlanPrice::admin()->whereIn('planId', $removed)->delete();
        PlanAddon::admin()->whereIn('planId', $removed)->delete();
        Plan::admin()->whereIn('id', $removed)->delete();
        Plan::admin()->where('code', 'ESSENCIAL')->update(['maxUsers' => 2]);

        (new GlobalSeeder)->run();
        $this->assertSame(['ESSENCIAL', 'PROFISSIONAL', 'ENTERPRISE'], Plan::admin()->orderBy('sortOrder')->pluck('code')->all());

        // orvya:test-db: os planos ausentes voltam com preços e add-ons; os existentes ficam como estão.
        GlobalSeeder::createPlans();
        $this->assertSame(['ESSENCIAL', 'PROFISSIONAL', 'BUSINESS', 'ENTERPRISE', 'INTERNO'], Plan::admin()->orderBy('sortOrder')->pluck('code')->all());
        $this->assertSame(2, Plan::admin()->where('code', 'ESSENCIAL')->value('maxUsers'));
        $this->assertSame(10, PlanPrice::admin()->count());
        $this->assertSame(1, PlanAddon::admin()->count());
    }
}
