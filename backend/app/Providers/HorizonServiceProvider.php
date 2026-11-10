<?php

namespace App\Providers;

use App\Core\Services\SessionService;
use App\Core\Shared\Permissions;
use App\Models\InstallationState;
use Illuminate\Support\ServiceProvider;
use Laravel\Horizon\Horizon;

class HorizonServiceProvider extends ServiceProvider
{
    public function boot(): void
    {
        // O painel do Horizon exige sessão de Super Admin com acesso à área Operação.
        Horizon::auth(static function ($request) {
            $session = app(SessionService::class)->resolve($request);
            if (! $session || $session->impersonatedBy) {
                return false;
            }
            $first = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
            $access = ['platformAreas' => $session->user->platformAreas ?? [], 'isPrimarySuperAdmin' => $first === $session->userId];

            return Permissions::hasPlatformPermission($session->user->platformRole, 'platform.ops.read', $access);
        });
    }
}
