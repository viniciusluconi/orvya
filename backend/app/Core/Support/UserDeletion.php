<?php

namespace App\Core\Support;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\Alert;
use App\Models\Membership;
use App\Models\PasswordResetToken;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;

/**
 * Exclusão de uma conta de usuário com os vínculos dela: usada pelo Super Admin (Contas e usuários) e pela própria
 * pessoa (Meu perfil, exigência da App Store para apps com cadastro). As responsabilidades de cada escritório passam
 * a um administrador pelo `MemberRemoval`, com as mesmas recusas (LAST_ADMIN, LAST_COORDINATOR, OWNER_PROTECTED).
 */
final class UserDeletion
{
    /**
     * Chamar dentro de `Db::adminTx`, com o usuário já travado (`FOR UPDATE`).
     *
     * @param  array<string, mixed>  $auditAfter
     * @return array{photoKey: ?string, memberships: int, appleRefreshTokenEnc: ?string}
     */
    public static function deleteWithinTransaction(User $user, AuditService $audit, string $auditAction, array $auditAfter = []): array
    {
        if (Tenant::admin()->where('ownerUserId', $user->id)->count()) {
            throw Errors::rule('OWNER_PROTECTED', 'Transfira a titularidade dos escritórios antes de excluir este usuário.');
        }
        $memberships = Membership::admin()->where('userId', $user->id)->orderBy('tenantId', 'asc')->get();
        foreach ($memberships as $member) {
            Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["{$member->tenantId}:memberships"]);
            MemberRemoval::removeOfficeMembership($member->tenantId, $member->id);
        }
        PasswordResetToken::admin()->where('userId', $user->id)->delete();
        TeamMember::admin()->where('userId', $user->id)->delete();
        Alert::admin()->where('userId', $user->id)->delete();
        User::admin()->where('id', $user->id)->delete();
        $audit->log(['action' => $auditAction, 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null, 'after' => ['removed' => true, 'memberships' => $memberships->count()] + $auditAfter]);

        // O acesso ao ID Apple é revogado depois do commit (`AppleIdService::revokeEncrypted`), exigência da App Store.
        return ['photoKey' => $user->photoKey, 'memberships' => $memberships->count(), 'appleRefreshTokenEnc' => $user->appleRefreshTokenEnc];
    }
}
