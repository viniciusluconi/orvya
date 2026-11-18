<?php

namespace App\Modules\PublicTools;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Validation\Z;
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
        $input = $this->body(Z::object([
            'oab' => Z::string()->trim()->regex('/^\d{1,7}$/', 'Informe só os números da OAB.'),
            'uf' => Z::string()->trim()->toUpperCase()->regex('/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/', 'Escolha a UF da OAB.'),
            'altcha' => Z::string()->min(10)->max(2000),
        ]), $request);
        $result = $this->preview->request((string) $request->ip(), $input);

        return response()->json($result, $result['status'] === 'queued' ? 202 : 200);
    }

    public function status(string $id)
    {
        return $this->preview->status($id);
    }
}
