<?php

namespace App\Core\Support;

use Closure;

/** Identidade de quem ainda não aceitou o convite (core/member-identity.ts). */
final class MemberIdentity
{
    /**
     * Convite pendente ou cancelado: o convidado não aceitou e sua identidade global segue fora do escritório.
     * Equivale a `OR: UNACCEPTED`; use como `->where(MemberIdentity::unaccepted())`.
     */
    public static function unaccepted(): Closure
    {
        return static fn ($query) => $query->where('status', 'INVITED')
            ->orWhere(static fn ($inactive) => $inactive->where('status', 'INACTIVE')->whereNull('acceptedAt'));
    }

    public static function isUnaccepted(mixed $member): bool
    {
        $status = data_get($member, 'status');

        return $status === 'INVITED' || ($status === 'INACTIVE' && ! data_get($member, 'acceptedAt'));
    }

    /** Nome que o escritório pode exibir: o digitado no convite, até o aceite. */
    public static function memberName(mixed $member, mixed $user): string
    {
        return self::isUnaccepted($member) ? (data_get($member, 'inviteName') ?? data_get($user, 'email')) : data_get($user, 'name');
    }
}
