<?php

namespace App\Modules\SearchApi;

use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;

/**
 * Estado geral das consultas judiciais para a tela de acesso do app: só se todos os tribunais têm por onde ser
 * consultados, sem nomes de tribunais, sistemas ou fontes (18/12/2026: sem página pública de status nem lista de
 * cobertura). O detalhe fica em CourtStatusController, com login. Guardado em cache por 60 s.
 */
#[PublicRoute]
class StatusController extends Controller
{
    public function __construct(private SearchApiService $service) {}

    public function status()
    {
        return response()->json($this->service->publicOverall())
            ->header('Cache-Control', 'public, max-age=60');
    }
}
