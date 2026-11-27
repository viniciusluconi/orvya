<?php

namespace App\Modules\Publications;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;

/** Tratamento de publicações: Recebidas → Atribuídas | Descartadas. */
#[RequireOffice('publications.access')]
#[RequirePlanFunction('publications')]
class PublicationsController extends Controller
{
    public function __construct(private PublicationsService $svc) {}

    public function list()
    {
        return $this->svc->list($this->query(Schemas::publicationListQuery()));
    }

    public function counts()
    {
        return $this->svc->counts();
    }

    public function import()
    {
        return $this->svc->import($this->body(Schemas::publicationImport()));
    }

    public function get(string $id)
    {
        return $this->svc->get($id);
    }

    public function suggestions(string $id)
    {
        return $this->svc->suggestions($id);
    }

    #[HttpCode(200)]
    public function assign(string $id)
    {
        return $this->svc->assign($id, $this->body(Schemas::publicationAssign()));
    }

    #[HttpCode(200)]
    public function complete(string $id)
    {
        return $this->svc->complete($id);
    }

    /** A publicação não é do escritório (veio por engano): sai do app. */
    #[HttpCode(200)]
    public function exclude(string $id)
    {
        return $this->svc->exclude($id);
    }

    #[HttpCode(200)]
    public function discard(string $id)
    {
        return $this->svc->discard($id);
    }

    #[HttpCode(200)]
    public function restore(string $id)
    {
        return $this->svc->restore($id);
    }
}
