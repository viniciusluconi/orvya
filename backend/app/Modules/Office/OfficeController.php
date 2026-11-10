<?php

namespace App\Modules\Office;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** Administração do escritório. Todas as rotas exigem a flag de administrador. */
#[RequireOffice('admin.access')]
class OfficeController extends Controller
{
    public function __construct(
        private OfficeService $office,
        private MembersService $members,
        private TeamsService $teams,
    ) {}

    public function get()
    {
        return $this->office->get();
    }

    public function update()
    {
        return $this->office->update($this->body(Schemas::office()));
    }

    public function billing()
    {
        return $this->office->billingSettings();
    }

    public function updateBilling()
    {
        return $this->office->updateBillingSettings($this->body(Schemas::billingSettings()));
    }

    public function usage()
    {
        return $this->office->usage();
    }

    // ---- Usuários ----

    public function listMembers()
    {
        return $this->members->list($this->query(Schemas::membersQuery()));
    }

    public function invite()
    {
        return $this->members->invite($this->body(Schemas::inviteMember()));
    }

    public function updateMember(string $id)
    {
        return $this->members->update($id, $this->body(Schemas::updateMember()));
    }

    public function removeMember(string $id)
    {
        return $this->members->remove($id);
    }

    #[HttpCode(200)]
    public function resend(string $id)
    {
        return $this->members->resendInvite($id);
    }

    // ---- Clientes do portal ----

    public function listPortal()
    {
        return $this->members->listPortalClients($this->query(Schemas::membersQuery()));
    }

    public function invitePortal()
    {
        return $this->members->invitePortalClient($this->body(Schemas::portalClient()));
    }

    public function updatePortal(string $id)
    {
        return $this->members->update($id, $this->body(Schemas::portalClientUpdate()));
    }

    #[HttpCode(200)]
    public function resendPortal(string $id)
    {
        return $this->members->resendInvite($id);
    }

    // ---- Equipes ----

    public function listTeams()
    {
        return $this->teams->list();
    }

    public function getTeam(string $id)
    {
        return $this->teams->get($id);
    }

    public function createTeam()
    {
        return $this->teams->create($this->body(Schemas::team()));
    }

    public function updateTeam(string $id)
    {
        return $this->teams->update($id, $this->body(Schemas::team()));
    }

    #[HttpCode(204)]
    public function removeTeam(string $id)
    {
        $this->teams->remove($id);
    }

    // ---- Certificados digitais ----

    public function certificates()
    {
        return $this->teams->certificates();
    }

    public function addCertificate()
    {
        $file = $this->uploaded('file', 2 * 1024 * 1024);

        return $this->teams->addCertificate($this->body(Schemas::certificate()), $file);
    }

    #[HttpCode(204)]
    public function removeCertificate(string $id)
    {
        $this->teams->removeCertificate($id);
    }

    // ---- Manutenção de conta ----

    #[HttpCode(200)]
    public function cleanupFinancial()
    {
        return $this->office->cleanupFinancial($this->body(Schemas::maintenanceConfirm())['confirm']);
    }

    #[HttpCode(200)]
    public function cleanupAccount()
    {
        return $this->office->cleanupAccount($this->body(Schemas::maintenanceConfirm())['confirm']);
    }

    // ---- Segurança (sessões) ----

    public function sessions()
    {
        return $this->office->sessionsList();
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function logoutAll()
    {
        return $this->office->logoutAll();
    }
}
