<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Shared\Permissions;
use App\Core\Shared\Schemas\Common;
use App\Modules\Subscription\Schemas as SubscriptionSchemas;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Http\Request;

/** Escritórios (superadmin.controller.ts). */
#[RequirePlatformAreas('CLIENTS')]
class TenantsAdminController extends Controller
{
    public function __construct(private TenantsAdminService $t, private SubscriptionService $subs, private ImpersonationService $imp) {}

    private function q(): array
    {
        return (array) $this->query(Common::flatQuerySchema());
    }

    #[RequirePlatform('platform.read')]
    public function list()
    {
        return $this->t->list($this->q());
    }

    #[RequirePlatform('platform.read')]
    public function stats()
    {
        return $this->t->stats();
    }

    /**
     * Lote: cada ação exige a mesma permissão da ação individual (reativar e prorrogar avaliação, a escrita de
     * cobrança com a área Cobrança).
     */
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function bulk()
    {
        $b = $this->body(Schemas::tenantBulk());
        $action = $b['action'];
        if (in_array($action, ['reactivate', 'trial-extension'], true)) {
            $c = Ctx::get();
            $access = ['platformAreas' => $c->platformAreas ?? [], 'isPrimarySuperAdmin' => (bool) $c->isPrimarySuperAdmin];
            if (! Permissions::hasPlatformPermission($c->platformRole, 'platform.billing.write', $access) || ! Permissions::hasPlatformArea($access, 'BILLING')) {
                throw Errors::forbidden('Reativar e prorrogar avaliação exigem acesso à área Cobrança.');
            }
        }
        $input = match ($action) {
            'suspend' => self::validated(Schemas::suspend(), array_filter(['reason' => $b['reason'] ?? null, 'detail' => $b['detail'] ?? null, 'notify' => $b['notify'] ?? null], static fn ($v) => $v !== null)),
            'reactivate' => self::validated(Schemas::reactivate(), []),
            'trial-extension' => self::validated(Schemas::trialExtension(), array_filter(['days' => $b['days'] ?? null, 'reason' => $b['reason'] ?? null], static fn ($v) => $v !== null)),
            default => [],
        };

        return $this->t->bulk($action, $b['ids'], (array) $input);
    }

    #[RequirePlatform('platform.read')]
    public function csv()
    {
        return Http::sendFile($this->t->csv($this->q()), 'orvya-escritorios-'.Http::stamp().'.csv', Http::CSV);
    }

    #[RequirePlatform('platform.write')]
    public function create()
    {
        return $this->t->create($this->body(Schemas::tenantCreate()));
    }

    #[RequirePlatform('platform.read')]
    public function detail(string $id)
    {
        return $this->t->detail($id);
    }

    #[RequirePlatform('platform.write')]
    public function update(string $id)
    {
        return $this->t->update($id, $this->body(Schemas::tenantUpdate()));
    }

    #[RequirePlatform('platform.impersonate.readonly')]
    #[HttpCode(200)]
    public function impersonate(Request $request, string $id)
    {
        return $this->imp->start($request, $id, $this->body(Schemas::impersonate()));
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function suspend(string $id)
    {
        return $this->t->suspend($id, $this->body(Schemas::suspend()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[RequirePlatformAreas('BILLING')]
    #[HttpCode(200)]
    public function reactivate(string $id)
    {
        return $this->t->reactivate($id, $this->body(Schemas::reactivate()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[RequirePlatformAreas('BILLING')]
    #[HttpCode(200)]
    public function endTrial(string $id)
    {
        return $this->t->endTrial($id, $this->body(Schemas::trialEnd()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[RequirePlatformAreas('BILLING')]
    #[HttpCode(200)]
    public function trial(string $id)
    {
        return $this->t->extendTrial($id, $this->body(Schemas::trialExtension()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[RequirePlatformAreas('BILLING')]
    public function limits(string $id)
    {
        return $this->t->setLimits($id, $this->body(Schemas::tenantLimits()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[RequirePlatformAreas('BILLING')]
    #[HttpCode(200)]
    public function previewChangePlan(string $id)
    {
        return $this->subs->previewChangePlan($id, $this->body(SubscriptionSchemas::subscriptionAdminChangePlan()), 'ADMIN');
    }

    #[RequirePlatform('platform.billing.write')]
    #[RequirePlatformAreas('BILLING')]
    #[HttpCode(200)]
    public function changePlan(string $id)
    {
        return $this->subs->changePlan($id, $this->body(SubscriptionSchemas::subscriptionAdminChangePlan()), 'ADMIN');
    }

    #[RequirePlatform('platform.billing.write')]
    #[RequirePlatformAreas('BILLING')]
    #[HttpCode(200)]
    public function cancel(string $id)
    {
        return ['subscription' => $this->subs->cancel($id, $this->body(SubscriptionSchemas::subscriptionAdminCancel()))];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function transfer(string $id)
    {
        return $this->t->transferOwnership($id, $this->body(Schemas::transferOwnership())['newOwnerUserId']);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function revoke(string $id)
    {
        return $this->t->revokeSessions($id);
    }

    #[RequirePlatform('platform.read')]
    public function members(string $id)
    {
        return $this->t->members($id, $this->q());
    }

    #[RequirePlatform('platform.write')]
    public function addMember(string $id)
    {
        return $this->t->addMember($id, $this->body(Schemas::memberAdd()));
    }

    #[RequirePlatform('platform.write')]
    public function updateMember(string $id, string $membershipId)
    {
        return $this->t->updateMember($id, $membershipId, $this->body(Schemas::memberUpdate()));
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(204)]
    public function resend(string $id, string $membershipId)
    {
        $this->t->resendInvite($id, $membershipId);
    }

    #[RequirePlatform('platform.read')]
    public function audit(string $id)
    {
        return $this->t->auditOf($id, $this->q());
    }

    #[RequirePlatform('platform.read')]
    public function auditDetail(string $id, string $auditId)
    {
        return $this->t->auditDetail($id, $auditId);
    }

    #[RequirePlatform('platform.read')]
    public function invoices(string $id)
    {
        return $this->t->invoicesOf($id, $this->q());
    }

    #[RequirePlatform('platform.read')]
    public function integrations(string $id)
    {
        return $this->t->integrationsOf($id);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(202)]
    public function requestExport(string $id)
    {
        return $this->t->requestExport($id, $this->body(Schemas::exportRequest())['includeFiles']);
    }

    #[RequirePlatform('platform.read')]
    public function exports(string $id)
    {
        return $this->t->exports($id);
    }

    #[RequirePlatform('platform.write')]
    public function download(string $exportId)
    {
        $f = $this->t->downloadExport($exportId);

        return Http::sendFile($f['buffer'], $f['name'], 'application/zip');
    }

    #[RequirePlatform('platform.tenants.delete')]
    #[HttpCode(200)]
    public function remove(string $id)
    {
        return $this->t->remove($id, $this->body(Schemas::tenantDelete()));
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function restore(string $id)
    {
        return $this->t->restore($id);
    }
}
