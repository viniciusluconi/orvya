<?php

namespace App\Modules\Auth;

use App\Core\Http\Attributes\AllowPendingPhone;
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
    public function __construct(private AuthService $auth, private SessionService $sessions, private PhoneVerificationService $phones) {}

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
    #[AllowPendingPhone]
    public function me()
    {
        return $this->auth->me();
    }

    /** Envia o código por SMS para confirmar (ou trocar) o celular de quem está logado. */
    #[NoTenant]
    #[AllowPendingPhone]
    #[AllowReadOnly]
    #[HttpCode(200)]
    public function phoneCode()
    {
        $b = $this->body(Schemas::phoneCode());

        return $this->phones->start($b['phone'], $b['password'] ?? null);
    }

    #[NoTenant]
    #[AllowPendingPhone]
    #[AllowReadOnly]
    #[HttpCode(200)]
    public function phoneVerify()
    {
        return $this->phones->confirm($this->body(Schemas::phoneVerify())['code']);
    }

    #[NoTenant]
    #[AllowReadOnly]
    #[HttpCode(204)]
    public function switchTenant(Request $request)
    {
        $this->auth->switchTenant($this->body(Schemas::switchTenant())['tenantId'], $request->headers->get('X-Orvya-Context'));
    }

    /** Devolve o token do pedido, com o mesmo formato exista a conta ou não; o código segue por e-mail ou SMS. */
    #[PublicRoute]
    #[HttpCode(200)]
    public function forgot(Request $request)
    {
        $body = $this->body(Schemas::forgotPassword());

        return $this->auth->forgotPassword($request, $body['email'], $body['channel'] ?? 'EMAIL');
    }

    #[PublicRoute]
    #[HttpCode(204)]
    public function reset(Request $request)
    {
        $body = $this->body(Schemas::resetPassword());
        $this->auth->resetPassword($request, $body['token'], $body['password']);
    }

    #[PublicRoute]
    #[HttpCode(204)]
    public function resetWithCode(Request $request)
    {
        $body = $this->body(Schemas::resetPasswordCode());
        $this->auth->resetPasswordWithCode($request, $body['token'], $body['code'], $body['password']);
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

        return $this->auth->acceptInvite($request, $b['token'], $b['name'], $b['password']);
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

        return $this->auth->resendSignup($request, $b['token'], $b['email'] ?? null, $b['phone'] ?? null);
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
