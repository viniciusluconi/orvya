<?php

namespace App\Modules\Marketing;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use Illuminate\Http\Request;
use Throwable;

/**
 * `POST /public/hits`: o site manda uma visita ou um clique por `navigator.sendBeacon` (sem cookie, sem cabeçalho
 * próprio, por isso sem CSRF). Responde 204 sempre que o corpo é válido, conte ou não, para não ensinar o filtro.
 */
#[PublicRoute]
#[SkipCsrf]
class SiteHitsController extends Controller
{
    public function __construct(private SiteHitsService $hits) {}

    #[HttpCode(204)]
    public function hit(Request $request)
    {
        $hit = $this->body(Schemas::hit(), $request);
        try {
            $this->hits->record((string) $request->ip(), $request->userAgent(), $hit);
        } catch (Throwable $e) {
            report($e);
        }

        return response()->noContent();
    }
}
