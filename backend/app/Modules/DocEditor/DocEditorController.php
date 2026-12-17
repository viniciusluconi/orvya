<?php

namespace App\Modules\DocEditor;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Validation\Z;
use Illuminate\Http\Request;

/** Editor de .docx no visualizador (ONLYOFFICE): ver DocEditorService. */
class DocEditorController extends Controller
{
    public function __construct(private DocEditorService $svc) {}

    /** Se o botão Editar aparece: o serviço do editor está configurado. */
    public function status()
    {
        return ['enabled' => DocEditorService::enabled()];
    }

    #[HttpCode(200)]
    public function open()
    {
        return $this->svc->open($this->body(Z::object([
            'type' => Z::enum(DocEditorService::TYPES),
            'id' => Z::string('Obrigatório')->min(1, 'Obrigatório')->max(64),
            'attachmentId' => Z::string()->max(64)->optional(),
            'index' => Z::number()->int()->min(0)->optional(),
            'dark' => Z::boolean()->optional(),
        ])));
    }

    #[HttpCode(200)]
    public function finish(string $key)
    {
        return $this->svc->finish($key);
    }

    #[PublicRoute]
    #[SkipCsrf]
    public function file(Request $request, string $token)
    {
        return $this->svc->download($token, $request->headers->get('AuthorizationJwt'));
    }

    #[PublicRoute]
    #[SkipCsrf]
    #[HttpCode(200)]
    public function callback(Request $request, string $token)
    {
        $body = json_decode($request->getContent(), true);

        return $this->svc->callback($token, is_array($body) ? $body : [], $request->headers->get('AuthorizationJwt'));
    }
}
