<?php

namespace App\Modules\Portal;

use App\Core\Http\Attributes\PortalRoute;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;

/** API do Portal do Cliente (portal.controller.ts): sessão kind=PORTAL; sessões do app recebem 404. */
#[PortalRoute]
#[RequirePlanFunction('customerPortal')]
class PortalController extends Controller
{
    public function __construct(private PortalService $svc) {}

    public function me()
    {
        return $this->svc->me();
    }

    public function matters()
    {
        return $this->svc->matters($this->query(Schemas::matters()));
    }

    public function matter(string $id)
    {
        return $this->svc->matter($id);
    }

    public function documents()
    {
        return $this->svc->documents();
    }

    public function invoices()
    {
        return $this->svc->invoices();
    }

    public function news()
    {
        return $this->svc->news();
    }

    public function profile()
    {
        return $this->svc->profile();
    }

    public function updateProfile()
    {
        return $this->svc->updateProfile($this->body(Schemas::profile()));
    }

    public function download(string $id)
    {
        return $this->svc->download($id);
    }
}
