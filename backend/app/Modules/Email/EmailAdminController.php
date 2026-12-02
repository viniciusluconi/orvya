<?php

namespace App\Modules\Email;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\Z;
use Illuminate\Http\Response;

/** Super Admin › Integrações › E-mail: API da Hostinger, entregabilidade, bloqueios e caixa de entrada. */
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

    #[RequirePlatform('platform.read')]
    public function inbound()
    {
        return $this->svc->inbound($this->q());
    }

    #[RequirePlatform('platform.read')]
    public function mailbox()
    {
        return $this->svc->mailboxPage($this->q());
    }

    #[RequirePlatform('platform.read')]
    public function library()
    {
        return $this->svc->library();
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function saveLibrary()
    {
        $b = $this->body(Z::object([
            'signatures' => Z::array(Z::object(['id' => Z::string()->max(40)->optional()->nullable(), 'name' => Z::string()->trim()->min(1, 'Dê um nome à assinatura.')->max(80), 'html' => Z::string()->max(50000), 'default' => Z::boolean()->optional()]))->max(30),
            'templates' => Z::array(Z::object(['id' => Z::string()->max(40)->optional()->nullable(), 'name' => Z::string()->trim()->min(1, 'Dê um nome ao modelo.')->max(80), 'subject' => Z::string()->max(250)->optional()->nullable(), 'html' => Z::string()->max(50000)]))->max(100),
        ]));

        return $this->svc->saveLibrary((array) $b);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function send()
    {
        $email = Common::email();
        $ref = Z::object(['uid' => Z::coerceNumber()->int()->min(1), 'folder' => Z::string()->max(60)->optional()->nullable()])->optional()->nullable();
        $b = $this->body(Z::object([
            'to' => Z::array($email)->max(50)->default([]),
            'cc' => Z::array($email)->max(50)->default([]),
            'bcc' => Z::array($email)->max(50)->default([]),
            'subject' => Z::string()->trim()->max(250)->default(''),
            'html' => Z::string()->max(2000000)->default(''),
            'fromName' => Z::string()->trim()->max(100)->optional()->nullable(),
            'attachments' => Z::array(Z::object(['filename' => Z::string()->min(1)->max(200), 'content' => Z::string()->max(35000000), 'contentType' => Z::string()->max(150)->optional()->nullable()]))->max(10)->default([]),
            'replyTo' => $ref,
            'forwardOf' => $ref,
        ]));

        return $this->svc->sendMail((array) $b);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function mailboxAction()
    {
        $b = $this->body(Z::object([
            'folder' => Z::string()->max(60)->optional()->nullable(),
            'uids' => Z::array(Z::coerceNumber()->int()->min(1))->min(1)->max(500),
            'action' => Z::enum(EmailAdminService::MAILBOX_ACTIONS),
        ]));

        return $this->svc->mailboxAction($b['folder'] ?? null, $b['uids'], $b['action']);
    }

    #[RequirePlatform('platform.read')]
    public function mailboxMessage(string $uid)
    {
        return $this->svc->mailboxMessage((int) $uid, $this->q()['folder'] ?? null);
    }

    #[RequirePlatform('platform.read')]
    public function mailboxAttachment(string $uid, string $attachmentId)
    {
        $file = $this->svc->mailboxAttachment((int) $uid, $attachmentId, $this->q()['folder'] ?? null);
        $name = str_replace(['"', "\r", "\n"], '', $file['filename']);

        return new Response($file['body'], 200, [
            'Content-Type' => $file['type'],
            'Content-Disposition' => 'attachment; filename="'.addslashes($name).'"; filename*=UTF-8\'\''.rawurlencode($name),
            'X-Content-Type-Options' => 'nosniff',
            'Content-Security-Policy' => 'sandbox',
            'Cache-Control' => 'private, no-store',
        ]);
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
