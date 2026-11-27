<?php

namespace Tests\Feature;

use App\Core\Services\FeatureAccess;
use App\Models\FeatureFlag;
use Tests\TestCase;

class PlanFunctionsTest extends TestCase
{
    public function test_apenas_o_plano_decide_na_sessao_e_na_api(): void
    {
        $office = $this->createTenantWithOwner();
        $other = $this->createTenantWithOwner();
        $admin = $this->createSuperAdmin('SUPER_ADMIN', ['BILLING']);
        $plan = $this->setPlanFunctions($office['tenant']->id, ['workflows' => false, 'billing' => false, 'reports' => false, 'customerPortal' => false]);
        $this->setPlanFunctions($other['tenant']->id, []);
        $legacy = FeatureFlag::admin()->find('workflows');
        $old = $legacy?->only(['enabledGlobal', 'tenantOverrides']);
        FeatureFlag::upsertOne(['key' => 'workflows'], ['enabledGlobal' => false, 'tenantOverrides' => [$office['tenant']->id => true]], ['enabledGlobal' => false, 'tenantOverrides' => [$office['tenant']->id => true]], 'admin');
        try {
            foreach (['workflows', 'billing', 'reports', 'customerPortal'] as $key) {
                $office['client']->get('/auth/me')->assertOk()->assertJsonPath("features.$key", false);
                $other['client']->get('/auth/me')->assertOk()->assertJsonPath("features.$key", true);
            }
            foreach (['workflows', 'honoraries', 'reports/activities/count', 'office/portal-clients'] as $path) {
                $office['client']->get("/$path")->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');
            }
            $other['client']->get('/workflows')->assertOk();
            $admin['client']->patch("/superadmin/plans/{$plan->id}", ['features' => ['workflows' => true]])->assertOk();
            $office['client']->get('/workflows')->assertOk();
            $this->assertFalse(FeatureAccess::enabled('reports', $office['tenant']->id));
            $admin['client']->put("/superadmin/feature-flags/workflows/tenants/{$office['tenant']->id}", ['enabled' => false])->assertNotFound();
        } finally {
            if ($legacy) {
                FeatureFlag::admin()->whereKey('workflows')->update(['enabledGlobal' => $old['enabledGlobal'], 'tenantOverrides' => json_encode($old['tenantOverrides'] ?: new \stdClass)]);
            } else {
                FeatureFlag::admin()->whereKey('workflows')->delete();
            }
        }
    }
}
