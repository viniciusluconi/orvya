<?php

namespace App\Modules\Search;

use App\Core\Http\Controller;

/** `GET /search?q=&type=all|task|deadline|hearing|event|lawsuit|case|appeal|incident|consultation|contact`; com `totals=1`, página com os totais (`SearchService::page`). */
class SearchController extends Controller
{
    public function __construct(private SearchService $svc) {}

    public function search()
    {
        $q = $this->query(Schemas::searchQuery());

        if (isset($q['totals'])) {
            return $this->svc->page($q['q'], $q['type'], $q['limit'], $q['cursor'] ?? null);
        }

        return $this->svc->search($q['q'], $q['type'], $q['limit']);
    }
}
