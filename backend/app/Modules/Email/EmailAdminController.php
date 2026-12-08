<?php

namespace App\Modules\Email;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\Z;

/** Super Admin › Integrações › E-mail: API da Hostinger, entregabilidade, devoluções e bloqueios. */
#[RequirePlatformAreas('PLATFORM')]
class EmailAdminController extends Controller
{
    public function __construct(private EmailAdminService $svc, private ReachSync $reach) {}

    private function q(): array
    {
        return (array) $this->query(Common::flatQuerySchema());
    }

    #[RequirePlatform('platform.read')]
    public function overview()
    {
        return $this->svc->overview() + ['reach' => $this->reach->view()];
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function saveApi()
    {
        $b = $this->body(Z::object([
            'token' => Z::string()->trim()->max(400)->optional()->nullable(),
            'mailboxId' => Z::string()->trim()->max(100)->optional()->nullable(),
            'fromName' => Z::string()->trim()->max(100)->optional()->nullable(),
            'enabled' => Z::boolean()->optional(),
        ]));

        return $this->svc->saveApi((array) $b);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function disconnect()
    {
        return $this->svc->disconnect();
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function webhook()
    {
        return $this->svc->ensureWebhook();
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function test()
    {
        return $this->svc->testApi($this->body(Z::object(['to' => Common::email()]))['to']);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function syncInbox()
    {
        return $this->svc->syncInbox();
    }

    #[RequirePlatform('platform.read')]
    public function suppressions()
    {
        return $this->svc->suppressions($this->q());
    }

    #[RequirePlatform('platform.write')]
    public function block()
    {
        $b = $this->body(Z::object(['email' => Common::email(), 'detail' => Z::string()->trim()->max(300)->optional()->nullable()]));

        return $this->svc->block($b['email'], Js::truthy($b['detail'] ?? null) ? $b['detail'] : null);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function release(string $id)
    {
        return $this->svc->release($id);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function saveReach()
    {
        $b = $this->body(Z::object([
            'token' => Z::string()->trim()->max(400)->optional()->nullable(),
            'profileUuid' => Z::string()->trim()->max(100)->optional()->nullable(),
            'enabled' => Z::boolean()->optional(),
        ]));

        return $this->reach->save((array) $b);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function syncReach()
    {
        return $this->reach->run(true);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function disconnectReach()
    {
        return $this->reach->disconnect();
    }
}
