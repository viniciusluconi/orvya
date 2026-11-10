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
use Tests\TestCase;

class GlobalSeederTest extends TestCase
{
    public function test_catalogo_de_orgaos_tem_220_codigos_unicos(): void
    {
        $courts = GlobalSeeder::courts();
        $this->assertCount(220, $courts);
        $this->assertCount(220, array_unique(array_column($courts, 'code')));
        $this->assertSame(220, Court::admin()->whereIn('code', array_column($courts, 'code'))->count());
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
        $this->assertSame(22, PlanAddon::admin()->count());
        $up = Plan::admin()->where('code', 'UP')->firstOrFail();
        $this->assertSame([2, '10737418240', 150, 1, 10], [$up->maxUsers, $up->storageBytes, $up->monitoredLawsuits, $up->publicationNames, $up->trialDays]);
        $this->assertEqualsCanonicalizing(['signatures' => true, 'financial' => true, 'kanban' => true, 'workflows' => true, 'publications' => true, 'customerPortal' => true, 'billing' => true], $up->features);
        $light = Plan::admin()->where('code', 'LIGHT_1GB')->firstOrFail();
        $this->assertFalse($light->features['financial']);
        $this->assertSame('Mais escolhido pelos escritórios', Plan::admin()->where('code', 'SMART')->value('highlightTag'));

        $this->assertSame(7, FeatureFlag::admin()->count());
        $this->assertTrue((bool) FeatureFlag::admin()->where('key', 'kanban')->value('enabledGlobal'));
        $this->assertFalse((bool) FeatureFlag::admin()->where('key', 'whatsapp')->value('enabledGlobal'));

        $this->assertEqualsCanonicalizing(['reminderDays' => [1, 5], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60], GlobalSetting::admin()->findOrFail('billing.dunning')->value);
        $this->assertSame('VIP', GlobalSetting::admin()->findOrFail('signup.trialPlanCode')->value);
        $this->assertNotNull(InstallationState::admin()->find(1));
    }

    public function test_e_idempotente(): void
    {
        $before = [Court::admin()->whereIn('code', array_column(GlobalSeeder::courts(), 'code'))->count(), StakeholderRole::admin()->whereNull('tenantId')->count(), Holiday::admin()->whereNull('tenantId')->count(), Plan::admin()->count(), PlanPrice::admin()->count(), PlanAddon::admin()->count(), FeatureFlag::admin()->count()];
        (new GlobalSeeder)->run();
        $this->assertSame($before, [Court::admin()->whereIn('code', array_column(GlobalSeeder::courts(), 'code'))->count(), StakeholderRole::admin()->whereNull('tenantId')->count(), Holiday::admin()->whereNull('tenantId')->count(), Plan::admin()->count(), PlanPrice::admin()->count(), PlanAddon::admin()->count(), FeatureFlag::admin()->count()]);
    }
}
