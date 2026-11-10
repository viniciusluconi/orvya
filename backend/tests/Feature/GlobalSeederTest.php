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

        $this->assertSame(12, Plan::admin()->count());
        $this->assertSame(24, PlanPrice::admin()->count());
        $this->assertSame(11, PlanAddon::admin()->count());
        $this->assertSame(0, PlanAddon::admin()->where('type', 'WHATSAPP_INTEGRATION')->count());
        $up = Plan::admin()->where('code', 'UP')->firstOrFail();
        $this->assertSame([2, '10737418240', 150, 1, 10], [$up->maxUsers, $up->storageBytes, $up->monitoredLawsuits, $up->publicationNames, $up->trialDays]);
        $this->assertEqualsCanonicalizing(['financial' => true, 'kanban' => true, 'workflows' => true, 'publications' => true, 'customerPortal' => true, 'billing' => true], $up->features);
        $light = Plan::admin()->where('code', 'LIGHT_1GB')->firstOrFail();
        $this->assertFalse($light->features['financial']);
        $this->assertSame('Mais escolhido pelos escritórios', Plan::admin()->where('code', 'SMART')->value('highlightTag'));

        $this->assertSame(6, FeatureFlag::admin()->count());
        $this->assertTrue((bool) FeatureFlag::admin()->where('key', 'kanban')->value('enabledGlobal'));
        $this->assertNull(FeatureFlag::admin()->find('whatsapp'));

        $this->assertEqualsCanonicalizing(['reminderDays' => [1, 5], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60], GlobalSetting::admin()->findOrFail('billing.dunning')->value);
        $this->assertSame('VIP', GlobalSetting::admin()->findOrFail('signup.trialPlanCode')->value);
        $this->assertNotNull(InstallationState::admin()->find(1));
    }

    public function test_e_idempotente(): void
    {
        $before = [Court::admin()->count(), StakeholderRole::admin()->whereNull('tenantId')->count(), Holiday::admin()->whereNull('tenantId')->count(), Plan::admin()->count(), PlanPrice::admin()->count(), PlanAddon::admin()->count(), FeatureFlag::admin()->count()];
        (new GlobalSeeder)->run();
        $this->assertSame([220, 51, 91, 12, 24, 11, 6], $before);
        $this->assertSame($before, [Court::admin()->count(), StakeholderRole::admin()->whereNull('tenantId')->count(), Holiday::admin()->whereNull('tenantId')->count(), Plan::admin()->count(), PlanPrice::admin()->count(), PlanAddon::admin()->count(), FeatureFlag::admin()->count()]);
    }
}
