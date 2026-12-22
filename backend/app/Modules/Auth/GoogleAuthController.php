<?php

namespace App\Modules\Auth;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;

/** Login com Google (OpenID Connect, escopos `openid email profile`). */
class GoogleAuthController extends Controller
{
    public function __construct(private GoogleAuthService $google) {}

    private function noStore(mixed $payload, int $status = 200): JsonResponse
    {
        return new JsonResponse($payload, $status, ['Cache-Control' => 'no-store'], self::JSON_FLAGS);
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function startIdentity(Request $request)
    {
        return $this->noStore($this->google->startIdentity($request, $this->body(Schemas::googleIdentityStart())));
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function identity(Request $request)
    {
        return $this->noStore($this->google->identity($request, $this->body(Schemas::googleIdentityCredential())['credential']));
    }

    /** Botão "Entrar com Google": grava o estado (state/nonce/PKCE) e redireciona ao Google. */
    #[PublicRoute]
    public function start(Request $request)
    {
        $q = Schemas::googleStart()->safeParse($request->query->all());
        $url = $q['success'] ? $this->google->start($request, $q['data']) : $this->google->appUrl('/login?erroGoogle=falhou');

        return new RedirectResponse($url, 302, ['Cache-Control' => 'no-store']);
    }

    /** Authorized redirect URI do Google Cloud: `<APP_URL>/api/v1/auth/google/callback`. */
    #[PublicRoute]
    public function callback(Request $request)
    {
        $url = $this->google->callback($request, $request->query->all());

        return new RedirectResponse($url, 302, ['Cache-Control' => 'no-store', 'Referrer-Policy' => 'no-referrer']);
    }

    /** Troca do código de uso único da Custom Tab no Android. */
    #[PublicRoute]
    #[HttpCode(200)]
    public function appExchange(Request $request)
    {
        $body = $this->body(Schemas::googleAppExchange());

        return $this->noStore($this->google->appExchange($request, $body['code'], $body['verifier']));
    }

    /** App do iPhone: client ID iOS e nonce de uso único para abrir o Google. */
    #[PublicRoute]
    #[HttpCode(200)]
    public function appStart(Request $request)
    {
        return $this->noStore($this->google->appStart($request));
    }

    /** App do iPhone: ID token do Google (cliente iOS) vira a sessão, com os mesmos cookies do login com senha. */
    #[PublicRoute]
    #[HttpCode(200)]
    public function appToken(Request $request)
    {
        return $this->noStore($this->google->appSignIn($request, $this->body(Schemas::googleAppToken())['idToken']));
    }

    /** App do iPhone, "Continuar com o Google": conta ligada entra; sem conta, a identidade cifrada para o cadastro. */
    #[PublicRoute]
    #[HttpCode(200)]
    public function appSignupStart(Request $request)
    {
        return $this->noStore($this->google->appSignupStart($request, $this->body(Schemas::googleAppToken())['idToken']));
    }

    /** App do iPhone: conclui o cadastro com a identidade de `appSignupStart`, o nome e o celular. */
    #[PublicRoute]
    #[HttpCode(201)]
    public function appSignup(Request $request)
    {
        $body = $this->body(Schemas::appProviderSignup());

        return $this->google->signup($request, $body, $body['signupToken']);
    }

    #[PublicRoute]
    public function signupInfo(Request $request)
    {
        return $this->google->signupInfo($request);
    }

    #[PublicRoute]
    #[HttpCode(201)]
    public function signup(Request $request)
    {
        return $this->google->signup($request, $this->body(Schemas::googleSignup()));
    }

    /** Meu perfil › Identificação: devolve o endereço do Google para conectar a conta. */
    #[NoTenant]
    #[AllowReadOnly]
    #[HttpCode(200)]
    public function link(Request $request)
    {
        return $this->google->startLink($request, $this->body(Schemas::googlePassword())['password']);
    }

    #[NoTenant]
    #[AllowReadOnly]
    #[HttpCode(204)]
    public function unlink()
    {
        $this->google->unlink($this->body(Schemas::googlePassword())['password']);
    }
}
