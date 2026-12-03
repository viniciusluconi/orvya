<?php

namespace App\Modules\SearchApi;

use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;

/**
 * Dados públicos das consultas judiciais, lidos pelas páginas estáticas da Hostinger
 * (status.orvya.net e "Cobertura dos tribunais" em orvya.net): só o estado de cada tribunal e a
 * cobertura, sem contagens nem mensagens internas. Leitura aberta a qualquer origem (CORS `*`,
 * sem cookies) e guardada em cache.
 */
#[PublicRoute]
class StatusController extends Controller
{
    public function __construct(private SearchApiService $service) {}

    public function status()
    {
        return $this->publicJson($this->service->publicStatus(), 60);
    }

    public function coverage()
    {
        return $this->publicJson($this->service->publicCoverage(), 600);
    }

    private function publicJson(mixed $body, int $maxAge)
    {
        return response()->json($body)
            ->header('Cache-Control', "public, max-age={$maxAge}")
            ->header('Access-Control-Allow-Origin', '*')
            ->header('Vary', 'Origin');
    }
}
