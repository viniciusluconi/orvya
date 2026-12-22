<?php

namespace App\Modules\SearchApi;

use App\Core\Http\Controller;

/**
 * Situação e cobertura dos tribunais para quem está logado (a IA de suporte consulta por aqui): o estado de cada
 * tribunal e os sistemas atendidos, sem dizer por qual caminho cada um é lido.
 */
class CourtStatusController extends Controller
{
    public function __construct(private SearchApiService $service) {}

    public function status()
    {
        return response()->json($this->service->publicStatus());
    }

    public function coverage()
    {
        return response()->json($this->service->courtCoverage());
    }
}
