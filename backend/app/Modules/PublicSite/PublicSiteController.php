<?php

namespace App\Modules\PublicSite;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Http\ResponseCookies;
use App\Modules\Marketing\Schemas as MarketingSchemas;
use App\Modules\Marketing\SiteHitsService;
use App\Modules\PublicTools\OabPreviewService;
use App\Modules\PublicTools\ProofOfWork;
use App\Modules\PublicTools\Schemas as PublicToolsSchemas;
use Illuminate\Http\Request;
use Throwable;

/**
 * API do site externo (site público e central de ajuda fora do app), chamada servidor a servidor. `GET /public/site`
 * é aberta; a medição (`/public/site/hits`) e a busca pela OAB (`/public/site/oab-preview*`) passam pelo
 * {@see SiteKey} e usam o IP e o navegador do visitante ({@see SiteVisitor}). O chat do site (`/public/site/chat*`)
 * fica no Atendimento (`Support/Site/SiteChatController`), com as mesmas regras de chave e visitante.
 */
#[PublicRoute]
#[SkipCsrf]
class PublicSiteController extends Controller
{
    public function __construct(private PublicSiteService $site, private SiteHitsService $hits, private OabPreviewService $oabPreview) {}

    public function site()
    {
        $response = response()->json($this->site->snapshot(), 200, [], self::JSON_FLAGS)->header('Cache-Control', 'public, max-age=60');
        // Resposta guardada em cache compartilhado não leva o cookie CSRF de quem chamou primeiro.
        ResponseCookies::reset();

        return $response;
    }

    #[HttpCode(204)]
    public function hit(Request $request)
    {
        $hit = $this->body(MarketingSchemas::hit(), $request);
        $visitor = SiteVisitor::of($request);
        try {
            $this->hits->record($visitor->ip, $visitor->agent, $hit);
        } catch (Throwable $e) {
            report($e);
        }

        return response()->noContent();
    }

    public function oabChallenge()
    {
        $this->oabPreview->assertEnabled();

        return response()->json(ProofOfWork::create())->header('Cache-Control', 'no-store');
    }

    #[HttpCode(200)]
    public function oabRequest(Request $request)
    {
        $input = $this->body(PublicToolsSchemas::oabPreview(), $request);
        $result = $this->oabPreview->request(SiteVisitor::of($request)->ip, $input);

        return response()->json($result, $result['status'] === 'queued' ? 202 : 200);
    }

    public function oabStatus(string $id)
    {
        return $this->oabPreview->status($id);
    }
}
