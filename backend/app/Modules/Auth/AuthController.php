<?php

namespace App\Modules\Auth;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\AnySession;
use App\Core\Http\Attributes\DuringInstall;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;
use App\Core\Services\SessionService;
use Illuminate\Http\Request;

/** Autenticação e sessão (auth.controller.ts). */
class AuthController extends Controller
{
    public function __construct(private AuthService $auth, private SessionService $sessions) {}

    /** A tela /install também precisa do token CSRF (double-submit) antes de a instalação existir. */
    #[PublicRoute]
    #[DuringInstall]
    public function csrf(Request $request)
    {
        return ['csrfToken' => $this->sessions->ensureCsrf($request)];
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function login(Request $request)
    {
        $body = $this->body(Schemas::login());

        return $this->auth->login($request, $body['email'], $body['password'], $body['remember']);
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function requestLoginCode(Request $request)
    {
        $body = $this->body(Schemas::loginCodeRequest());

        return $this->auth->requestLoginCode($request, $body['email']);
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function verifyLoginCode(Request $request)
    {
        $body = $this->body(Schemas::loginCodeVerify());

        return $this->auth->verifyLoginCode($request, $body['token'], $body['code'], $body['remember']);
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function verifyLoginLink(Request $request)
    {
        $body = $this->body(Schemas::loginLinkVerify());

        return $this->auth->verifyLoginCode($request, $body['token'], $body['secret'], $body['remember'], true);
    }

    #[PublicRoute]
    #[HttpCode(204)]
    public function logout(Request $request)
    {
        $this->auth->logout($request);
    }

    #[NoTenant]
    #[AnySession]
    public function me()
    {
        return $this->auth->me();
    }

    #[NoTenant]
    #[AllowReadOnly]
    #[HttpCode(204)]
    public function switchTenant()
    {
        $this->auth->switchTenant($this->body(Schemas::switchTenant())['tenantId']);
    }

    #[PublicRoute]
    #[HttpCode(204)]
    public function forgot(Request $request)
    {
        $this->auth->forgotPassword($request, $this->body(Schemas::forgotPassword())['email']);
    }

    #[PublicRoute]
    #[HttpCode(204)]
    public function reset(Request $request)
    {
        $body = $this->body(Schemas::resetPassword());
        $this->auth->resetPassword($request, $body['token'], $body['password']);
    }

    #[PublicRoute]
    public function inviteInfo(string $token)
    {
        return $this->auth->inviteInfo($token);
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function accept(Request $request)
    {
        $b = $this->body(Schemas::acceptInvite());

        return $this->auth->acceptInvite($request, $b['token'], $b['name'], $b['password'], $b['gender']);
    }

    #[PublicRoute]
    #[HttpCode(201)]
    public function signup(Request $request)
    {
        return $this->auth->signup($request, $this->body(Schemas::signup()));
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function verifySignup(Request $request)
    {
        $b = $this->body(Schemas::signupVerify());

        return $this->auth->verifySignup($request, $b['token'], $b['code']);
    }

    #[PublicRoute]
    #[HttpCode(200)]
    public function resendSignup(Request $request)
    {
        $b = $this->body(Schemas::signupResend());

        return $this->auth->resendSignup($request, $b['token'], $b['email'] ?? null);
    }

    #[NoTenant]
    #[AnySession]
    #[AllowReadOnly]
    #[HttpCode(204)]
    public function password()
    {
        $b = $this->body(Schemas::changePassword());
        $this->auth->changePassword($b['currentPassword'], $b['newPassword']);
    }

    #[NoTenant]
    public function sessionsList()
    {
        return $this->auth->listSessions();
    }

    #[NoTenant]
    #[AllowReadOnly]
    #[HttpCode(204)]
    public function revoke(string $id)
    {
        $this->auth->revokeSession($id);
    }
}
