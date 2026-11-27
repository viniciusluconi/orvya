<?php

namespace App\Modules\Publications;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;

/** Pesquisas em diários oficiais (Admin › Publicações). */
#[RequireOffice('publications.access')]
#[RequirePlanFunction('publications')]
class PublicationSearchesController extends Controller
{
    public function __construct(private PublicationsService $svc) {}

    public function list()
    {
        return $this->svc->listSearches();
    }

    public function create()
    {
        return $this->svc->createSearch($this->body(Schemas::publicationSearch()));
    }

    public function update(string $id)
    {
        return $this->svc->updateSearch($id, $this->body(Schemas::publicationSearch()));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->deleteSearch($id);
    }
}
