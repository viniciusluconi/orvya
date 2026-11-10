<?php

namespace App\Modules\SearchApi;

use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** Catálogo de modalidades de busca (SearchCatalogController em search-api.controller.ts). */
class SearchCatalogController extends Controller
{
    public function __construct(private SearchApiService $service) {}

    #[RequireOffice('records.create')]
    public function catalog()
    {
        return $this->service->catalog();
    }
}
