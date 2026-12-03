<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Jobs\JobsService;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\PendingSignup;
use App\Models\PushDevice;
use App\Models\SupportContact;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\User;
use App\Models\WhatsAppTemplate;
use App\Modules\Alerts\ApnsClient;
use App\Modules\Support\Outreach\OutreachConsent;
use App\Modules\Support\Outreach\OutreachService;
use App\Modules\Support\SupportConversationsService;
use App\Modules\Support\SupportIntents;
use App\Modules\Support\SupportPush;
use App\Modules\Support\SupportRecorder;
use App\Modules\Support\SupportSettings;
use App\Modules\WhatsApp\TemplateBuilder;
use App\Modules\WhatsApp\TemplateSchema;
use App\Modules\WhatsApp\WhatsAppSettings;
use App\Modules\WhatsApp\WhatsAppTemplatesService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Super Admin › Atendimento (suporte do Orvya pelo WhatsApp): mensagens recebidas de cada tipo, arquivo baixado pela
 * fila e guardado cifrado, BSUID, nome do contato pelo cadastro, resposta da equipe só na janela de 24 h, arquivos e
 * modelos, botões e a nota do encerramento, respostas automáticas com limites, a fila "Aguardando a equipe",
 * aviso agrupado à equipe, "Falar com a equipe", lida e digitando, respostas rápidas, agenda, retenção e permissões.
 * Meta simulada; a configuração global e os dados do atendimento ficam numa transação desfeita no fim de cada teste.
 */
class SupportChatTest extends TestCase
{
    /** Celular da Maria como a Meta manda (antigo, sem o 9): E.164 5545991827364. */
    private const FROM = '554591827364';

    private const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    private WhatsAppMetaFake $meta;

    protected function setUp(): void
    {
        parent::setUp();
        Database::connection('admin')->beginTransaction();
        foreach (WhatsAppSettings::FIELDS as [$key]) {
            config(["orvya.whatsapp.$key" => null]);
        }
        $this->meta = (new WhatsAppMetaFake)->install();
        WhatsAppMetaFake::configure();
        // A base de testes guarda os Super Admins de outros testes: só os deste recebem o aviso (desfeito no fim).
        User::admin()->where('platformRole', '!=', 'NONE')->update(['isActive' => false]);
    }

    protected function tearDown(): void
    {
        Database::connection('admin')->rollBack();
        parent::tearDown();
    }

    private function webhook(array $value): TestResponse
    {
        $raw = json_encode(['object' => 'whatsapp_business_account', 'entry' => [['id' => WhatsAppMetaFake::WABA, 'changes' => [['field' => 'messages', 'value' => $value]]]]], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return $this->call('POST', '/api/v1/webhooks/whatsapp', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_X_HUB_SIGNATURE_256' => 'sha256='.hash_hmac('sha256', $raw, WhatsAppMetaFake::APP_SECRET)], $raw);
    }

    /** Mensagem recebida (a Meta manda o celular brasileiro antigo sem o 9). */
    private function inbound(string $id, array $message, string $name = 'Maria S.', ?string $from = self::FROM, array $contact = []): ?SupportMessage
    {
        $this->webhook([
            'metadata' => ['phone_number_id' => WhatsAppMetaFake::PHONE_ID],
            'contacts' => [array_replace_recursive(array_filter(['wa_id' => $from, 'profile' => ['name' => $name]]), $contact)],
            'messages' => [$message + array_filter(['id' => $id, 'from' => $from, 'timestamp' => '1800000000'])],
        ])->assertOk();

        return SupportMessage::admin()->where('wamid', $id)->first();
    }

    /** Resposta pela fila, como o worker roda (sem a sessão de quem fez a última requisição). */
    private function answer(SupportMessage $m): mixed
    {
        return Ctx::run(new RequestCtx('job'), static fn () => app(JobsService::class)->runNow('support.answer', ['messageId' => $m->id]));
    }

    private function text(string $text, ?string $id = null, string $from = self::FROM): SupportMessage
    {
        $m = $this->inbound($id ?? 'wamid.IN-'.self::uid(), ['type' => 'text', 'text' => ['body' => $text]], 'Maria S.', $from);
        $this->answer($m);

        return $m->refresh();
    }

    /** Sessão nova depois de viajar no tempo (a sessão de teste dura 12 h). */
    private function again(array $sa): array
    {
        return ['client' => $this->clientFor($sa['user']->id, null)] + $sa;
    }

    private function conversation(string $key = 'wa:'.self::FROM): SupportConversation
    {
        return SupportConversation::admin()->where('channel', 'WHATSAPP')->where('channelKey', $key)->firstOrFail();
    }

    /** @return list<string> e-mails de aviso à equipe enviados para $to */
    private function notices(string $to): array
    {
        return OutboundMessage::admin()->where('template', 'support.message')->where('to', $to)->pluck('subject')->all();
    }

    // ---------------------------------------------------------------- recebidas

    public function test_recebe_cada_tipo_com_o_id_dos_botoes_e_da_lista_o_perfil_e_o_contexto(): void
    {
        $text = $this->inbound('wamid.T1', ['type' => 'text', 'text' => ['body' => str_repeat('a', 1200)], 'context' => ['id' => 'wamid.ANTES']]);
        $this->assertSame([1000, 'text', 'text', 'wamid.ANTES'], [mb_strlen((string) $text->body), $text->type, $text->intent, $text->contextWamid]);
        $c = $this->conversation();
        $contact = SupportContact::admin()->findOrFail($c->contactId);
        $this->assertSame(['5545991827364', self::FROM, 'Maria S.', 'WHATSAPP'], [$contact->phone, $contact->waId, $contact->profileName, $contact->nameSource]);
        $this->assertSame([1, 'IN', WhatsAppMetaFake::PHONE_ID], [$c->unread, $c->lastDirection, $c->phoneNumberId]);
        $this->assertNotNull($c->lastInboundAt);

        $image = $this->inbound('wamid.T2', ['type' => 'image', 'image' => ['caption' => 'Print do erro', 'mime_type' => 'image/jpeg', 'id' => 'media-1']]);
        $this->assertEquals(['Print do erro', ['type' => 'image', 'id' => 'media-1', 'mime' => 'image/jpeg']], [$image->body, $image->media]);
        $doc = $this->inbound('wamid.T3', ['type' => 'document', 'document' => ['filename' => 'contrato.pdf', 'mime_type' => 'application/pdf', 'id' => 'media-2']]);
        $this->assertSame(['contrato.pdf', 'contrato.pdf'], [$doc->body, $doc->media['name']]);
        $voice = $this->inbound('wamid.T4', ['type' => 'audio', 'audio' => ['id' => 'media-3', 'mime_type' => 'audio/ogg; codecs=opus', 'voice' => true]]);
        $this->assertTrue($voice->media['voice']);
        $this->assertNull($voice->body);
        $where = $this->inbound('wamid.T5', ['type' => 'location', 'location' => ['latitude' => -24.95, 'longitude' => -53.45, 'name' => 'Escritório', 'address' => 'Cascavel']]);
        $this->assertSame(['Escritório Cascavel', 'location'], [$where->body, $where->media['type']]);
        $card = $this->inbound('wamid.T6', ['type' => 'contacts', 'contacts' => [['name' => ['formatted_name' => 'João Lima']]]]);
        $this->assertSame('João Lima', $card->body);
        $template = $this->inbound('wamid.T7', ['type' => 'button', 'button' => ['text' => 'Continuar o atendimento', 'payload' => 'CONTINUAR']]);
        $this->assertEquals(['type' => 'button', 'id' => 'CONTINUAR', 'title' => 'Continuar o atendimento'], $template->interactive);
        $button = $this->inbound('wamid.T8', ['type' => 'interactive', 'interactive' => ['type' => 'button_reply', 'button_reply' => ['id' => 'x-1', 'title' => 'Sim']]]);
        $this->assertEquals(['type' => 'button_reply', 'id' => 'x-1', 'title' => 'Sim'], $button->interactive);
        $list = $this->inbound('wamid.T9', ['type' => 'interactive', 'interactive' => ['type' => 'list_reply', 'list_reply' => ['id' => 'linha-2', 'title' => 'Plano', 'description' => '...']]]);
        $this->assertSame(['linha-2', 'Plano'], [$list->interactive['id'], $list->body]);
        $reaction = $this->inbound('wamid.T10', ['type' => 'reaction', 'reaction' => ['emoji' => '👍', 'message_id' => 'wamid.OUT1']]);
        $this->assertSame(['👍', null], [$reaction->body, $reaction->intent], 'reação entra em silêncio, sem resposta');

        $sa = $this->createSuperAdmin();
        $items = $sa['client']->get("/superadmin/support/conversations/{$c->id}")->assertOk()->json('items');
        $this->assertSame(['in'], array_values(array_unique(array_column($items, 'kind'))));
        $this->assertSame(['Imagem', 'Documento', 'Áudio', 'Localização', 'Contato', 'Reação'], array_values(array_filter(array_column($items, 'typeLabel'))));
        $this->assertStringStartsWith('https://www.google.com/maps/search/?api=1&query=-24.95,-53.45', collect($items)->firstWhere('type', 'location')['media']['url']);
    }

    public function test_arquivo_recebido_e_baixado_pela_fila_e_guardado_cifrado(): void
    {
        $this->meta->media['media-in-1'] = 'bytes-da-foto';
        $m = $this->inbound('wamid.IMG-'.self::uid(), ['type' => 'image', 'image' => ['caption' => 'Tela', 'mime_type' => 'image/jpeg', 'id' => 'media-in-1']]);
        $this->assertTrue(Ctx::run(new RequestCtx('job'), static fn () => app(JobsService::class)->runNow('whatsapp.media.fetch', ['messageId' => $m->id])));
        $m->refresh();
        $this->assertSame([13, 'image/jpeg'], [$m->media['size'], $m->media['mime']]);
        $key = $m->media['storageKey'];
        $this->assertSame("platform/support/{$m->conversationId}/in-{$m->id}", $key);
        $stored = app(StorageService::class)->getBuffer($key);
        $this->assertNotSame('bytes-da-foto', $stored, 'a cópia fica cifrada');
        $this->assertSame('bytes-da-foto', Crypto::decryptBuffer($stored));
        $this->assertNull(collect($this->meta->requests)->first(static fn ($r) => str_contains($r['url'], 'lookaside') && isset($r['query']['appsecret_proof'])), 'o download vai sem o appsecret_proof (URL assinada)');

        $sa = $this->createSuperAdmin();
        $item = collect($sa['client']->get("/superadmin/support/conversations/{$m->conversationId}")->json('items'))->firstWhere('id', $m->id);
        $file = $sa['client']->get($item['media']['url'])->assertOk()->assertHeader('Content-Type', 'image/jpeg')->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->assertSame('bytes-da-foto', $file->getContent());
        $this->assertStringStartsWith('inline', (string) $file->headers->get('Content-Disposition'));
        $this->assertStringContainsString('sandbox', (string) $file->headers->get('Content-Security-Policy'));
        $sa['client']->get($item['media']['url'].'?download=1')->assertOk()->assertHeader('Content-Type', 'application/octet-stream');
        $sa['client']->get("/superadmin/support/conversations/{$m->conversationId}/files/naoexiste")->assertNotFound();

        // A Meta não tem mais o arquivo: o erro fica gravado e a tela mostra o motivo.
        $gone = $this->inbound('wamid.IMG2-'.self::uid(), ['type' => 'image', 'image' => ['mime_type' => 'image/jpeg', 'id' => 'media-sumiu']]);
        $sa['client']->get("/superadmin/support/conversations/{$gone->conversationId}/files/{$gone->id}")->assertNotFound();
        $this->assertNotNull($gone->refresh()->media['error']);
    }

    public function test_mensagem_so_com_bsuid_cria_a_conversa_e_e_ligada_ao_contato_quando_vem_o_numero(): void
    {
        $bsuid = 'BR.'.random_int(100000000, 999999999).'12345';
        $first = $this->inbound('wamid.B1-'.self::uid(), ['type' => 'text', 'text' => ['body' => 'Oi, sou eu'], 'from_user_id' => $bsuid], 'Maria', null, ['user_id' => $bsuid, 'profile' => ['name' => 'Maria', 'username' => 'mariasouza']]);
        $byBsuid = $this->conversation('bsuid:'.$bsuid);
        $contact = SupportContact::admin()->findOrFail($byBsuid->contactId);
        $this->assertSame([$bsuid, 'mariasouza', null], [$contact->bsuid, $contact->username, $contact->phone]);
        $this->assertSame($bsuid, $first->bsuid);

        // Sem número, a resposta vai pelo BSUID (campo recipient).
        $sa = $this->createSuperAdmin();
        $sa['client']->post("/superadmin/support/conversations/{$byBsuid->id}/messages", ['text' => 'Olá!'])->assertOk();
        $sent = collect($this->meta->messages())->last();
        $this->assertSame([$bsuid, null], [$sent['recipient'] ?? null, $sent['to'] ?? null]);

        // Chega com o número e o mesmo BSUID: a conversa do número fica no mesmo contato.
        $this->inbound('wamid.B2-'.self::uid(), ['type' => 'text', 'text' => ['body' => 'Agora com o número'], 'from_user_id' => $bsuid], 'Maria', self::FROM, ['user_id' => $bsuid]);
        $byPhone = $this->conversation();
        $this->assertSame($byBsuid->contactId, $byPhone->contactId);
        $this->assertSame('5545991827364', $contact->refresh()->phone);
        $this->assertSame(1, SupportContact::admin()->where('bsuid', $bsuid)->count());

        // O contato do número e o do BSUID eram diferentes: a mensagem com os dois junta no contato do número.
        $other = 'BR.'.random_int(100000000, 999999999).'54321';
        $this->inbound('wamid.B3-'.self::uid(), ['type' => 'text', 'text' => ['body' => 'Oi'], 'from_user_id' => $other], 'João', null, ['user_id' => $other]);
        $phoneOnly = app(SupportConversationsService::class)->start('(45) 98372-6154', 'João Lima');
        $this->inbound('wamid.B4-'.self::uid(), ['type' => 'text', 'text' => ['body' => 'Sou o João'], 'from_user_id' => $other], 'João', '554583726154', ['user_id' => $other]);
        $merged = SupportContact::admin()->where('bsuid', $other)->firstOrFail();
        $this->assertSame([$phoneOnly->contactId, 'João Lima', 'MANUAL'], [$merged->id, $merged->name, $merged->nameSource]);
        $this->assertSame($merged->id, $this->conversation('bsuid:'.$other)->contactId);
    }

    public function test_nome_pelo_usuario_com_o_mesmo_celular_sem_confirmar_identidade_e_cliente_do_portal(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner(['name' => 'Silva Advogados '.self::uid()]);
        $owner->update(['phone' => '45991827364', 'phoneVerifiedAt' => Carbon::now()]);
        $this->text('Oi, aqui é a Ana');
        $c = $this->conversation();
        $contact = SupportContact::admin()->findOrFail($c->contactId);
        $this->assertSame([$owner->id, 'PHONE_MATCH', $owner->name, 'USER'], [$contact->userId, $contact->userLink, $contact->name, $contact->nameSource]);
        $sa = $this->createSuperAdmin();
        $detail = $sa['client']->get("/superadmin/support/conversations/{$c->id}")->assertOk()->json('conversation');
        $this->assertSame([$owner->name, 'PHONE_MATCH', [$tenant->name]], [$detail['title'], $detail['user']['link'], $detail['tenants']]);
        $this->assertSame('Maria S.', $detail['contact']['profileName'], 'o perfil do WhatsApp aparece quando é outro nome');
        $found = $sa['client']->get('/superadmin/support/conversations?q='.urlencode(substr($tenant->name, 0, 18)))->assertOk()->json('conversations');
        $this->assertSame([$c->id], array_column($found, 'id'), 'busca pelo escritório');

        // Super Admin com o mesmo celular não entra; celular não confirmado entra (o SMS saiu em 11/2026).
        User::admin()->create(['email' => 'sa-'.self::uid().'@teste.local', 'name' => 'Equipe', 'passwordHash' => 'x', 'platformRole' => 'SUPER_ADMIN', 'phone' => '45983726154', 'phoneVerifiedAt' => Carbon::now()]);
        $unverified = User::admin()->create(['email' => 'nv-'.self::uid().'@teste.local', 'name' => 'Não confirmou', 'passwordHash' => 'x', 'phone' => '45972615349']);
        $this->text('Oi', null, '554583726154');
        $this->text('Oi', null, '554572615349');
        $this->assertNull(SupportContact::admin()->findOrFail($this->conversation('wa:554583726154')->contactId)->userId);
        $matched = SupportContact::admin()->findOrFail($this->conversation('wa:554572615349')->contactId);
        $this->assertSame([$unverified->id, 'PHONE_MATCH'], [$matched->userId, $matched->userLink]);

        // Quem é só cliente do portal aparece como cliente do portal do escritório.
        $client = User::admin()->create(['email' => 'portal-'.self::uid().'@teste.local', 'name' => 'Cliente Portal', 'passwordHash' => 'x', 'phone' => '45961524738', 'phoneVerifiedAt' => Carbon::now()]);
        Membership::admin()->create(['tenantId' => $tenant->id, 'userId' => $client->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'isCustomerPortal' => true, 'acceptedAt' => Carbon::now()]);
        $this->text('Não consigo ver meu processo', null, '554561524738');
        $row = collect($sa['client']->get('/superadmin/support/conversations')->json('conversations'))->firstWhere('id', $this->conversation('wa:554561524738')->id);
        $this->assertSame([[], [$tenant->name]], [$row['tenants'], $row['portal']]);

        // Cadastro em andamento com o celular.
        PendingSignup::admin()->create(['tokenHash' => Crypto::sha256(self::uid()), 'email' => 'carlos-'.self::uid().'@teste.local', 'payloadEnc' => Crypto::encrypt((string) json_encode(['user' => ['name' => 'Carlos Lima', 'email' => 'carlos@teste.local', 'phone' => '21998712345']])), 'codeHash' => 'x', 'expiresAt' => Carbon::now()->addMinutes(15)]);
        $this->text('Oi', null, '552198712345');
        $carlos = SupportContact::admin()->findOrFail($this->conversation('wa:552198712345')->contactId);
        $this->assertSame(['Carlos Lima', 'SIGNUP'], [$carlos->name, $carlos->nameSource]);
    }

    // ---------------------------------------------------------------- equipe

    public function test_equipe_lista_abre_responde_assume_devolve_e_janela_fechada_pede_modelo(): void
    {
        $sa = $this->createSuperAdmin();
        $this->text('Oi, preciso de ajuda');
        $c = $this->conversation();
        $list = $sa['client']->get('/superadmin/support/conversations?q=91827')->assertOk();
        $this->assertSame([$c->id, 'Maria S.', 'HUMAN', true], [$list->json('conversations.0.id'), $list->json('conversations.0.title'), $list->json('conversations.0.mode'), $list->json('conversations.0.windowOpen')]);
        $this->assertSame(1, $list->json('counts.attention'), 'a mensagem comum passa a conversa para a equipe');
        $this->assertSame(['ready' => true, 'reason' => null], $list->json('channel'));
        $thread = $sa['client']->get("/superadmin/support/conversations/{$c->id}")->assertOk();
        $this->assertSame(['in'], array_column(array_filter($thread->json('items'), static fn ($i) => $i['kind'] !== 'event'), 'kind'), 'nada automático sai');
        $this->assertContains('A conversa passou para a equipe: Nova mensagem', array_column(array_filter($thread->json('items'), static fn ($i) => $i['kind'] === 'event'), 'text'));
        $this->assertSame(['HUMAN', null, 'Nova mensagem'], [$thread->json('conversation.mode'), $thread->json('conversation.assignee'), $thread->json('conversation.handoffReason')], 'vai para "Aguardando a equipe", com o motivo');
        $this->assertSame(0, $c->refresh()->unread, 'abrir marca como lida');
        $counts = $sa['client']->get('/superadmin/support/conversations/counts')->assertOk()->json();
        $this->assertSame([1, 1], [$counts['waiting'], $counts['attention']], 'aberta e sem resposta, a conversa continua na fila');
        $this->assertSame(['messaging_product' => 'whatsapp', 'status' => 'read', 'message_id' => SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->value('wamid')], collect($this->meta->messages())->firstWhere('status', 'read'), '✓✓ azuis para a pessoa');

        // Responder assume a conversa (as respostas automáticas param).
        $sent = $sa['client']->post("/superadmin/support/conversations/{$c->id}/messages", ['text' => '  Olá, Maria! Aqui é a **Ana**.  '])->assertOk();
        $this->assertSame(['HUMAN', $sa['user']->id], [$sent->json('conversation.mode'), $sent->json('conversation.assignee.id')]);
        $this->assertSame(['out'], array_values(array_unique(array_column(array_filter($sent->json('items'), static fn ($i) => $i['kind'] !== 'event'), 'kind'))), 'a resposta traz só o que é novo');
        $reply = SupportMessage::admin()->where('conversationId', $c->id)->where('action', 'chat_reply')->firstOrFail();
        $this->assertSame([$sa['user']->id, 'TEAM', 'Olá, Maria! Aqui é a *Ana*.', 'accepted'], [$reply->senderId, $reply->author, $reply->body, $reply->status]);
        $this->assertContains('Olá, Maria! Aqui é a *Ana*.', $this->meta->texts());
        $this->assertTrue(AuditLog::admin()->where('action', 'support.takeover')->where('entityId', $c->id)->where('actorId', $sa['user']->id)->exists());

        $before = count($this->meta->messages());
        $this->text('Obrigada!');
        $this->assertCount($before, $this->meta->messages(), 'com a equipe atendendo, nada automático sai');

        $sa['client']->post("/superadmin/support/conversations/{$c->id}/release")->assertOk()->assertJsonPath('conversation.mode', 'AI')->assertJsonPath('conversation.assignee', null);
        $sa['client']->post("/superadmin/support/conversations/{$c->id}/take")->assertOk()->assertJsonPath('conversation.mode', 'HUMAN');
        $events = array_column(array_filter($sa['client']->get("/superadmin/support/conversations/{$c->id}")->json('items'), static fn ($i) => $i['kind'] === 'event'), 'text');
        $this->assertContains($sa['user']->name.' devolveu a conversa', $events);
        $this->assertContains($sa['user']->name.' assumiu a conversa', $events);

        // Atualização por consulta: `after` traz só o que é novo.
        $last = (string) SupportMessage::admin()->where('conversationId', $c->id)->max('seq');
        $this->assertSame([], array_filter($sa['client']->get("/superadmin/support/conversations/{$c->id}?after={$last}")->json('items'), static fn ($i) => $i['kind'] !== 'event'));
        $older = $sa['client']->get("/superadmin/support/conversations/{$c->id}?before={$last}")->json('items');
        $this->assertNotContains($last, array_column($older, 'seq'));

        // Com `since`, a atualização traz também as mensagens já mostradas que mudaram (✓✓ de entrega).
        $since = $sa['client']->get("/superadmin/support/conversations/{$c->id}?after={$last}")->json('since');
        $this->assertNotNull($reply->refresh()->wamid);
        $this->webhook(['metadata' => ['phone_number_id' => WhatsAppMetaFake::PHONE_ID], 'statuses' => [['id' => $reply->wamid, 'status' => 'delivered', 'timestamp' => (string) time(), 'recipient_id' => self::FROM]]])->assertOk();
        $updates = $sa['client']->get("/superadmin/support/conversations/{$c->id}?after={$last}&since=".urlencode((string) $since))->assertOk()->json('updates');
        $this->assertSame(['m-'.$reply->id, 'delivered'], [collect($updates)->firstWhere('id', $reply->id)['key'] ?? null, collect($updates)->firstWhere('id', $reply->id)['status'] ?? null]);
        $this->assertNull($sa['client']->get("/superadmin/support/conversations/{$c->id}?after={$last}")->json('updates'), 'sem `since`, só o que é novo');

        // Janela de 24 h fechada: só modelo aprovado.
        $this->travel(25)->hours();
        $sa = $this->again($sa);
        $closed = $sa['client']->post("/superadmin/support/conversations/{$c->id}/messages", ['text' => 'Ainda aí?'])->assertStatus(422);
        $this->assertSame('SUPPORT_REPLY_BLOCKED', $closed->json('error.code'));
        $this->assertStringContainsString('janela de 24 h', (string) $closed->json('error.message'));
        $this->assertFalse($sa['client']->get("/superadmin/support/conversations/{$c->id}")->json('conversation.windowOpen'));

        ['client' => $member] = $this->createTenantWithOwner();
        $member->get('/superadmin/support/conversations')->assertNotFound();
    }

    public function test_equipe_envia_arquivos_conferidos_pelo_conteudo_e_pelo_tamanho(): void
    {
        $sa = $this->createSuperAdmin();
        $this->text('Segue a foto do erro');
        $c = $this->conversation();
        $png = (string) base64_decode(self::PNG);
        $sa['client']->upload("/superadmin/support/conversations/{$c->id}/files", 'file', $png, 'print.png', ['caption' => 'Veja este passo'])->assertOk()->assertJsonPath('conversation.mode', 'HUMAN');
        $sent = SupportMessage::admin()->where('conversationId', $c->id)->where('action', 'chat_reply')->firstOrFail();
        $this->assertSame(['image', 'image/png', 'print.png', 'media-up-1', 'Veja este passo', 'accepted'], [$sent->media['type'], $sent->media['mime'], $sent->media['name'], $sent->media['id'], $sent->body, $sent->status]);
        $this->assertSame($png, Crypto::decryptBuffer(app(StorageService::class)->getBuffer($sent->media['storageKey'])));
        $this->assertTrue($this->meta->calls('POST', '/'.WhatsAppMetaFake::PHONE_ID.'/media')[0]['multipart']);
        $this->assertSame(['id' => 'media-up-1', 'caption' => 'Veja este passo'], collect($this->meta->messages())->firstWhere('type', 'image')['image']);
        $this->assertSame('[Imagem] Veja este passo', $c->refresh()->lastPreview);

        // Office pelo conteúdo (zip) vale pela extensão; o resto não sai.
        $zip = "PK\x03\x04".str_repeat("\x00", 64);
        $sa['client']->upload("/superadmin/support/conversations/{$c->id}/files", 'file', $zip, 'contrato.docx')->assertOk();
        $this->assertSame(['id' => 'media-up-2', 'filename' => 'contrato.docx'], collect($this->meta->messages())->firstWhere('type', 'document')['document']);
        $sa['client']->upload("/superadmin/support/conversations/{$c->id}/files", 'file', $zip, 'fotos.zip')->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'file');
        $big = $png.str_repeat("\x00", 6 * 1024 * 1024);
        $tooBig = $sa['client']->upload("/superadmin/support/conversations/{$c->id}/files", 'file', $big, 'grande.png')->assertStatus(422);
        $this->assertStringContainsString('5 MB', (string) $tooBig->json('error.details.fieldErrors.0.message'));

        $this->travel(25)->hours();
        $sa = $this->again($sa);
        $sa['client']->upload("/superadmin/support/conversations/{$c->id}/files", 'file', $png, 'print.png')->assertStatus(422)->assertJsonPath('error.code', 'SUPPORT_REPLY_BLOCKED');
    }

    public function test_conversa_comecada_por_modelo_aprovado_com_os_parametros(): void
    {
        app(WhatsAppTemplatesService::class)->upsert($this->meta->approvedTemplate('orvya_retomar_'.self::uid(), 'Olá, {{1}}! Aqui é {{2}}, do suporte do *Orvya*. Responda para continuar o atendimento.'));
        app(WhatsAppTemplatesService::class)->upsert(['id' => '7001', 'name' => 'orvya_codigo', 'language' => 'pt_BR', 'status' => 'APPROVED', 'category' => 'AUTHENTICATION', 'components' => [['type' => 'BODY', 'text' => '*{{1}}* é seu código.']]]);
        app(WhatsAppTemplatesService::class)->upsert(['id' => '7002', 'name' => 'orvya_oferta', 'language' => 'pt_BR', 'status' => 'APPROVED', 'category' => 'MARKETING', 'components' => [['type' => 'BODY', 'text' => 'Oi, {{1}}! Plano novo.']]]);
        app(WhatsAppTemplatesService::class)->upsert(['id' => '7003', 'name' => 'orvya_com_imagem', 'language' => 'pt_BR', 'status' => 'APPROVED', 'category' => 'UTILITY', 'components' => [['type' => 'HEADER', 'format' => 'IMAGE'], ['type' => 'BODY', 'text' => 'Olá, tudo bem?']]]);
        $sa = $this->createSuperAdmin();
        $sa['user']->update(['name' => 'Ana Suporte']);
        $sa['client']->post('/superadmin/support/conversations', ['phone' => '123'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'phone');
        $id = $sa['client']->post('/superadmin/support/conversations', ['phone' => '(45) 91234-0000', 'name' => 'João Lima'])->assertOk()->assertJsonPath('conversation.title', 'João Lima')->assertJsonPath('conversation.windowOpen', false)->json('conversation.id');
        $this->assertNotContains($id, array_column($sa['client']->get('/superadmin/support/conversations')->json('conversations'), 'id'), 'sem mensagens é só o contato');
        $this->assertSame('A pessoa ainda não escreveu: comece a conversa com um modelo aprovado.', $sa['client']->get("/superadmin/support/conversations/{$id}")->json('conversation.replyBlocked'));

        $templates = collect($sa['client']->get("/superadmin/support/conversations/{$id}/templates")->assertOk()->json('templates'))->keyBy(static fn ($t) => str_starts_with($t['name'], 'orvya_retomar_') ? 'retomar' : $t['name']);
        $this->assertFalse($templates->has('orvya_codigo'), 'autenticação só leva códigos');
        $this->assertSame('Marketing', $templates['orvya_oferta']['categoryLabel'], 'Marketing também sai pela equipe');
        $this->assertNotNull($templates['orvya_com_imagem']['blocked']);
        $retomar = $templates['retomar'];
        $this->assertSame(['João', ''], array_column($retomar['fields'], 'value'), 'o nome do contato já vem preenchido');
        $sa['client']->post("/superadmin/support/conversations/{$id}/templates", ['templateId' => $retomar['id'], 'values' => [['key' => 'body.1', 'value' => 'João']]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'values');
        $sa['client']->post("/superadmin/support/conversations/{$id}/templates", ['templateId' => $retomar['id'], 'values' => [['key' => 'body.1', 'value' => 'João'], ['key' => 'body.2', 'value' => 'Ana']]])
            ->assertOk()->assertJsonPath('conversation.mode', 'HUMAN')->assertJsonPath('conversation.assignee.id', $sa['user']->id);
        $sent = SupportMessage::admin()->where('conversationId', $id)->where('action', 'chat_template')->firstOrFail();
        $this->assertSame('Olá, João! Aqui é Ana, do suporte do *Orvya*. Responda para continuar o atendimento.', $sent->body);
        $call = collect($this->meta->messages())->firstWhere('type', 'template');
        $this->assertSame(['+554512340000', 'pt_BR'], [$call['to'], $call['template']['language']['code']], 'celular brasileiro vai sem o 9, com "+"');
        $this->assertSame([['type' => 'text', 'text' => 'João'], ['type' => 'text', 'text' => 'Ana']], $call['template']['components'][0]['parameters']);
        $this->assertSame('orvya:'.$sent->id, $call['biz_opaque_callback_data']);
        $this->assertContains($id, array_column($sa['client']->get('/superadmin/support/conversations')->json('conversations'), 'id'), 'com a primeira mensagem, a conversa entra na lista');
    }

    public function test_modelo_de_marketing_pela_equipe_sai_para_qualquer_um_sem_aviso(): void
    {
        $retomar = 'orvya_retomar_'.self::uid();
        app(WhatsAppTemplatesService::class)->upsert($this->meta->approvedTemplate($retomar, 'Olá, {{1}}! Responda para continuar o atendimento.'));
        app(WhatsAppTemplatesService::class)->upsert(['id' => '7004', 'name' => 'orvya_oferta', 'language' => 'pt_BR', 'status' => 'APPROVED', 'category' => 'MARKETING', 'components' => [
            ['type' => 'BODY', 'text' => 'Oi, {{1}}! Black November: 50% de desconto no plano anual do *Orvya*.'],
            ['type' => 'BUTTONS', 'buttons' => [['type' => 'QUICK_REPLY', 'text' => 'Parar promoções']]],
        ]]);
        $sa = $this->createSuperAdmin();
        $this->text('Oi');
        $c = $this->conversation();
        $phone = (string) $c->contact()->firstOrFail()->phone;
        $list = fn (?SupportConversation $of = null) => collect($sa['client']->get('/superadmin/support/conversations/'.($of ?? $c)->id.'/templates')->assertOk()->json('templates'));
        $send = fn (string $templateId, ?SupportConversation $to = null) => $sa['client']->post('/superadmin/support/conversations/'.($to ?? $c)->id.'/templates', ['templateId' => $templateId, 'values' => [['key' => 'body.1', 'value' => 'Maria']]]);
        $sentOffers = fn () => collect($this->meta->messages())->where('type', 'template')->where('template.name', 'orvya_oferta')->count();

        // Sem decisão sobre novidades: o de Marketing vem depois dos de Utilidade, liberado e sem aviso, e sai.
        $names = $list()->pluck('name')->all();
        $this->assertLessThan(array_search('orvya_oferta', $names, true), array_search($retomar, $names, true), 'Utilidade antes de Marketing');
        $offer = $list()->firstWhere('name', 'orvya_oferta');
        $this->assertSame(['MARKETING', null], [$offer['category'], $offer['blocked']]);
        $this->assertArrayNotHasKey('notice', $offer);
        $send($offer['id'])->assertOk()->assertJsonPath('conversation.mode', 'HUMAN');
        $sent = collect($this->meta->messages())->where('type', 'template')->last();
        $this->assertSame(['orvya_oferta', [['type' => 'text', 'text' => 'Maria']]], [$sent['template']['name'], $sent['template']['components'][0]['parameters']]);
        $this->assertSame(1, $sentOffers());

        // Aceitou no app: continua saindo.
        app(OutreachConsent::class)->set($phone, 'MARKETING', true, 'APP');
        $this->assertNull($list()->firstWhere('name', 'orvya_oferta')['blocked']);
        $send($offer['id'])->assertOk();
        $this->assertSame(2, $sentOffers());

        // "Parar promoções" do modelo enviado pela equipe (sem payload próprio): tira só as novidades das jornadas
        // automáticas, também com a equipe atendendo; o envio pela equipe continua liberado.
        $tap = $this->inbound('wamid.STOP-'.self::uid(), ['type' => 'button', 'button' => ['payload' => 'Parar promoções', 'text' => 'Parar promoções']]);
        $this->assertSame('optout', $tap->intent);
        $this->answer($tap);
        $this->assertSame(['ACCOUNT' => null, 'MARKETING' => false], app(OutreachConsent::class)->state($phone));
        $this->assertSame(OutreachService::OPTOUT_MARKETING_TEXT, collect($this->meta->texts())->last());
        $this->assertNull($list()->firstWhere('name', 'orvya_oferta')['blocked']);
        $send($offer['id'])->assertOk();
        $this->assertSame(3, $sentOffers());

        // Só com o BSUID, sem número: o Marketing também sai.
        $bsuid = 'BR.'.random_int(100000000, 999999999).'54321';
        $this->inbound('wamid.B-'.self::uid(), ['type' => 'text', 'text' => ['body' => 'Oi'], 'from_user_id' => $bsuid], 'Maria', null, ['user_id' => $bsuid]);
        $byBsuid = $this->conversation('bsuid:'.$bsuid);
        $this->assertNull($list($byBsuid)->firstWhere('name', 'orvya_oferta')['blocked']);
        $send($offer['id'], $byBsuid)->assertOk();
        $this->assertSame(4, $sentOffers());
    }

    public function test_modelo_de_campanha_pela_equipe_com_o_cupom_no_texto_e_no_copiar_codigo(): void
    {
        $r = WhatsAppTemplatesService::RECOMMENDED['orvya_campanha_cupom'];
        $built = TemplateBuilder::build(['name' => 'orvya_campanha_cupom', 'language' => 'pt_BR', 'category' => 'MARKETING', 'header' => $r['header'], 'body' => $r['body'], 'footer' => $r['footer'], 'buttons' => WhatsAppTemplatesService::recommendedButtons($r['buttons'])]);
        app(WhatsAppTemplatesService::class)->upsert(['id' => '7010', 'name' => 'orvya_campanha_cupom', 'language' => 'pt_BR', 'status' => 'APPROVED', 'category' => 'MARKETING', 'components' => $built['payload']['components']], null, $built['variables']);
        $sa = $this->createSuperAdmin();
        $this->text('Oi');
        $c = $this->conversation();
        $t = collect($sa['client']->get("/superadmin/support/conversations/{$c->id}/templates")->assertOk()->json('templates'))->firstWhere('name', 'orvya_campanha_cupom');
        $fields = collect($t['fields'])->keyBy('key');
        $this->assertSame(['header.1', 'body.1', 'body.2', 'body.3', 'body.4', 'body.5', 'button.0'], $fields->keys()->all());
        $this->assertSame(['Nome da campanha', 'Código do cupom', 'cupom', 'cupom', 'copy_code'], [$fields['header.1']['label'], $fields['body.3']['label'], $fields['body.3']['variable'], $fields['button.0']['variable'], $fields['button.0']['kind']]);
        $this->assertStringContainsString('Copiar código', $fields['button.0']['hint']);
        $this->assertSame('Copiar código', collect($t['preview']['buttons'])->firstWhere('type', 'COPY_CODE')['text']);

        $values = static fn (string $code) => collect(['header.1' => 'Black November', 'body.1' => 'Maria', 'body.2' => 'Silva Advogados', 'body.3' => $code, 'body.4' => '10% OFF extra no plano anual', 'body.5' => '30/11', 'button.0' => $code])
            ->map(static fn ($v, $k) => ['key' => $k, 'value' => $v])->values()->all();
        $send = fn (string $code) => $sa['client']->post("/superadmin/support/conversations/{$c->id}/templates", ['templateId' => $t['id'], 'values' => $values($code)]);
        $before = count($this->meta->messages());
        $send(str_repeat('A', 21))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'values');
        $this->assertCount($before, $this->meta->messages(), 'cupom acima do limite do botão não vai para a Meta');
        $send('BLACK10')->assertOk();
        $components = collect(collect($this->meta->messages())->where('type', 'template')->last()['template']['components']);
        $this->assertSame([['type' => 'text', 'text' => 'Black November']], $components->firstWhere('type', 'header')['parameters']);
        $copy = $components->firstWhere('sub_type', 'copy_code');
        $this->assertSame(['0', [['type' => 'coupon_code', 'coupon_code' => 'BLACK10']]], [$copy['index'], $copy['parameters']]);
        $this->assertStringContainsString('*BLACK10*', (string) SupportMessage::admin()->where('conversationId', $c->id)->where('templateName', 'orvya_campanha_cupom')->value('body'), 'o cupom aparece no histórico');

        // A conversa mostra o rodapé e os botões do modelo enviado: o Copiar código com o cupom e a resposta rápida.
        $item = collect($sa['client']->get("/superadmin/support/conversations/{$c->id}")->assertOk()->json('items'))->firstWhere('template', 'orvya_campanha_cupom');
        $buttons = collect($item['interactive']['buttons'])->keyBy('kind');
        $this->assertSame('template', $item['interactive']['type']);
        $this->assertNotEmpty($item['interactive']['footer']);
        $this->assertSame(['Copiar código', 'BLACK10'], [$buttons['copy']['title'], $buttons['copy']['code']]);
        $this->assertSame('Parar promoções', $buttons['reply']['title']);
        if ($buttons->has('url')) {
            $this->assertStringStartsWith('https://', $buttons['url']['url']);
        }
    }

    public function test_modelo_enviado_antes_mostra_os_botoes_e_link_com_variavel_completo(): void
    {
        app(WhatsAppTemplatesService::class)->upsert(['id' => '7020', 'name' => 'orvya_link_'.($u = self::uid()), 'language' => 'pt_BR', 'status' => 'APPROVED', 'category' => 'UTILITY', 'components' => [
            ['type' => 'HEADER', 'format' => 'DOCUMENT'],
            ['type' => 'BODY', 'text' => 'Olá, {{1}}! Seu boleto está pronto.'],
            ['type' => 'FOOTER', 'text' => 'Equipe Orvya'],
            ['type' => 'BUTTONS', 'buttons' => [['type' => 'URL', 'text' => 'Ver boleto', 'url' => 'https://app.orvya.net/b/{{1}}'], ['type' => 'PHONE_NUMBER', 'text' => 'Ligar', 'phone_number' => '+5545999990000'], ['type' => 'URL', 'text' => 'Golpe', 'url' => 'javascript:alert(1)']]],
        ]]);
        $t = WhatsAppTemplate::admin()->where('name', 'orvya_link_'.$u)->firstOrFail();
        $sent = TemplateSchema::sent($t, ['body.1' => 'Ana', 'button.0' => 'abc123']);
        $this->assertSame(['template', 'document', 'Equipe Orvya'], [$sent['type'], $sent['media'], $sent['footer']]);
        $this->assertSame([
            ['kind' => 'url', 'title' => 'Ver boleto', 'url' => 'https://app.orvya.net/b/abc123'],
            ['kind' => 'phone', 'title' => 'Ligar', 'phone' => '+5545999990000'],
            ['kind' => 'url', 'title' => 'Golpe'],
        ], $sent['buttons'], 'só link http(s) vira endereço clicável');
        $this->assertArrayNotHasKey('url', TemplateSchema::sent($t)['buttons'][0], 'sem o valor do envio, o link com variável fica sem endereço');

        // Mensagem gravada antes de o envio guardar os botões: a conversa busca pelo modelo.
        $this->text('Oi');
        $c = $this->conversation();
        SupportMessage::admin()->create(['conversationId' => $c->id, 'direction' => 'OUT', 'author' => 'TEAM', 'action' => 'chat_template', 'type' => 'template', 'templateName' => $t->name, 'templateLanguage' => 'pt_BR', 'body' => 'Olá, Ana! Seu boleto está pronto.', 'status' => 'sent']);
        $sa = $this->createSuperAdmin();
        $item = collect($sa['client']->get("/superadmin/support/conversations/{$c->id}")->assertOk()->json('items'))->firstWhere('template', $t->name);
        $this->assertSame(['Equipe Orvya', 'Ver boleto', 'Ligar'], [$item['interactive']['footer'], $item['interactive']['buttons'][0]['title'], $item['interactive']['buttons'][1]['title']]);
    }

    public function test_mensagem_nao_suportada_guarda_o_tipo_e_explica_por_que_nao_aparece(): void
    {
        $m = $this->inbound('wamid.U1', ['type' => 'unsupported', 'unsupported' => ['type' => 'interactive'], 'errors' => [['code' => 131051, 'title' => 'Message type unknown']]]);
        $this->assertEquals(['unsupported' => 'interactive', 'code' => '131051'], $m->interactive);
        $this->assertNull($m->body);
        $this->inbound('wamid.U2', ['type' => 'unsupported', 'unsupported' => ['type' => 'poll_creation'], 'errors' => [['code' => 131051]]]);
        $c = $this->conversation();
        $sa = $this->createSuperAdmin();
        $items = collect($sa['client']->get("/superadmin/support/conversations/{$c->id}")->assertOk()->json('items'))->keyBy('id');
        $this->assertSame('Mensagem com botões', $items[$m->id]['unsupported']['label']);
        $this->assertStringContainsString('outra conta comercial', $items[$m->id]['unsupported']['text']);
        $this->assertNull($items[$m->id]['interactive'], 'não é resposta por botão');
        $this->assertSame('Enquete', $items->where('type', 'unsupported')->firstWhere('id', '!=', $m->id)['unsupported']['label']);
    }

    public function test_botao_falar_com_a_equipe_e_encerramento_com_a_lista_de_notas(): void
    {
        $sa = $this->createSuperAdmin();

        // O botão das confirmações já enviadas (até 11/2026) volta com o id e passa a conversa para a equipe.
        $tap = $this->inbound('wamid.TAP-'.self::uid(), ['type' => 'interactive', 'interactive' => ['type' => 'button_reply', 'button_reply' => ['id' => SupportIntents::TEAM_BUTTON, 'title' => 'Falar com a equipe']]]);
        $this->assertSame('handoff', $tap->intent);
        $this->answer($tap);
        $c = $this->conversation();
        $this->assertSame(['HUMAN', null, 'A pessoa pediu para falar com a equipe'], [$c->mode, $c->assignedToId, $c->handoffReason]);
        $this->assertStringContainsString('suporte@orvya.net', collect($this->meta->texts())->last());
        $this->assertSame(['Atendimento: pedido de Maria S.'], array_values(array_filter($this->notices($sa['email']), static fn ($s) => str_contains($s, 'pedido'))));
        $this->assertSame(1, $sa['client']->get('/superadmin/support/conversations/counts')->json('waiting'));

        // A equipe encerra: a pessoa recebe a lista de 1 a 5.
        $sa['client']->post("/superadmin/support/conversations/{$c->id}/take")->assertOk();
        $closed = $sa['client']->post("/superadmin/support/conversations/{$c->id}/close")->assertOk();
        $this->assertSame(['AI', true, true], [$closed->json('conversation.mode'), $closed->json('conversation.closed'), $closed->json('conversation.awaitingRating')]);
        $sa['client']->post("/superadmin/support/conversations/{$c->id}/close")->assertStatus(422);
        $list = collect($this->meta->messages())->last();
        $this->assertSame(['list', 'Dar nota'], [$list['interactive']['type'], $list['interactive']['action']['button']]);
        $this->assertSame(['sup:rate:5', 'sup:rate:4', 'sup:rate:3', 'sup:rate:2', 'sup:rate:1'], array_column($list['interactive']['action']['sections'][0]['rows'], 'id'));
        $request = SupportMessage::admin()->where('conversationId', $c->id)->where('action', 'rating_request')->firstOrFail();

        // A linha escolhida volta com o id e aponta para o pedido de nota.
        $rate = $this->inbound('wamid.RATE-'.self::uid(), ['type' => 'interactive', 'interactive' => ['type' => 'list_reply', 'list_reply' => ['id' => 'sup:rate:5', 'title' => '⭐⭐⭐⭐⭐']], 'context' => ['id' => $request->wamid]]);
        $this->assertSame('rating', $rate->intent);
        $this->answer($rate);
        $c->refresh();
        $this->assertSame([5, null], [$c->rating, $c->ratingRequestedAt]);
        $this->assertSame('Obrigado pela avaliação!', collect($this->meta->texts())->last());
        $this->assertTrue(AuditLog::admin()->where('action', 'support.rating')->where('entityId', $c->id)->exists());
        $this->assertTrue(AuditLog::admin()->where('action', 'support.closed')->where('entityId', $c->id)->where('actorId', $sa['user']->id)->exists());

        // Id de nota sem pedido nem contexto é só texto; "5" solto também.
        $forged = $this->inbound('wamid.F-'.self::uid(), ['type' => 'interactive', 'interactive' => ['type' => 'list_reply', 'list_reply' => ['id' => 'sup:rate:1', 'title' => '⭐']]]);
        $this->assertSame('text', $forged->intent);
        $this->assertSame(5, $c->refresh()->rating);
        $this->assertSame([4, 5, 3, 2, null, null], [SupportIntents::parseRating('nota 4'), SupportIntents::parseRating('5/5'), SupportIntents::parseRating('⭐⭐⭐'), SupportIntents::parseRating('2 estrelas'), SupportIntents::parseRating('6'), SupportIntents::parseRating('nota boa')]);
    }

    public function test_mensagem_comum_vai_para_aguardando_a_equipe_com_aviso_agrupado_e_tres_respostas_automaticas_por_hora(): void
    {
        $sa = $this->createSuperAdmin();
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $billing = $this->createSuperAdmin('SUPER_ADMIN', ['BILLING']);
        $this->text('Primeira mensagem');
        $this->assertCount(0, $this->meta->messages(), 'sem confirmação automática');
        $c = $this->conversation();
        $this->assertSame(['HUMAN', null, 'Nova mensagem'], [$c->mode, $c->assignedToId, $c->handoffReason], 'a conversa vai para "Aguardando a equipe"');
        $this->assertSame(1, $sa['client']->get('/superadmin/support/conversations/counts')->json('waiting'));
        $this->assertCount(1, $this->notices($sa['email']));
        $this->assertCount(1, $this->notices($support['email']), 'o preset Atendimento também recebe');
        $this->assertCount(0, $this->notices($billing['email']), 'sem a área Clientes, não recebe');
        $notice = OutboundMessage::admin()->where('template', 'support.message')->where('to', $sa['email'])->firstOrFail();
        $this->assertStringContainsString('/superadmin/support?conversation='.$this->conversation()->id, (string) $notice->payload['html']);
        $this->assertStringContainsString('Primeira mensagem', (string) $notice->payload['text']);

        $this->text('Segunda mensagem');
        $this->assertCount(0, $this->meta->messages());
        $this->assertCount(1, $this->notices($sa['email']), 'aviso agrupado: um a cada 30 min enquanto ninguém responde');
        $this->travel(31)->minutes();
        $this->text('Terceira mensagem');
        $this->assertCount(2, $this->notices($sa['email']));

        // Na fila, o pedido de falar com a equipe ainda recebe o horário.
        $this->text('Quero falar com um atendente');
        $this->assertStringContainsString('responde por aqui em dias úteis, das 9h às 18h', (string) collect($this->meta->texts())->last());

        // Contra robôs em loop: no máximo 3 mensagens automáticas por hora.
        $this->travel(13)->hours();
        $c = $this->conversation();
        foreach ([1, 2, 3] as $i) {
            app(SupportRecorder::class)->outgoing($c, ['author' => 'SYSTEM', 'action' => 'rating_thanks', 'type' => 'text', 'body' => "auto $i", 'status' => 'accepted']);
        }
        $before = count($this->meta->messages());
        $this->text('Quero falar com um atendente');
        $this->assertCount($before, $this->meta->messages(), 'a resposta ao pedido passa do limite e não sai');
    }

    public function test_mensagem_para_a_equipe_vira_push_no_iphone_de_quem_atende(): void
    {
        $sa = $this->createSuperAdmin();
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $billing = $this->createSuperAdmin('SUPER_ADMIN', ['BILLING']);
        // APNs ligado com uma chave gerada no teste e o envio guardado, sem rede.
        $key = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        openssl_pkey_export($key, $pem);
        config(['orvya.apns.key_id' => 'KEY1234567', 'orvya.apns.team_id' => 'X23B5MZ5FB', 'orvya.apns.topic' => 'net.orvya.ios', 'orvya.apns.key_p8' => base64_encode($pem)]);
        $apns = new class extends ApnsClient
        {
            /** @var list<array{url: string, headers: list<string>, payload: array<string, mixed>}> */
            public array $sent = [];

            protected function request(string $url, array $headers, string $body): array
            {
                $this->sent[] = ['url' => $url, 'headers' => $headers, 'payload' => json_decode($body, true)];

                return ['status' => 200, 'body' => ''];
            }
        };
        $spy = new class(app(JobsService::class), $apns) extends SupportPush
        {
            /** @var list<string> */
            public array $queued = [];

            public function queue(SupportConversation $c, SupportMessage $m): void
            {
                $this->queued[] = $m->id;
            }
        };
        $this->app->instance(SupportPush::class, $spy);
        $token = bin2hex(random_bytes(32));
        $sa['client']->post('/me/devices', ['token' => $token, 'environment' => 'production', 'platform' => 'IOS', 'appVersion' => '1.0.6 (12)'])->assertStatus(204);

        $m = $this->text('Preciso de ajuda com a fatura');
        $this->assertSame([$m->id], $spy->queued, 'a mensagem que fica para a equipe enfileira o push');
        $c = $this->conversation();
        $team = SupportPush::recipientIds($c);
        $this->assertEqualsCanonicalizing([$sa['user']->id, $support['user']->id], $team, 'quem pode responder; sem a área Clientes, não');
        $this->assertNotContains($billing['user']->id, $team);

        $push = new SupportPush(app(JobsService::class), $apns);
        $this->assertSame(['sent' => 1, 'removed' => 0], $push->sendJob(['conversationId' => $c->id, 'messageId' => $m->id]));
        $payload = $apns->sent[0]['payload'];
        $this->assertStringEndsWith('/3/device/'.$token, $apns->sent[0]['url']);
        $this->assertSame('Preciso de ajuda com a fatura', $payload['aps']['alert']['body']);
        $this->assertSame('Atendimento', $payload['aps']['alert']['subtitle']);
        $this->assertSame('support-'.$c->id, $payload['aps']['thread-id']);
        $this->assertSame('/superadmin/support?conversation='.$c->id, $payload['link']);
        $this->assertSame($c->id, $payload['supportConversationId']);
        $this->assertArrayNotHasKey('badge', $payload['aps'], 'o número do ícone continua sendo o das notificações');

        // Assumida, o push vai só para quem atende (o Super Admin com o aparelho deixa de receber).
        $support['client']->post('/superadmin/support/conversations/'.$c->id.'/take')->assertOk();
        $this->assertSame([$support['user']->id], SupportPush::recipientIds($c->refresh()));
        $m2 = $this->text('Ainda está aí?');
        $this->assertSame(['sent' => 0, 'removed' => 0], $push->sendJob(['conversationId' => $c->id, 'messageId' => $m2->id]));

        // Fila parada: mensagem de mais de 30 min não vira push.
        $support['client']->post('/superadmin/support/conversations/'.$c->id.'/release')->assertOk();
        $this->travel(31)->minutes();
        $this->assertSame(['sent' => 0, 'removed' => 0], $push->sendJob(['conversationId' => $c->id, 'messageId' => $m2->id]));
        $this->assertTrue(PushDevice::admin()->where('token', $token)->exists());
    }

    public function test_pedido_de_falar_com_uma_pessoa_por_texto_funciona_sem_ia(): void
    {
        $sa = $this->createSuperAdmin();
        $m = $this->text('Quero falar com um atendente, por favor');
        $this->assertSame('handoff', $m->intent);
        $c = $this->conversation();
        $this->assertSame(['HUMAN', null], [$c->mode, $c->assignedToId]);
        $this->assertSame('Certo, a sua conversa foi passada para a equipe do *Orvya*. Ela responde por aqui em dias úteis, das 9h às 18h. Se preferir, escreva para suporte@orvya.net.', collect($this->meta->texts())->last());
        $this->assertTrue(AuditLog::admin()->where('action', 'support.handoff')->where('entityId', $c->id)->exists());
        $row = collect($sa['client']->get('/superadmin/support/conversations')->json('conversations'))->firstWhere('id', $c->id);
        $this->assertTrue($row['waiting']);
        foreach (['atendente', 'Falar com alguém', 'humano', 'pessoa', 'quero falar com a equipe', 'Preciso de uma pessoa'] as $text) {
            $this->assertTrue(SupportIntents::isHandoff($text), $text);
        }
        foreach (['A pessoa que me atendeu ontem foi ótima', 'Preciso de ajuda com o plano', 'Como cadastro um processo?'] as $text) {
            $this->assertFalse(SupportIntents::isHandoff($text), $text);
        }
    }

    public function test_equipe_parada_por_um_dia_devolve_a_conversa_e_ela_volta_para_a_fila(): void
    {
        $sa = $this->createSuperAdmin();
        $this->text('Oi');
        $c = $this->conversation();
        $sa['client']->post("/superadmin/support/conversations/{$c->id}/messages", ['text' => 'Olá!'])->assertOk();
        $this->travel(25)->hours();
        $before = count($this->meta->messages());
        $this->text('Voltei');
        $c->refresh();
        $this->assertSame(['HUMAN', null, 'Nova mensagem'], [$c->mode, $c->assignedToId, $c->handoffReason], 'volta para a fila, sem ninguém atribuído');
        $handback = AuditLog::admin()->where('action', 'support.handback')->where('entityId', $c->id)->firstOrFail();
        $this->assertSame('A equipe ficou 24 h sem responder', $handback->after['motivo']);
        $this->assertCount($before, $this->meta->messages(), 'nada automático sai');
        $this->assertCount(2, $this->notices($sa['email']), 'e a equipe é avisada de novo');
    }

    public function test_lida_digitando_respostas_rapidas_e_horario_da_equipe(): void
    {
        $sa = $this->createSuperAdmin();
        $this->text('Oi');
        $second = $this->text('Tudo bem?');
        $c = $this->conversation();
        $sa['client']->get("/superadmin/support/conversations/{$c->id}")->assertOk();
        $this->assertSame($second->wamid, collect($this->meta->messages())->firstWhere('status', 'read')['message_id'], 'a última recebida (e as anteriores) ficam lidas');
        $sa['client']->post("/superadmin/support/conversations/{$c->id}/typing")->assertNoContent();
        $this->assertSame(['type' => 'text'], collect($this->meta->messages())->last()['typing_indicator']);

        $saved = $sa['client']->put('/superadmin/support/quick-replies', ['replies' => [['shortcut' => 'Boas Vindas!', 'text' => 'Olá, {nome}! Como posso ajudar?'], ['shortcut' => 'senha', 'text' => 'Use Esqueci minha senha na tela de entrada.'], ['shortcut' => 'boasvindas', 'text' => 'repetido']]])->assertOk();
        $this->assertSame(['boasvindas', 'senha'], array_column($saved->json('replies'), 'shortcut'));
        $this->assertSame('Olá, {nome}! Como posso ajudar?', $sa['client']->get('/superadmin/support/conversations')->json('quickReplies.0.text'));

        $sa['client']->put('/superadmin/support/settings', ['hours' => 'de segunda a sexta, das 8h às 17h'])->assertOk()->assertJsonPath('hours', 'de segunda a sexta, das 8h às 17h');
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $support['client']->put('/superadmin/support/settings', ['hours' => 'sempre'])->assertForbidden();
        $support['client']->put('/superadmin/support/quick-replies', ['replies' => []])->assertOk();
        $this->text('Quero falar com um atendente', null, '554550413627');
        $this->assertStringContainsString('responde por aqui em de segunda a sexta, das 8h às 17h.', (string) collect($this->meta->texts())->last());
    }

    public function test_agenda_da_nova_conversa_e_contato_salvo(): void
    {
        $sa = $this->createSuperAdmin();
        $sa['user']->update(['phone' => '45900000001', 'phoneVerifiedAt' => Carbon::now()]);
        $user = User::admin()->create(['email' => 'beatriz-'.self::uid().'@teste.local', 'name' => 'Aaa Beatriz '.self::uid(), 'passwordHash' => 'x', 'phone' => '31991726354', 'phoneVerifiedAt' => Carbon::now()]);
        $agenda = $sa['client']->get('/superadmin/support/contacts?q='.urlencode($user->name))->assertOk()->json();
        $this->assertSame([[$user->name, 'USER', '5531991726354']], array_map(static fn ($c) => [$c['name'], $c['source'], $c['number']], $agenda['contacts']));
        // Celular sem confirmação também entra na agenda (o SMS saiu em 11/2026).
        $semConfirmar = User::admin()->create(['email' => 'carla-'.self::uid().'@teste.local', 'name' => 'Aaa Carla '.self::uid(), 'passwordHash' => 'x', 'phone' => '31981726354']);
        $this->assertSame('5531981726354', $sa['client']->get('/superadmin/support/contacts?q='.urlencode($semConfirmar->name))->assertOk()->json('contacts.0.number'));
        $this->assertSame([], $sa['client']->get('/superadmin/support/contacts?q=45900000001')->json('contacts'), 'a equipe não entra na agenda');
        $this->assertSame('5541991736482', $sa['client']->get('/superadmin/support/contacts?q='.urlencode('(41) 99173-6482'))->json('typed.number'), 'número fora da agenda');

        $c = $sa['client']->post('/superadmin/support/conversations', ['phone' => '5531991726354'])->assertOk()->assertJsonPath('conversation.title', $user->name)->json('conversation.id');
        $sa['client']->put("/superadmin/support/conversations/{$c}/contact", ['name' => '  Beatriz   Costa '])->assertOk()->assertJsonPath('conversation.title', 'Beatriz Costa')->assertJsonPath('conversation.contact.saved', 'Beatriz Costa');
        $this->assertTrue(AuditLog::admin()->where('action', 'support.contact')->where('entityId', $c)->where('actorId', $sa['user']->id)->exists());
        $this->assertSame('Beatriz Costa', $sa['client']->get('/superadmin/support/contacts?q=91726354')->json('contacts.0.name'), 'o contato salvo vale sobre o cadastro');
        $sa['client']->put("/superadmin/support/conversations/{$c}/contact", ['name' => ''])->assertOk()->assertJsonPath('conversation.title', $user->name);
        $sa['client']->post('/superadmin/support/conversations', ['phone' => '+1 415 555 0100', 'name' => 'John Doe'])->assertOk()->assertJsonPath('conversation.title', 'John Doe')->assertJsonPath('conversation.contact.phone', '+14155550100');
    }

    // ---------------------------------------------------------------- retenção e permissões

    public function test_retencao_apaga_o_que_venceu_inclusive_os_arquivos_e_a_exclusao_a_pedido_do_titular(): void
    {
        $sa = $this->createSuperAdmin();
        $this->text('Conversa antiga');
        $old = $this->conversation();
        $png = (string) base64_decode(self::PNG);
        $sa['client']->upload("/superadmin/support/conversations/{$old->id}/files", 'file', $png, 'print.png')->assertOk();
        $key = SupportMessage::admin()->where('conversationId', $old->id)->whereNotNull('media')->firstOrFail()->media['storageKey'];
        SupportConversation::admin()->where('id', $old->id)->update(['lastMessageAt' => Carbon::now()->subDays(400), 'createdAt' => Carbon::now()->subDays(400)]);
        SupportContact::admin()->where('id', $old->contactId)->update(['lastSeenAt' => Carbon::now()->subDays(400), 'updatedAt' => Carbon::now()->subDays(400)]);
        $this->text('Conversa recente', null, '554550413627');
        $recent = $this->conversation('wa:554550413627');

        $result = Ctx::run(new RequestCtx('job'), static fn () => app(JobsService::class)->runNow('support.prune'));
        $this->assertGreaterThanOrEqual(1, $result['conversations']);
        $this->assertGreaterThanOrEqual(1, $result['files']);
        $this->assertNull(SupportConversation::admin()->find($old->id));
        $this->assertSame(0, SupportMessage::admin()->where('conversationId', $old->id)->count());
        $this->assertNull(SupportContact::admin()->find($old->contactId), 'contato sem conversa sai também');
        $this->assertNotNull(SupportConversation::admin()->find($recent->id));
        try {
            app(StorageService::class)->getBuffer($key);
            $this->fail('o arquivo continuou no armazenamento');
        } catch (\Throwable) {
            $this->addToAssertionCount(1);
        }
        $this->assertSame(365, app(SupportSettings::class)->retentionDays(), 'padrão de 12 meses');

        // Prazo em Configurações › Segurança › Retenção, com o mínimo de 30 dias.
        $this->assertSame(365, $sa['client']->get('/superadmin/settings')->assertOk()->json('retention.value.supportDays'));
        $retention = ['auditDays' => 730, 'webhookDays' => 180, 'exportDays' => 7];
        $sa['client']->put('/superadmin/settings/retention', ['value' => $retention + ['supportDays' => 10]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'value.supportDays');
        $sa['client']->put('/superadmin/settings/retention', ['value' => $retention + ['supportDays' => 90]])->assertOk();
        $this->assertSame(90, $sa['client']->get('/superadmin/support/settings')->assertOk()->json('retentionDays'));

        // Exclusão a pedido do titular: só quem escreve no painel; com auditoria.
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $support['client']->del("/superadmin/support/contacts/{$recent->contactId}")->assertForbidden();
        $sa['client']->del("/superadmin/support/contacts/{$recent->contactId}?reason=".urlencode('Pedido por e-mail'))->assertOk()->assertJsonPath('conversations', 1);
        $this->assertNull(SupportConversation::admin()->find($recent->id));
        $audit = AuditLog::admin()->where('action', 'support.contactDeleted')->where('entityId', $recent->contactId)->firstOrFail();
        $this->assertSame([$sa['user']->id, 'Pedido por e-mail'], [$audit->actorId, $audit->reason]);
    }

    public function test_preset_atendimento_responde_e_as_areas_valem_no_servidor(): void
    {
        $this->text('Oi');
        $c = $this->conversation();
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $support['client']->get('/superadmin/support/conversations')->assertOk();
        $support['client']->post("/superadmin/support/conversations/{$c->id}/take")->assertOk()->assertJsonPath('conversation.assignee.id', $support['user']->id);
        $support['client']->post("/superadmin/support/conversations/{$c->id}/messages", ['text' => 'Oi! Aqui é o suporte.'])->assertOk();
        $support['client']->get('/superadmin/integrations/whatsapp')->assertForbidden();
        $noArea = $this->createSuperAdmin('SUPPORT', ['PLATFORM']);
        $noArea['client']->get('/superadmin/support/conversations')->assertForbidden();
        $platformOnly = $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM']);
        $platformOnly['client']->post("/superadmin/support/conversations/{$c->id}/take")->assertForbidden();
        $this->assertTrue((bool) $support['client']->get('/auth/me')->json('features.support'), 'a SPA só mostra o Atendimento com o backend novo');
        ['client' => $member] = $this->createTenantWithOwner();
        $this->assertNull($member->get('/auth/me')->json('features.support'));
        $this->assertStringNotContainsString(WhatsAppMetaFake::TOKEN, $support['client']->get("/superadmin/support/conversations/{$c->id}")->getContent());
    }
}
