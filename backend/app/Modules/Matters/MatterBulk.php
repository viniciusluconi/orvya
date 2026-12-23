<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Context\RequestCtx;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\InstallationState;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\Session;
use App\Models\StakeholderRole;
use App\Models\TeamMember;
use App\Models\Tenant;
use Illuminate\Support\Carbon;
use Throwable;

/** Ações em lote do processo: validação, enfileiramento, contexto do job e aplicação item a item. */
class MatterBulk
{
    public function __construct(
        private AuditService $audit,
        private JobsService $jobs,
        private MatterAccess $access,
        private MatterWrites $writes,
        private MatterRemoval $removals,
        private MatterMonitoring $monitoring,
        private MatterHistory $history,
    ) {}

    /** @return list<string> */
    private function validateBulk(array $b): array
    {
        $ids = array_values(array_unique($b['ids']));
        $visible = Matter::query()->whereIn('id', $ids)->whereNull('deletedAt')->where($this->access->visibilityWhere())->count();
        if ($visible !== count($ids)) {
            throw Errors::notFound('Processo não encontrado.');
        }
        if ($b['action'] === 'CHANGE_CLIENT' && ! Contact::query()->where('id', $b['params']['clientId'])->whereNull('deletedAt')->exists()) {
            throw Errors::field('params.clientId', 'Contato não encontrado');
        }
        if ($b['action'] === 'CHANGE_RESPONSIBLE') {
            $membership = Membership::admin()->where('tenantId', Ctx::tenantId())->where('userId', $b['params']['responsibleId'])->first();
            if (! $membership || $membership->status !== 'ACTIVE' || $membership->isCustomerPortal) {
                throw Errors::field('params.responsibleId', 'Responsável inválido');
            }
        }
        if (Js::truthy($b['params']['roleId'] ?? null) && ! StakeholderRole::query()->where('id', $b['params']['roleId'])->exists()) {
            throw Errors::field('params.roleId', 'Qualificação inválida');
        }

        return $ids;
    }

    public function enqueueBulk(array $b): array
    {
        $ids = $this->validateBulk($b);
        $data = ['action' => $b['action'], 'ids' => $ids, 'params' => $b['params']];
        if (Ctx::get()->impersonatedBy) {
            $data['impersonationSessionId'] = Ctx::get()->sessionId;
        }
        $job = $this->jobs->enqueue(MattersService::BULK_JOB, $data, ['attempts' => 1]);
        $this->audit->log(['action' => 'matter.bulk.'.strtolower($b['action']), 'entity' => 'Matter', 'after' => ['ids' => $ids, 'params' => $b['params'], 'jobId' => $job['id']]]);

        return ['jobId' => $job['id']];
    }

    /** Handler do job `matters.bulk`. */
    public function runQueuedBulk(array $data, JobHandle $job): array
    {
        $parsed = Schemas::matterBulk()->safeParse($data);
        if (! $parsed['success']) {
            throw Errors::notFound('Tarefa inválida.');
        }

        return $this->runAsJobUser($data, $job, function () use ($parsed, $job) {
            $input = $parsed['data'];
            $ids = $this->validateBulk($input);
            $result = $this->runBulk(['ids' => $ids] + $input, $job);
            $this->audit->log(['action' => 'matter.bulk.done', 'entity' => 'Matter', 'after' => ['jobId' => $job->id, 'action' => $input['action'], 'ids' => $ids, 'done' => $result['done'], 'failed' => $result['failed']]]);

            return $result;
        });
    }

    /** A fila transporta identidade, não autoridade: vínculo e equipes são revalidados no consumo. */
    public function runAsJobUser(array $data, JobHandle $job, callable $fn): mixed
    {
        $tenantId = $data['__tenantId'] ?? null;
        $userId = $data['__userId'] ?? null;
        if (! is_string($tenantId) || ! is_string($userId)) {
            throw Errors::notFound('Tarefa inválida.');
        }
        $membership = Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($u) => $u->where('isActive', true))
            ->with('tenant')->first();
        $tenant = $membership?->tenant;
        $impersonation = null;
        if (array_key_exists('impersonationSessionId', $data)) {
            if (! is_string($data['impersonationSessionId'])) {
                throw Errors::forbidden();
            }
            $now = Carbon::now();
            $session = Session::admin()->where('id', $data['impersonationSessionId'])->where('userId', $userId)->where('tenantId', $tenantId)
                ->where('impersonatedBy', $userId)->where('impersonationMode', 'READ_WRITE')->whereNull('revokedAt')
                ->where('expiresAt', '>', $now)->where('absoluteExpiresAt', '>', $now)->where('impersonationEndsAt', '>', $now)
                ->with('user')->first();
            $firstSuperAdminId = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
            $access = ['platformAreas' => $session?->user->platformAreas ?? [], 'isPrimarySuperAdmin' => $firstSuperAdminId === $userId];
            if (! $session?->user->isActive || $session->user->platformRole !== 'SUPER_ADMIN'
                || ! Permissions::hasPlatformPermission($session->user->platformRole, 'platform.impersonate', $access) || ! Permissions::hasPlatformArea($access, 'CLIENTS')) {
                throw Errors::forbidden();
            }
            $tenant = Tenant::admin()->find($tenantId);
            $impersonation = ['platformRole' => 'SUPER_ADMIN', 'impersonatedBy' => $userId, 'impersonationMode' => 'READ_WRITE'];
        }
        if ((! $membership && ! $impersonation) || ! $tenant || $tenant->deletedAt || in_array($tenant->status, ['SUSPENDED', 'CANCELED'], true)
            || ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lt(Carbon::now()))) {
            throw Errors::forbidden();
        }
        $teamIds = TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $userId)->pluck('teamId')->all();
        $member = $impersonation
            ? new MemberCtx($userId, 'COORDINATOR', true, true, true, [])
            : MemberCtx::from($membership, $teamIds);
        $ctx = new RequestCtx("job_{$job->id}");
        $ctx->tenantId = $tenantId;
        $ctx->userId = $userId;
        $ctx->member = $member;
        foreach ($impersonation ?? [] as $field => $value) {
            $ctx->{$field} = $value;
        }

        return Ctx::run($ctx, $fn);
    }

    /** Executa cada item da ação em lote com o contexto do escritório e do usuário. */
    public function runBulk(array $data, ?JobHandle $job = null): array
    {
        $done = 0;
        $errors = [];
        $total = count($data['ids']);
        foreach ($data['ids'] as $i => $id) {
            try {
                $this->applyBulk($data['action'], $id, $data['params']);
                $done++;
            } catch (Throwable $e) {
                $title = Matter::query()->where('id', $id)->value('title');
                $errors[] = ['id' => $id] + ($title !== null ? ['title' => $title] : []) + ['message' => $e->getMessage()];
            }
            try {
                $job?->updateProgress((int) floor((($i + 1) / $total) * 100 + 0.5));
            } catch (Throwable) {
                // Progresso é opcional.
            }
        }

        return ['action' => $data['action'], 'total' => $total, 'done' => $done, 'failed' => count($errors), 'errors' => $errors];
    }

    private function applyBulk(string $action, string $id, array $p): void
    {
        switch ($action) {
            case 'MARK_IMPORTANT':
            case 'UNMARK_IMPORTANT':
                $this->writes->setImportant($id, $action === 'MARK_IMPORTANT');
                break;
            case 'CLOSE':
                $this->writes->setStatus($id, 'CLOSED');
                break;
            case 'ACTIVATE':
                $this->writes->setStatus($id, 'ACTIVE');
                break;
            case 'DELETE':
                $this->removals->remove($id);
                break;
            case 'CHANGE_RESPONSIBLE':
                $this->access->getEditable($id);
                $this->history->record($id, static fn () => MatterRows::updateMatter($id, ['responsibleId' => $p['responsibleId'], 'responsibleTeamId' => null, 'version' => MatterRows::bumpVersion()]));
                break;
            case 'CHANGE_CLIENT':
                $this->access->getEditable($id);
                $this->history->record($id, static function () use ($id, $p) {
                    // O contato que já é parte continua na mesma linha, com a qualificação e o polo dele; antes ela era
                    // apagada e recriada sem polo e com o papel do cliente anterior (nulo em processo sem cliente).
                    $main = MatterParty::query()->where('matterId', $id)->where('isClient', true)->orderByDesc('isMainClient')->first();
                    $own = MatterParty::query()->where('matterId', $id)->where('contactId', $p['clientId'])->orderByDesc('isClient')->orderByRaw('"roleId" IS NULL')->first();
                    $roleId = $p['roleId'] ?? $own?->roleId ?? $main?->roleId;
                    $pole = match (true) {
                        Js::truthy($p['roleId'] ?? null) => null,
                        (bool) $own?->roleId => $own->pole,
                        (bool) $main?->roleId => $main->pole,
                        default => $own?->pole ?? $main?->pole,
                    };
                    if (! $pole && $roleId) {
                        $pole = Matters::matterPartyPole(StakeholderRole::query()->where('id', $roleId)->value('name'));
                    }
                    MatterParty::query()->where('matterId', $id)->where('isClient', true)->when($own, static fn ($q) => $q->where('id', '!=', $own->id))->delete();
                    MatterParty::query()->where('matterId', $id)->where('contactId', $p['clientId'])->when($own, static fn ($q) => $q->where('id', '!=', $own->id))->delete();
                    $fields = ['roleId' => $roleId, 'pole' => $pole, 'isClient' => true, 'isMainClient' => true];
                    if ($own) {
                        MatterParty::query()->where('id', $own->id)->update($fields);
                    } else {
                        MatterParty::query()->create(['tenantId' => Ctx::tenantId(), 'matterId' => $id, 'contactId' => $p['clientId']] + $fields);
                    }
                    Contact::query()->where('id', $p['clientId'])->where('isClient', false)->update(['isClient' => true]);
                    MatterRows::updateMatter($id, ['version' => MatterRows::bumpVersion()]);
                });
                break;
            case 'CREATE_MONITORS':
                $m = $this->access->getVisible($id);
                if ($m->isMonitored && $m->monitorStatus !== 'FAILED') {
                    return;
                }
                $this->monitoring->linkCourt($id);
                break;
            case 'UNLINK':
                $this->monitoring->unlinkCourt($id);
                break;
        }
    }
}
