<?php

namespace App\Modules\Superadmin;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Shared\Schemas\Common;
use App\Modules\Superadmin\Libredesk\LibredeskSyncService;

/** Usuários globais e Super Admins (superadmin.controller.ts). */
#[RequirePlatformAreas('CLIENTS')]
class UsersAdminController extends Controller
{
    public function __construct(private UsersAdminService $u, private UserDevicesService $devices, private LibredeskSyncService $libredesk) {}

    private function q(): array
    {
        return (array) $this->query(Common::flatQuerySchema());
    }

    #[RequirePlatform('platform.read')]
    public function list()
    {
        return $this->u->list($this->q());
    }

    /** Lote: cada pessoa passa pelas mesmas regras da ação individual. */
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function bulk()
    {
        $b = $this->body(Schemas::userBulk());

        return $this->u->bulk($b['action'], $b['ids']);
    }

    #[RequirePlatform('platform.read')]
    public function csv()
    {
        return Http::sendFile($this->u->csv($this->q()), 'orvya-usuarios-'.Http::stamp().'.csv', Http::CSV);
    }

    #[RequirePlatform('platform.read')]
    public function detail(string $id)
    {
        return $this->u->detail($id);
    }

    #[RequirePlatform('platform.read')]
    public function audit(string $id)
    {
        return $this->u->auditOf($id, $this->q());
    }

    #[RequirePlatform('platform.write')]
    public function update(string $id)
    {
        return $this->u->update($id, $this->body(Schemas::userUpdate()));
    }

    #[RequirePlatform('platform.write')]
    public function removeUser(string $id)
    {
        return $this->u->remove($id);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function reset(string $id)
    {
        return $this->u->passwordReset($id, $this->body(Schemas::passwordResetDelivery())['delivery']);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function revoke(string $id)
    {
        return $this->u->revokeSessions($id, $this->body(Schemas::revokeSessions())['sessionId'] ?? null);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function unlock(string $id)
    {
        return $this->u->unlock($id);
    }

    #[RequirePlatform('platform.read')]
    public function devices(string $id)
    {
        return $this->devices->list($id);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function testDevices(string $id)
    {
        return $this->devices->test($id, $this->body(Schemas::deviceTest())['deviceId'] ?? null);
    }

    #[RequirePlatform('platform.write')]
    public function removeDevice(string $id, string $deviceId)
    {
        return $this->devices->remove($id, $deviceId);
    }

    #[RequirePlatform('platform.read')]
    public function admins()
    {
        return $this->u->admins();
    }

    #[RequirePlatform('platform.read')]
    public function lookup()
    {
        return $this->u->lookup($this->q()['email'] ?? null);
    }

    #[RequirePlatform('platform.superadmins.manage')]
    public function grant()
    {
        return $this->u->grant($this->body(Schemas::adminGrant()));
    }

    #[RequirePlatform('platform.superadmins.manage')]
    public function setRole(string $userId)
    {
        $b = $this->body(Schemas::adminRole());

        return $this->u->setRole($userId, $b['role'], $b['platformAreas'] ?? null);
    }

    #[RequirePlatform('platform.superadmins.manage')]
    #[HttpCode(204)]
    public function revokeRole(string $userId)
    {
        $this->u->revoke($userId);
    }

    /** Se a integração com o Libredesk está ligada e as funções que existem lá, para a Equipe Superadmin. */
    #[RequirePlatform('platform.read')]
    public function libredeskOptions()
    {
        return $this->libredesk->options();
    }

    #[RequirePlatform('platform.superadmins.manage')]
    public function setLibredesk(string $userId)
    {
        $b = $this->body(Schemas::adminLibredesk());
        $this->libredesk->setAccess($userId, (bool) $b['access'], $b['role'] ?? null);

        return collect($this->u->admins())->firstWhere('id', $userId);
    }

    #[RequirePlatform('platform.superadmins.manage')]
    public function setCli(string $userId)
    {
        return $this->u->setCli($userId, (bool) $this->body(Schemas::adminCli())['access']);
    }
}
