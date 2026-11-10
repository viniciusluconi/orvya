<?php

namespace App\Modules\Publications;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use Illuminate\Http\Request;

/** Pesquisas em diários oficiais / intimações eletrônicas (Admin › Publicações). */
#[RequireOffice('publications.access')]
class PublicationSearchesController extends Controller
{
    public function __construct(private PublicationsService $svc) {}

    public function list(Request $request)
    {
        $kind = $request->query('kind');

        return $this->svc->listSearches($kind === 'DIARIO' || $kind === 'INTIMACAO' ? $kind : null);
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
