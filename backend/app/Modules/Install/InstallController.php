<?php

namespace App\Modules\Install;

use App\Core\Http\Attributes\DuringInstall;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;
use App\Core\Validation\Undefined;
use Illuminate\Http\Request;

/** Assistente de instalação (install.controller.ts). */
#[PublicRoute]
#[DuringInstall]
class InstallController extends Controller
{
    public function __construct(private InstallService $install) {}

    public function status()
    {
        return $this->install->status();
    }

    #[HttpCode(200)]
    public function verify(Request $request)
    {
        return $this->install->verifyToken($request, $this->body(Schemas::verifyToken())['token']);
    }

    public function context(Request $request)
    {
        $this->install->assertInstallCookie($request);

        return $this->install->context();
    }

    #[HttpCode(200)]
    public function validate(Request $request)
    {
        $b = $this->body(Schemas::validate());
        $this->install->assertInstallCookie($request);

        return $this->install->validate($b['step'], array_key_exists('data', $b) ? $b['data'] : Undefined::get());
    }

    #[HttpCode(200)]
    public function smtpTest(Request $request)
    {
        $b = $this->body(Schemas::smtpTest());
        $this->install->assertInstallCookie($request);

        return $this->install->smtpTest($b['smtp'] ?? Undefined::get(), $b['to']);
    }

    #[HttpCode(200)]
    public function asaasTest(Request $request)
    {
        $b = $this->body(Schemas::asaasTest());
        $this->install->assertInstallCookie($request);

        return $this->install->asaasTest($b['environment'], $b['apiKey'] ?? null);
    }

    #[HttpCode(201)]
    public function complete(Request $request)
    {
        $body = Controller::rawBody($request);
        $this->install->assertInstallCookie($request);

        return $this->install->complete($request, $body);
    }
}
