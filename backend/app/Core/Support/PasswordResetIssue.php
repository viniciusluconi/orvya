<?php

namespace App\Core\Support;

use App\Core\Database\Db;
use App\Models\PasswordResetToken;
use App\Models\User;

final class PasswordResetIssue
{
    /** A emissão e a invalidação na troca de endereço, celular ou senha seguem a ordem User → token. */
    public static function forIdentity(User $user, array $data): bool
    {
        return Db::adminTx(static function () use ($user, $data) {
            $query = User::admin()->whereKey($user->id)->where('email', $user->email)->where('passwordHash', $user->passwordHash)->where('isActive', true);
            if (($data['channel'] ?? 'EMAIL') === 'SMS') {
                $query->where('phone', $user->phone)->whereNotNull('phoneVerifiedAt');
            }
            if (! $query->sharedLock()->first(['id'])) {
                return false;
            }
            PasswordResetToken::admin()->create(['userId' => $user->id] + $data);

            return true;
        });
    }
}
