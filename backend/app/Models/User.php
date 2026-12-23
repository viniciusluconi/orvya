<?php

namespace App\Models;

use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

/**
 * Tabela "User". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $email
 * @property string $name
 * @property string|null $nickname
 * @property \Illuminate\Support\Carbon|null $emailVerifiedAt
 * @property string|null $phone
 * @property \Illuminate\Support\Carbon|null $phoneVerifiedAt
 * @property array $signupSources
 * @property string|null $signupSourceOther
 * @property string|null $signupProcessVolume
 * @property string|null $signupGoal
 * @property bool $welcomeOabPending
 * @property string|null $photoKey
 * @property string $passwordHash
 * @property string $platformRole
 * @property array $platformAreas
 * @property \Illuminate\Support\Carbon|null $platformRoleGrantedAt
 * @property string|null $platformRoleGrantedById
 * @property bool $libredeskAccess
 * @property string|null $libredeskRole
 * @property bool $cliAccess
 * @property bool $isActive
 * @property int $failedLoginCount
 * @property \Illuminate\Support\Carbon|null $lockedUntil
 * @property \Illuminate\Support\Carbon|null $lastLoginAt
 * @property \Illuminate\Support\Carbon|null $passwordChangedAt
 * @property string|null $lastTenantId
 * @property string|null $googleSub
 * @property string|null $googleEmail
 * @property \Illuminate\Support\Carbon|null $googleLinkedAt
 * @property string|null $appleSub
 * @property string|null $appleEmail
 * @property \Illuminate\Support\Carbon|null $appleLinkedAt
 * @property string|null $appleRefreshTokenEnc
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property \Illuminate\Support\Carbon|null $adMeasurementOptOutAt
 */
class User extends Model
{
    protected $table = 'User';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'emailVerifiedAt' => 'datetime',
        'phoneVerifiedAt' => 'datetime',
        'signupSources' => PgArray::class,
        'welcomeOabPending' => 'boolean',
        'platformAreas' => PgArray::class,
        'platformRoleGrantedAt' => 'datetime',
        'libredeskAccess' => 'boolean',
        'cliAccess' => 'boolean',
        'isActive' => 'boolean',
        'failedLoginCount' => 'integer',
        'lockedUntil' => 'datetime',
        'lastLoginAt' => 'datetime',
        'passwordChangedAt' => 'datetime',
        'googleLinkedAt' => 'datetime',
        'appleLinkedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
        'adMeasurementOptOutAt' => 'datetime',
    ];

    public function debtCalculations(): HasMany
    {
        return $this->hasMany(DebtCalculation::class, 'createdById', 'id');
    }

    public function rgpsCalculations(): HasMany
    {
        return $this->hasMany(RgpsCalculation::class, 'createdById', 'id');
    }

    public function memberships(): HasMany
    {
        return $this->hasMany(Membership::class, 'userId', 'id');
    }

    public function sessions(): HasMany
    {
        return $this->hasMany(Session::class, 'userId', 'id');
    }

    public function pushDevices(): HasMany
    {
        return $this->hasMany(PushDevice::class, 'userId', 'id');
    }

    public function loginChallenges(): HasMany
    {
        return $this->hasMany(LoginChallenge::class, 'userId', 'id');
    }

    public function preferences(): HasOne
    {
        return $this->hasOne(UserPreference::class, 'userId', 'id');
    }

    public function adminTasks(): HasMany
    {
        return $this->hasMany(AdminTask::class, 'requestedById', 'id');
    }

    public function appReleases(): HasMany
    {
        return $this->hasMany(AppRelease::class, 'requestedById', 'id');
    }

    public function noticeDismissals(): HasMany
    {
        return $this->hasMany(PlatformNoticeDismissal::class, 'userId', 'id');
    }
}
