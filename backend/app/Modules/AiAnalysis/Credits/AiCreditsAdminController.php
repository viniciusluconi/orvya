<?php

namespace App\Modules\AiAnalysis\Credits;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Models\AiCreditMovement;
use App\Models\Plan;
use App\Models\Tenant;
use App\Models\User;

/**
 * Super Admin › Integrações › IA dos escritórios › Créditos (docs/modulos/creditos-ia.md): custos por tarefa,
 * franquias por plano e por escritório, avaliação, pacotes, o uso para calibrar e a concessão de créditos.
 */
#[RequirePlatformAreas('OPERATIONS')]
class AiCreditsAdminController extends Controller
{
    public function __construct(private AiCreditsSettings $settings, private AiCreditsService $svc, private AuditService $audit) {}

    #[RequirePlatform('platform.ops.read')]
    public function view()
    {
        return $this->payload();
    }

    #[RequirePlatform('platform.ops.write')]
    public function save()
    {
        $saved = $this->settings->save($this->body(Schemas::settings()), Ctx::userId());
        $this->audit->log(['action' => 'aiCredits.settings.update', 'entity' => 'GlobalSetting', 'entityId' => AiCreditsSettings::SETTING, 'tenantId' => null, 'before' => $saved['before'], 'after' => $saved['after']]);

        return $this->payload();
    }

    /** Saldo, franquia e extrato recente de um escritório. */
    #[RequirePlatform('platform.ops.read')]
    public function office(string $tenantId)
    {
        return $this->officeView($tenantId);
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function grant(string $tenantId)
    {
        $b = $this->body(Schemas::grant());
        $this->svc->grant($tenantId, (int) $b['credits'], (int) $b['months'], $b['note']);

        return $this->officeView($tenantId);
    }

    /** @return array<string, mixed> */
    private function officeView(string $tenantId): array
    {
        $tenant = Tenant::admin()->with('subscription.plan:id,code,name')->whereNull('deletedAt')->findOrFail($tenantId);
        $movements = AiCreditMovement::admin()->where('tenantId', $tenantId)->orderByDesc('createdAt')->orderByDesc('id')->limit(30)->get();
        $names = User::admin()->whereIn('id', $movements->pluck('userId')->filter()->unique()->values()->all())->pluck('name', 'id');
        $s = $this->settings->get();

        return [
            'tenant' => ['id' => $tenant->id, 'name' => $tenant->name, 'status' => $tenant->status, 'planCode' => $tenant->subscription?->plan?->code, 'planName' => $tenant->subscription?->plan?->name],
            'active' => AiCreditsService::active($tenantId),
            'balance' => $this->svc->balanceOf($tenantId),
            'monthly' => $this->settings->monthlyFor($tenantId, $tenant->subscription?->plan?->code),
            'monthlyOverride' => $s['offices'][$tenantId] ?? null,
            'movements' => $movements->map(static fn (AiCreditMovement $m) => [
                'id' => $m->id, 'kind' => $m->kind, 'amount' => $m->amount, 'balanceAfter' => $m->balanceAfter, 'source' => $m->source,
                'analysisKind' => $m->analysisKind, 'note' => $m->note, 'userName' => $m->userId ? ($names[$m->userId] ?? null) : null, 'createdAt' => $m->createdAt,
            ])->values()->all(),
        ];
    }

    /** @return array<string, mixed> */
    private function payload(): array
    {
        $s = $this->settings->get();
        $names = Tenant::admin()->whereIn('id', array_keys($s['offices']))->pluck('name', 'id');

        return [
            'settings' => $s,
            'costs' => $this->svc->costs(),
            'plans' => Plan::admin()->where('isActive', true)->orderBy('sortOrder')->orderBy('code')->get(['code', 'name', 'isPublic'])
                ->map(static fn (Plan $p) => ['code' => $p->code, 'name' => $p->name, 'isPublic' => (bool) $p->isPublic, 'monthly' => $s['plans'][$p->code] ?? 0])->values()->all(),
            'offices' => array_map(static fn (string $id, int $n) => ['tenantId' => $id, 'name' => $names[$id] ?? 'Escritório excluído', 'monthly' => $n], array_keys($s['offices']), array_values($s['offices'])),
            'stats' => $this->svc->stats(),
            'pageKinds' => AiCreditsSettings::PAGE_KINDS,
            'featureGlobal' => FeatureAccess::enabled(AiCreditsService::FEATURE, null),
        ];
    }
}
