<?php

namespace App\Core\Support;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\SessionService;
use App\Models\Activity;
use App\Models\ActivityParticipant;
use App\Models\ActivitySeries;
use App\Models\Alert;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Expense;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Session;
use App\Models\TaskList;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\Transfer;
use App\Models\WorkflowStep;
use Illuminate\Support\Facades\DB as Database;

/** Exclusão do vínculo com o escritório (core/member-removal.ts). */
final class MemberRemoval
{
    /** Sob o bloqueio dos vínculos: coordenador é um perfil, não o indicador de administrador. */
    public static function assertOtherCoordinator(Membership $member): void
    {
        if ($member->profile !== 'COORDINATOR' || $member->status !== 'ACTIVE' || $member->isCustomerPortal) {
            return;
        }
        $active = Membership::admin()->where('tenantId', $member->tenantId)->where('profile', 'COORDINATOR')->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($u) => $u->where('isActive', true))->pluck('id');
        if ($active->count() === 1 && $active->first() === $member->id) {
            throw Errors::rule('LAST_COORDINATOR', 'O escritório precisa de pelo menos um coordenador ativo. Defina outro coordenador antes de continuar.');
        }
    }

    /**
     * Chamar dentro de `Db::adminTx`, sob o bloqueio tenantId:memberships, compartilhado com alterações de acesso.
     *
     * @return array{userId: string, reassignedTo: ?string}
     */
    public static function removeOfficeMembership(string $tenantId, string $membershipId, ?string $preferredSuccessor = null): array
    {
        $member = Membership::admin()->where('id', $membershipId)->where('tenantId', $tenantId)->first();
        if (! $member) {
            throw Errors::notFound('Usuário não encontrado.');
        }
        $office = Tenant::admin()->findOrFail($tenantId);
        if ($office->ownerUserId === $member->userId) {
            throw Errors::rule('OWNER_PROTECTED', 'Transfira a titularidade do escritório antes de excluir este usuário.');
        }
        $others = Membership::admin()->where('tenantId', $tenantId)->where('userId', '!=', $member->userId)->where('isAdmin', true)
            ->where('status', 'ACTIVE')->where('isCustomerPortal', false)->whereHas('user', static fn ($q) => $q->where('isActive', true))
            ->orderBy('id')->get();
        if ($member->isAdmin && $member->status === 'ACTIVE' && ! $member->isCustomerPortal && $others->isEmpty()) {
            throw Errors::rule('LAST_ADMIN', 'O escritório precisa de pelo menos um administrador ativo.');
        }
        self::assertOtherCoordinator($member);
        $successor = $others->firstWhere('userId', $preferredSuccessor) ?? $others->firstWhere('userId', $office->ownerUserId) ?? $others->first();
        $responsible = static fn (string $model) => $model::admin()->where('tenantId', $tenantId)->where('responsibleId', $member->userId);
        if (! $successor) {
            $references = [
                $responsible(Activity::class)->count(), $responsible(Matter::class)->count(), $responsible(Consultation::class)->count(), $responsible(Document::class)->count(),
                $responsible(Honorary::class)->count(), $responsible(Expense::class)->count(), $responsible(Transfer::class)->count(),
                TaskList::admin()->where('tenantId', $tenantId)->where('ownerId', $member->userId)->count(),
            ];
            if (array_filter($references, static fn ($count) => $count > 0) !== []) {
                throw Errors::rule('REASSIGNMENT_REQUIRED', 'Defina um administrador ativo para receber as responsabilidades antes de excluir este usuário.');
            }
        }
        if ($successor) {
            $version = ['version' => Database::raw('"version" + 1')];
            $responsible(Activity::class)->update(['responsibleId' => $successor->userId] + $version);
            self::recordResponsible($member, $successor->userId, 'Matter', $responsible(Matter::class)->lockForUpdate()->pluck('id')->all());
            $responsible(Matter::class)->update(['responsibleId' => $successor->userId] + $version);
            // Responsáveis são referências ao vínculo, inclusive nos registros arquivados.
            self::recordResponsible($member, $successor->userId, 'Consultation', $responsible(Consultation::class)->lockForUpdate()->pluck('id')->all());
            $responsible(Consultation::class)->update(['responsibleId' => $successor->userId]);
            $responsible(Document::class)->update(['responsibleId' => $successor->userId]);
            $responsible(Honorary::class)->update(['responsibleId' => $successor->userId]);
            $responsible(Expense::class)->update(['responsibleId' => $successor->userId]);
            $responsible(Transfer::class)->update(['responsibleId' => $successor->userId]);
            $responsible(ActivitySeries::class)->update(['responsibleId' => $successor->userId]);
            TaskList::admin()->where('tenantId', $tenantId)->where('ownerId', $member->userId)->update(['ownerId' => $successor->userId, 'isDefault' => false]);
            WorkflowStep::admin()->where('tenantId', $tenantId)->where('responsibleUserId', $member->userId)->update(['responsibleUserId' => $successor->userId]);
        }
        Db::admin()->update('UPDATE "Comment" SET "mentions" = array_remove("mentions", ?::text) WHERE "tenantId" = ? AND ?::text = ANY("mentions")', [$member->userId, $tenantId, $member->userId]);
        Db::admin()->update('UPDATE "PublicationSearch" SET "recipientIds" = array_remove("recipientIds", ?::text) WHERE "tenantId" = ? AND ?::text = ANY("recipientIds")', [$member->userId, $tenantId, $member->userId]);
        TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $member->userId)->delete();
        ActivityParticipant::admin()->where('tenantId', $tenantId)->where('userId', $member->userId)->delete();
        Alert::admin()->where('tenantId', $tenantId)->where('userId', $member->userId)->delete();
        SessionService::revokeSessions(Session::admin()->where('userId', $member->userId)->where('tenantId', $tenantId)->whereNull('revokedAt'));
        Membership::admin()->where('id', $member->id)->delete();

        return ['userId' => $member->userId, 'reassignedTo' => $successor?->userId];
    }

    /**
     * Troca do responsável no histórico de cada ficha.
     *
     * @param  list<string>  $ids
     */
    private static function recordResponsible(Membership $member, string $successorId, string $entity, array $ids): void
    {
        app(AuditService::class)->logMany(array_map(static fn (string $id) => [
            'action' => mb_strtolower($entity).'.update', 'entity' => $entity, 'entityId' => $id, 'tenantId' => $member->tenantId,
            'before' => ['responsibleId' => $member->userId], 'after' => ['responsibleId' => $successorId],
        ], $ids));
    }
}
