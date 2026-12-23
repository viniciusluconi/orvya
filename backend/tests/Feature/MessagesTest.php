<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Services\MailService;
use App\Core\Services\SettingsService;
use App\Models\Contact;
use App\Models\ContactMessage;
use App\Models\EmailSuppression;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\MessageTemplate;
use App\Models\OutboundMessage;
use App\Modules\Email\MailApiSettings;
use App\Modules\Messages\MessageUnsubscribe;
use App\Modules\Trash\TrashService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Mensagens individuais ao cliente: modelos, e-mail com descadastro, WhatsApp, histórico, visibilidade e isolamento. */
class MessagesTest extends TestCase
{
    private function contact(array $t, array $extra = []): Contact
    {
        return Contact::admin()->create($extra + [
            'tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Ana '.self::uid(), 'isClient' => true, 'createdById' => $t['user']->id,
            'emails' => [['type' => 'PERSONAL', 'address' => 'ana-'.self::uid().'@cliente.test']],
            'phones' => [['type' => 'WHATSAPP', 'number' => '11987654321'], ['type' => 'PHONE_BUSINESS', 'number' => '1234']],
        ]);
    }

    private function matter(array $t, array $extra = []): Matter
    {
        return Matter::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Caso '.self::uid(), 'status' => 'ACTIVE', 'visibility' => 'PUBLIC', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
    }

    public function test_modelos_so_administrador_cadastra_e_todos_usam(): void
    {
        $t = $this->createTenantWithOwner();
        $res = $t['client']->post('/message-templates', ['name' => 'Boas-vindas', 'subject' => 'Olá, {{cliente.nome}}', 'body' => 'Bem-vindo ao {{escritorio.nome}}.']);
        $res->assertStatus(201)->assertJsonPath('kind', 'TEMPLATE');
        $id = $res->json('id');
        $t['client']->post('/message-templates', ['kind' => 'QUICK', 'name' => 'Recebido', 'subject' => 'ignorado', 'body' => 'Recebemos, obrigado!'])
            ->assertStatus(201)->assertJsonPath('subject', null);
        $t['client']->post('/message-templates', ['name' => ' ', 'body' => ''])->assertStatus(422);

        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $member['client']->post('/message-templates', ['name' => 'X', 'body' => 'Y'])->assertStatus(403);
        $member['client']->put("/message-templates/$id", ['name' => 'X', 'body' => 'Y'])->assertStatus(403);
        $member['client']->del("/message-templates/$id")->assertStatus(403);
        $this->assertSame(['TEMPLATE', 'QUICK'], array_column($member['client']->get('/message-templates')->assertStatus(200)->json(), 'kind'));

        $t['client']->put("/message-templates/$id", ['name' => 'Boas-vindas 2', 'body' => 'Oi'])->assertStatus(200)->assertJsonPath('name', 'Boas-vindas 2');
        $t['client']->del("/message-templates/$id")->assertStatus(204);
        $this->assertSame(1, MessageTemplate::admin()->where('tenantId', $t['tenant']->id)->count());
    }

    public function test_email_com_variaveis_fica_no_historico_do_contato_e_do_processo(): void
    {
        $t = $this->createTenantWithOwner(['name' => 'Silva Advogados']);
        Database::connection('admin')->table('Tenant')->where('id', $t['tenant']->id)->update(['email' => 'contato@silva.test']);
        $c = $this->contact($t);
        $m = $this->matter($t);
        $to = $c->emails[0]['address'];

        $rendered = $t['client']->post('/messages/render', ['contactId' => $c->id, 'matterId' => $m->id, 'subject' => 'Sobre {{processo.titulo}}', 'body' => 'Olá, {{cliente.nome}}. {{desconhecida.var}}'])->assertStatus(200);
        $this->assertSame('Sobre '.$m->title, $rendered->json('subject'));
        $this->assertSame("Olá, {$c->name}. {{desconhecida.var}}", $rendered->json('body'));

        $ctx = $t['client']->get("/messages/context?contactId={$c->id}")->assertStatus(200);
        $this->assertSame([['address' => $to, 'blocked' => null]], $ctx->json('emails'));
        $this->assertSame(['11987654321'], array_column($ctx->json('phones'), 'number'));

        // Só endereço do cadastro: nada de destinatário avulso.
        $t['client']->post('/messages/email', ['contactId' => $c->id, 'to' => 'outro@x.test', 'subject' => 'A', 'body' => 'B'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'to');

        $sent = $t['client']->post('/messages/email', ['contactId' => $c->id, 'matterId' => $m->id, 'to' => mb_strtoupper($to), 'subject' => 'Andamento', 'body' => "Olá, {{cliente.nome}}.\n\nSeu processo andou."])->assertStatus(201);
        $this->assertSame('EMAIL', $sent->json('channel'));
        $this->assertSame("Olá, {$c->name}.\n\nSeu processo andou.", $sent->json('body'));
        $row = ContactMessage::admin()->findOrFail($sent->json('id'));
        $out = OutboundMessage::admin()->findOrFail($row->outboundMessageId);
        $this->assertSame('contact.message', $out->template);
        $this->assertSame($to, $out->to);
        $this->assertSame('contato@silva.test', $out->payload['replyTo']);
        $this->assertStringContainsString('Seu processo andou.', $out->payload['html']);
        $this->assertStringContainsString('Para responder, fale com o escritório Silva Advogados', $out->payload['html']);
        $this->assertSame(MessageUnsubscribe::url($row->id), $out->payload['unsubscribeUrl']);

        $this->assertSame([$row->id], array_column($t['client']->get("/messages?contactId={$c->id}")->json(), 'id'));
        $this->assertSame([$row->id], array_column($t['client']->get("/messages?matterId={$m->id}")->json(), 'id'));
        $this->assertSame($m->title, $t['client']->get("/messages?contactId={$c->id}")->json('0.matter.title'));
        $this->assertSame('QUEUED', $t['client']->get("/messages?contactId={$c->id}")->json('0.status'));
        // Registro de envio já apagado pela retenção: a situação final se perdeu, e a mensagem não volta a "Na fila".
        OutboundMessage::admin()->where('id', $out->id)->delete();
        $this->assertSame('UNKNOWN', $t['client']->get("/messages?contactId={$c->id}")->json('0.status'));
        $t['client']->get('/messages')->assertStatus(422);
    }

    public function test_bloqueio_descadastro_e_reconferencia_no_envio(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $this->contact($t);
        $to = $c->emails[0]['address'];

        // Enfileirado antes do descadastro: o envio confere de novo e não sai.
        $sent = $t['client']->post('/messages/email', ['contactId' => $c->id, 'to' => $to, 'subject' => 'A', 'body' => 'B'])->assertStatus(201);
        $outId = ContactMessage::admin()->findOrFail($sent->json('id'))->outboundMessageId;

        $token = MessageUnsubscribe::token($sent->json('id'));
        $this->get('/api/v1/email/unsubscribe?t='.rawurlencode($token))->assertStatus(200)->assertSee('Parar de receber');
        $this->post('/api/v1/email/unsubscribe?t='.rawurlencode($token))->assertStatus(200)->assertSee('Você não vai mais receber');
        $this->assertNotNull(Contact::admin()->findOrFail($c->id)->messagesOptOutAt);
        $this->assertNull(MessageUnsubscribe::parse($token.'x'));

        OutboundMessage::admin()->where('id', $outId)->update(['status' => 'QUEUED', 'attempts' => 0]);
        app(MailService::class)->deliver(['outboundId' => $outId]);
        $this->assertSame('CANCELED', OutboundMessage::admin()->findOrFail($outId)->status);

        $t['client']->post('/messages/email', ['contactId' => $c->id, 'to' => $to, 'subject' => 'A', 'body' => 'B'])->assertStatus(422)->assertJsonPath('error.code', 'MESSAGE_OPT_OUT');
        $this->assertSame('OPT_OUT', $t['client']->get("/messages/context?contactId={$c->id}")->json('emails.0.blocked'));

        // Só o administrador reativa (a pedido do cliente).
        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $member['client']->post('/messages/opt-in', ['contactId' => $c->id])->assertStatus(403);
        $t['client']->post('/messages/opt-in', ['contactId' => $c->id])->assertStatus(204);
        $this->assertNull(Contact::admin()->findOrFail($c->id)->messagesOptOutAt);

        // Endereço com devolução permanente não recebe.
        EmailSuppression::admin()->create(['email' => $to, 'reason' => 'HARD_BOUNCE', 'detail' => '5.1.1 caixa inexistente', 'active' => true]);
        $t['client']->post('/messages/email', ['contactId' => $c->id, 'to' => $to, 'subject' => 'A', 'body' => 'B'])->assertStatus(422)->assertJsonPath('error.code', 'MESSAGE_SUPPRESSED');
        $this->assertSame('SUPPRESSED', $t['client']->get("/messages/context?contactId={$c->id}")->json('emails.0.blocked'));
    }

    public function test_whatsapp_registra_no_clique_e_devolve_o_link(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $this->contact($t);
        $res = $t['client']->post('/messages/whatsapp', ['contactId' => $c->id, 'to' => '(11) 98765-4321', 'body' => 'Olá, {{cliente.nome}}!'])->assertStatus(201);
        $this->assertSame('https://wa.me/5511987654321?text='.rawurlencode("Olá, {$c->name}!"), $res->json('url'));
        $this->assertSame('OPENED', $res->json('message.status'));
        $this->assertSame('WHATSAPP', ContactMessage::admin()->findOrFail($res->json('message.id'))->channel);
        // Telefone fora do cadastro ou sem DDD.
        $t['client']->post('/messages/whatsapp', ['contactId' => $c->id, 'to' => '11911112222', 'body' => 'Oi'])->assertStatus(422);
        $t['client']->post('/messages/whatsapp', ['contactId' => $c->id, 'to' => '1234', 'body' => 'Oi'])->assertStatus(422);
    }

    public function test_mescla_leva_mensagens_e_descadastro_para_o_contato_mantido(): void
    {
        $t = $this->createTenantWithOwner();
        $keep = $this->contact($t);
        $dup = $this->contact($t, ['messagesOptOutAt' => now()]);
        $t['client']->post('/messages/whatsapp', ['contactId' => $dup->id, 'to' => '11987654321', 'body' => 'Do duplicado'])->assertStatus(201);
        $t['client']->post('/contacts/merge', ['keepId' => $keep->id, 'mergeIds' => [$dup->id]])->assertStatus(200);
        $this->assertSame(['Do duplicado'], array_column($t['client']->get("/messages?contactId={$keep->id}")->json(), 'body'));
        $this->assertNotNull(Contact::admin()->findOrFail($keep->id)->messagesOptOutAt);
    }

    public function test_descadastro_de_mensagem_enviada_ao_duplicado_vale_para_o_contato_mantido(): void
    {
        $t = $this->createTenantWithOwner();
        $keep = $this->contact($t);
        $dup = $this->contact($t);
        $sent = $t['client']->post('/messages/email', ['contactId' => $dup->id, 'to' => $dup->emails[0]['address'], 'subject' => 'A', 'body' => 'B'])->assertStatus(201);
        $t['client']->post('/contacts/merge', ['keepId' => $keep->id, 'mergeIds' => [$dup->id]])->assertStatus(200);
        $this->post('/api/v1/email/unsubscribe?t='.rawurlencode(MessageUnsubscribe::token($sent->json('id'))))->assertStatus(200);
        $this->assertNotNull(Contact::admin()->findOrFail($keep->id)->messagesOptOutAt);

        // Token antigo, com o id do contato mesclado, segue a mescla pela auditoria.
        $legacy = $this->contact($t);
        $other = $this->contact($t);
        $t['client']->post('/contacts/merge', ['keepId' => $other->id, 'mergeIds' => [$legacy->id]])->assertStatus(200);
        $this->assertSame($other->id, MessageUnsubscribe::parse(self::legacyToken($legacy->id)));
    }

    /** Token no formato antigo (id do contato), como os links já enviados antes da troca. */
    private static function legacyToken(string $contactId): string
    {
        $b64 = static fn (string $raw) => rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
        $key = (string) config('app.key');
        $key = str_starts_with($key, 'base64:') ? (string) base64_decode(substr($key, 7)) : $key;
        $payload = $b64('message|'.$contactId);

        return $payload.'.'.$b64(substr(hash_hmac('sha256', 'unsubscribe-message|'.$payload, $key, true), 0, 18));
    }

    public function test_quem_nao_ve_o_processo_nao_ve_a_mensagem_dele_e_isolamento(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $this->contact($t);
        $secret = $this->matter($t, ['visibility' => 'PRIVATE', 'title' => 'Sigiloso']);
        $t['client']->post('/messages/whatsapp', ['contactId' => $c->id, 'matterId' => $secret->id, 'to' => '11987654321', 'body' => 'Sigiloso'])->assertStatus(201);
        $t['client']->post('/messages/whatsapp', ['contactId' => $c->id, 'to' => '11987654321', 'body' => 'Geral'])->assertStatus(201);

        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $this->assertSame(['Geral'], array_column($member['client']->get("/messages?contactId={$c->id}")->json(), 'body'));
        $member['client']->get("/messages?matterId={$secret->id}")->assertStatus(404);
        $member['client']->post('/messages/whatsapp', ['contactId' => $c->id, 'matterId' => $secret->id, 'to' => '11987654321', 'body' => 'x'])->assertStatus(404);
        $this->assertCount(2, $t['client']->get("/messages?contactId={$c->id}")->json());

        // Outro escritório não acha o contato, e o RLS esconde as linhas no papel de runtime.
        $b = $this->createTenantWithOwner();
        $b['client']->get("/messages?contactId={$c->id}")->assertStatus(404);
        $b['client']->post('/messages/whatsapp', ['contactId' => $c->id, 'to' => '11987654321', 'body' => 'x'])->assertStatus(404);
        MessageTemplate::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Modelo A', 'body' => 'x']);
        $this->assertSame([], $b['client']->get('/message-templates')->json());
        $seen = Ctx::runAsTenant($b['tenant']->id, static fn () => Db::tx(static fn () => [
            Database::connection('pgsql')->table('ContactMessage')->where('contactId', $c->id)->count(),
            Database::connection('pgsql')->table('MessageTemplate')->where('tenantId', $t['tenant']->id)->count(),
        ]));
        $this->assertSame([0, 0], $seen);
    }

    public function test_com_a_mail_api_ligada_a_mensagem_com_resposta_ao_escritorio_sai_pelo_smtp(): void
    {
        $api = app(MailApiSettings::class);
        $api->update(['tokenEnc' => $api->enc('token-de-teste'), 'mailboxId' => 'caixa-1', 'address' => 'nao-responda@orvya.net', 'enabled' => true]);
        Http::fake(['*' => Http::response(['ok' => true])]);
        try {
            $t = $this->createTenantWithOwner();
            Database::connection('admin')->table('Tenant')->where('id', $t['tenant']->id)->update(['email' => 'contato@escritorio.test']);
            $c = $this->contact($t);
            $send = fn () => OutboundMessage::admin()->findOrFail(ContactMessage::admin()->findOrFail(
                $t['client']->post('/messages/email', ['contactId' => $c->id, 'to' => $c->emails[0]['address'], 'subject' => 'A', 'body' => 'B'])->assertStatus(201)->json('id'),
            )->outboundMessageId);

            // Com SMTP (aqui, um endereço que recusa a conexão): não passa pela API, que não leva o "responder para".
            config(['orvya.smtp.host' => '127.0.0.1', 'orvya.smtp.port' => 1, 'orvya.smtp.from' => 'Orvya <nao-responda@orvya.net>']);
            $out = $send();
            OutboundMessage::admin()->where('id', $out->id)->update(['status' => 'QUEUED', 'attempts' => 0]);
            try {
                app(MailService::class)->deliver(['outboundId' => $out->id]);
            } catch (\Throwable) {
                // O SMTP de teste recusa: importa só que a API não foi usada.
            }
            Http::assertNotSent(static fn ($request) => str_contains($request->url(), '/send'));

            // Sem SMTP, vai pela API mesmo.
            config(['orvya.smtp.host' => null]);
            app(SettingsService::class)->remove('mail.smtp');
            $out = $send();
            OutboundMessage::admin()->where('id', $out->id)->update(['status' => 'QUEUED', 'attempts' => 0]);
            app(MailService::class)->deliver(['outboundId' => $out->id]);
            Http::assertSent(static fn ($request) => str_contains($request->url(), '/send'));
        } finally {
            $api->clear();
        }
    }

    public function test_mensagem_de_processo_restrito_segue_restrita_depois_do_expurgo(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $contact = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Cliente', 'createdById' => $u]);
        $ids = [];
        foreach (['PRIVATE', 'PUBLIC'] as $visibility) {
            $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => "Processo $visibility", 'responsibleId' => $u, 'createdById' => $u, 'visibility' => $visibility, 'deletedAt' => Carbon::now()->subDays(40)]);
            $ids[$visibility] = ContactMessage::admin()->create(['tenantId' => $tenantId, 'contactId' => $contact->id, 'matterId' => $matter->id, 'channel' => 'WHATSAPP', 'toAddress' => '11987654321', 'body' => "Mensagem $visibility", 'sentById' => $u])->id;
        }
        $seen = fn (array $who) => collect($who['client']->get("/messages?contactId={$contact->id}")->assertOk()->json())->pluck('matter', 'id')->all();
        // O processo na lixeira não vira atalho para uma página que não abre.
        $this->assertSame([null, null], array_values($seen($t)));

        app(TrashService::class)->purge(Carbon::now(), $tenantId);

        $this->assertSame([$ids['PUBLIC']], array_keys($seen($colleague)));
        $this->assertCount(2, $seen($t));
    }

    public function test_historico_pagina_e_a_janela_informa_quantos_processos_ha(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $contact = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Cliente', 'createdById' => $u]);
        $messages = $matters = $parties = [];
        for ($i = 1; $i <= 210; $i++) {
            $messages[] = ['tenantId' => $tenantId, 'contactId' => $contact->id, 'channel' => 'WHATSAPP', 'toAddress' => '11987654321', 'body' => "M $i", 'sentById' => $u];
        }
        for ($i = 1; $i <= 52; $i++) {
            $id = Cuid::generate();
            $matters[] = ['id' => $id, 'tenantId' => $tenantId, 'type' => 'CASE', 'title' => "P $i", 'recordNumber' => $i, 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PUBLIC'];
            $parties[] = ['tenantId' => $tenantId, 'matterId' => $id, 'contactId' => $contact->id];
        }
        ContactMessage::insertRows($messages, 'admin');
        Matter::insertRows($matters, 'admin');
        MatterParty::insertRows($parties, 'admin');

        $page = $t['client']->get("/messages?contactId={$contact->id}&limit=100")->assertOk()->json();
        $this->assertSame([210, 100, true], [$page['total'], count($page['items']), $page['nextCursor'] !== null]);
        $this->assertCount(200, $t['client']->get("/messages?contactId={$contact->id}")->assertOk()->json());
        $context = $t['client']->get("/messages/context?contactId={$contact->id}")->assertOk()->json();
        $this->assertSame([52, 50], [$context['mattersTotal'], count($context['matters'])]);
    }
}
