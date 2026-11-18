<?php

namespace App\Modules\PublicTools;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use Illuminate\Http\Request;

/** Rotas públicas da busca pela OAB (site, sem login e sem cookie). */
#[PublicRoute]
#[SkipCsrf]
class OabPreviewController extends Controller
{
    public function __construct(private OabPreviewService $preview) {}

    public function challenge()
    {
        $this->preview->assertEnabled();

        return response()->json(ProofOfWork::create())->header('Cache-Control', 'no-store');
    }

    #[HttpCode(200)]
    public function request(Request $request)
    {
        $input = $this->body(Schemas::oabPreview(), $request);
        $result = $this->preview->request((string) $request->ip(), $input);

        return response()->json($result, $result['status'] === 'queued' ? 202 : 200);
    }

    public function status(string $id)
    {
        return $this->preview->status($id);
    }
}
