<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;

/**
 * Super Admin › Assistente: a política (liga, rotas de modelo, preços, créditos por plano e como o custo vira crédito), o
 * consumo de créditos por escritório e o gasto por rota.
 */
#[RequirePlatformAreas('CLIENTS')]
class OfficeAdminController extends Controller
{
    public function __construct(private OfficePolicy $policy, private OfficeAdminService $admin, private AuditService $audit) {}

    #[RequirePlatform('platform.read')]
    public function policy()
    {
        return ['policy' => $this->policy->view()];
    }

    #[RequirePlatform('platform.write')]
    public function savePolicy()
    {
        $changed = $this->policy->save($this->body(Schemas::policy()), Ctx::userId());
        $this->audit->log(['action' => 'captain.office.policy', 'entity' => 'GlobalSetting', 'entityId' => OfficePolicy::KEY, 'tenantId' => null, 'after' => ['campos' => $changed]]);

        return ['policy' => $this->policy->view()];
    }

    #[RequirePlatform('platform.read')]
    public function offices()
    {
        return $this->admin->offices($this->query(Schemas::usageQuery())['month'] ?? null);
    }
}
