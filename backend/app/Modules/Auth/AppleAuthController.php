<?php

namespace App\Modules\Auth;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Iniciar sessão com a Apple (app do iPhone). */
class AppleAuthController extends Controller
{
    public function __construct(private AppleAuthService $apple) {}

    private function noStore(mixed $payload): JsonResponse
    {
        return new JsonResponse($payload, 200, ['Cache-Control' => 'no-store'], self::JSON_FLAGS);
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function start(Request $request)
    {
        return $this->noStore($this->apple->start($request));
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function token(Request $request)
    {
        return $this->noStore($this->apple->signIn($request, $this->body(Schemas::appleToken())['identityToken']));
    }

    /** Meu perfil › Segurança: conectar o ID Apple exige a senha atual. */
    #[NoTenant]
    #[AllowReadOnly]
    #[HttpCode(200)]
    public function link(Request $request)
    {
        $body = $this->body(Schemas::appleLink());

        return $this->noStore($this->apple->link($body['identityToken'], $body['authorizationCode'] ?? null, $body['password']));
    }

    #[NoTenant]
    #[AllowReadOnly]
    #[HttpCode(204)]
    public function unlink()
    {
        $this->apple->unlink($this->body(Schemas::googlePassword())['password']);
    }
}
