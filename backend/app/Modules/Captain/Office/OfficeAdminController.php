<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;

/**
 * Super Admin › Captain › App dos escritórios: a política (liga, franquia por plano, preço da resposta extra, modelo e
 * inteligência) e o consumo por escritório. A cobrança das respostas extras exige também a área Cobrança.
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

    #[RequirePlatformAreas('CLIENTS', 'BILLING')]
    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function invoice(string $tenantId)
    {
        return ['invoice' => $this->admin->invoice($tenantId, $this->body(Schemas::invoice()))];
    }
}
