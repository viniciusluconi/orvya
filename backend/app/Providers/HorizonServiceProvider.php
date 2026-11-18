<?php

namespace App\Providers;

use App\Core\Http\Middleware\AuthGuard;
use App\Core\Services\SessionService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Permissions;
use App\Core\Support\Network;
use App\Models\InstallationState;
use Illuminate\Support\ServiceProvider;
use Laravel\Horizon\Horizon;

class HorizonServiceProvider extends ServiceProvider
{
    public function boot(): void
    {
        // O painel do Horizon exige sessão de Super Admin com acesso à área Operação, do IP autorizado.
        Horizon::auth(static function ($request) {
            $session = app(SessionService::class)->resolve($request);
            if (! $session || $session->impersonatedBy) {
                return false;
            }
            $first = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
            $access = ['platformAreas' => $session->user->platformAreas ?? [], 'isPrimarySuperAdmin' => $first === $session->userId];
            if (! Permissions::hasPlatformPermission($session->user->platformRole, 'platform.ops.read', $access)) {
                return false;
            }
            // As mesmas regras do painel: lista de IPs do Super Admin e, na área Operação, a lista obrigatória.
            $security = app(SettingsService::class)->get('security', []);
            $security = is_array($security) ? $security : [];

            return Network::ipAllowed($request->ip(), $security['superadminIpAllowlist'] ?? null) && AuthGuard::operationsAllowed($security);
        });
    }
}
