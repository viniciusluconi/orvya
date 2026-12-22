<?php

namespace App\Modules\Auth;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Iniciar sessão com a Apple (app do iPhone e aplicativo web). */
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

    /** Navegador: Services ID, Return URL e nonce de uso único para o popup da Apple (login ou vínculo). */
    #[PublicRoute]
    #[HttpCode(200)]
    public function webStart(Request $request)
    {
        return $this->noStore($this->apple->startWeb($request));
    }

    /** Navegador: identity token do Services ID vira a sessão, com os mesmos cookies do login com senha. */
    #[PublicRoute]
    #[HttpCode(200)]
    public function webToken(Request $request)
    {
        $body = $this->body(Schemas::appleWebToken());

        return $this->noStore($this->apple->signIn($request, $body['identityToken'], true, $body['remember']));
    }

    /**
     * Cadastro: conta já ligada ao ID Apple entra direto; sem conta, a identidade fica guardada (30 minutos) e a tela
     * segue para `/signup?apple=1`.
     */
    #[PublicRoute]
    #[HttpCode(200)]
    public function signupStart(Request $request)
    {
        $body = $this->body(Schemas::appleSignupStart());

        return $this->noStore($this->apple->signupStart($request, $body['identityToken'], $body['name'] ?? null));
    }

    #[PublicRoute]
    public function signupInfo(Request $request)
    {
        return $this->noStore($this->apple->signupInfo($request));
    }

    #[PublicRoute]
    #[HttpCode(201)]
    public function signup(Request $request)
    {
        return $this->noStore($this->apple->signup($request, $this->body(Schemas::googleSignup())));
    }

    /** App do iPhone, "Continuar com a Apple": conta ligada entra; sem conta, a identidade cifrada para o cadastro. */
    #[PublicRoute]
    #[HttpCode(200)]
    public function appSignupStart(Request $request)
    {
        $body = $this->body(Schemas::appleSignupStart());

        return $this->noStore($this->apple->appSignupStart($request, $body['identityToken'], $body['name'] ?? null));
    }

    /** App do iPhone: conclui o cadastro com a identidade de `appSignupStart`, o nome e o celular. */
    #[PublicRoute]
    #[HttpCode(201)]
    public function appSignup(Request $request)
    {
        $body = $this->body(Schemas::appProviderSignup());

        return $this->noStore($this->apple->signup($request, $body, $body['signupToken']));
    }

    /** Meu perfil › Identificação: conectar o ID Apple exige a senha atual. */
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
