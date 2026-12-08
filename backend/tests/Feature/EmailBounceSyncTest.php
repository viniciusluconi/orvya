<?php

namespace Tests\Feature;

use App\Models\EmailInbound;
use App\Modules\Email\InboxSync;
use App\Modules\Email\MailApiSettings;
use App\Modules\Email\Suppressions;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Caixa de e-mail do Super Admin removida (08/12/2026): da caixa de envio, só as devoluções são tratadas. */
class EmailBounceSyncTest extends TestCase
{
    protected function tearDown(): void
    {
        app(MailApiSettings::class)->clear();
        parent::tearDown();
    }

    public function test_devolucao_bloqueia_o_endereco_e_as_demais_mensagens_ficam_intactas(): void
    {
        $api = app(MailApiSettings::class);
        $api->update(['tokenEnc' => $api->enc('token-de-teste'), 'mailboxId' => 'caixa-1', 'address' => 'nao-responda@orvya.net', 'enabled' => true]);
        $run = bin2hex(random_bytes(4));
        $recipient = "inexistente-$run@exemplo.com";
        $source = implode("\r\n", [
            'From: mailer-daemon@hostinger.com', 'Subject: Undelivered Mail Returned to Sender',
            'Content-Type: multipart/report; report-type=delivery-status; boundary="b"', '', '--b',
            'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; hostinger.com', '',
            "Final-Recipient: rfc822; $recipient", 'Action: failed', 'Status: 5.1.1', 'Diagnostic-Code: smtp; 550 5.1.1 User unknown', '', '--b--',
        ]);
        Http::fake([
            '*/messages/12/source' => Http::response($source),
            '*/messages/12' => Http::response(''),
            '*/folders/INBOX/messages?*' => Http::response(['data' => [
                ['uid' => 12, 'messageId' => "<devolucao-$run@hostinger.com>", 'from' => ['name' => '', 'address' => 'mailer-daemon@hostinger.com'], 'to' => [['address' => 'nao-responda@orvya.net']], 'subject' => 'Undelivered Mail Returned to Sender', 'date' => '2026-12-08T12:00:00Z'],
                ['uid' => 11, 'messageId' => "<pergunta-$run@exemplo.com>", 'from' => ['name' => 'Cliente', 'address' => 'cliente@exemplo.com'], 'to' => [['address' => 'suporte@orvya.net']], 'subject' => 'Dúvida', 'date' => '2026-12-08T11:00:00Z'],
            ]]),
        ]);

        $this->assertSame(['processed' => 2, 'bounces' => 1], app(InboxSync::class)->run());
        $this->assertSame('HARD_BOUNCE', Suppressions::activeFor($recipient)?->reason);
        $this->assertSame($recipient, EmailInbound::admin()->where('messageId', "<devolucao-$run@hostinger.com>")->value('bounceEmail'));
        $this->assertFalse(EmailInbound::admin()->where('messageId', "<pergunta-$run@exemplo.com>")->exists());
        Http::assertNotSent(static fn (Request $r) => str_contains($r->url(), '/messages/11'));

        $this->assertSame(['processed' => 0, 'bounces' => 0], app(InboxSync::class)->run(), 'a segunda leitura não repete a devolução');
    }

    public function test_rotas_da_caixa_removidas_e_as_do_envio_mantidas(): void
    {
        $client = $this->createSuperAdmin()['client'];
        foreach (['mailbox', 'mailbox/1', 'library', 'inbound'] as $path) {
            $this->assertSame(404, $client->get("/superadmin/email/$path")->status(), $path);
        }
        $client->get('/superadmin/email')->assertOk()->assertJsonMissingPath('stats.inbound');
        $client->get('/superadmin/email/suppressions')->assertOk();
    }
}
