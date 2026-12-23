<?php

namespace App\Core\Support;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\SessionService;
use App\Models\Activity;
use App\Models\ActivityParticipant;
use App\Models\Alert;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Expense;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\PublicationSearch;
use App\Models\Session;
use App\Models\TaskList;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\Transfer;
use App\Models\WorkflowStep;
use Illuminate\Database\Eloquent\Builder;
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
            TaskList::admin()->where('tenantId', $tenantId)->where('ownerId', $member->userId)->update(['ownerId' => $successor->userId, 'isDefault' => false]);
            WorkflowStep::admin()->where('tenantId', $tenantId)->where('responsibleUserId', $member->userId)->update(['responsibleUserId' => $successor->userId]);
        }
        Db::admin()->update('UPDATE "Comment" SET "mentions" = array_remove("mentions", ?::text) WHERE "tenantId" = ? AND ?::text = ANY("mentions")', [$member->userId, $tenantId, $member->userId]);
        Db::admin()->update('UPDATE "PublicationSearch" SET "recipientIds" = array_remove("recipientIds", ?::text) WHERE "tenantId" = ? AND ?::text = ANY("recipientIds")', [$member->userId, $tenantId, $member->userId]);
        if ($successor) {
            self::handOverPublicationSearches($tenantId, $successor->userId);
        }
        TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $member->userId)->delete();
        ActivityParticipant::admin()->where('tenantId', $tenantId)->where('userId', $member->userId)->delete();
        Alert::admin()->where('tenantId', $tenantId)->where('userId', $member->userId)->delete();
        SessionService::revokeSessions(Session::admin()->where('userId', $member->userId)->where('tenantId', $tenantId)->whereNull('revokedAt'));
        Membership::admin()->where('id', $member->id)->delete();

        return ['userId' => $member->userId, 'reassignedTo' => $successor?->userId];
    }

    /**
     * Pesquisa de publicações sem nenhum destinatário que ainda entre no escritório continua capturando sem avisar ninguém:
     * um administrador passa a recebê-la. `$successorId` ausente ou que não administra o escritório: o titular ou outro
     * administrador ativo. Quem já estava na lista fica, para voltar a receber se for reativado.
     */
    public static function handOverPublicationSearches(string $tenantId, ?string $successorId = null): int
    {
        $successor = self::activeAdmins($tenantId, $successorId)[0] ?? null;
        if ($successor === null) {
            return 0;
        }

        $ids = self::unattendedPublicationSearches($tenantId)->pluck('id');
        foreach ($ids as $id) {
            Db::admin()->update('UPDATE "PublicationSearch" SET "recipientIds" = array_append("recipientIds", ?::text) WHERE "id" = ?', [$successor, $id]);
        }

        return $ids->count();
    }

    /** Pesquisas ativas cujos destinatários saíram ou foram desativados. @return Builder<PublicationSearch> */
    public static function unattendedPublicationSearches(?string $tenantId = null): Builder
    {
        return PublicationSearch::admin()->where('isActive', true)->when($tenantId !== null, static fn ($q) => $q->where('tenantId', $tenantId))
            ->whereNotExists(static fn ($q) => $q->selectRaw('1')->from('Membership as m')->join('User as u', 'u.id', '=', 'm.userId')->whereColumn('m.tenantId', 'PublicationSearch.tenantId')
                ->where('m.status', 'ACTIVE')->where('m.isCustomerPortal', false)->where('u.isActive', true)->whereRaw('m."userId" = ANY("PublicationSearch"."recipientIds")'));
    }

    /**
     * Administradores que ainda entram no escritório, na ordem em que recebem o que ficou sem ninguém: `$preferredId`, o
     * titular e os demais.
     *
     * @return list<string>
     */
    public static function activeAdmins(string $tenantId, ?string $preferredId = null): array
    {
        $admins = self::activeMembers($tenantId)->where('isAdmin', true)->orderBy('id')->pluck('userId')->all();
        $first = array_intersect([$preferredId, Tenant::admin()->where('id', $tenantId)->value('ownerUserId')], $admins);

        return array_values(array_unique([...$first, ...$admins]));
    }

    /** Quem ainda entra no escritório. @return Builder<Membership> */
    public static function activeMembers(string $tenantId): Builder
    {
        return Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->whereHas('user', static fn ($u) => $u->where('isActive', true));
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
