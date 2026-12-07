<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Jobs\JobsService;
use App\Models\OutboundMessage;
use App\Models\PushDevice;
use App\Models\Session;
use App\Models\SupportContact;
use App\Models\SupportContactInbox;
use App\Models\SupportConversation;
use App\Models\SupportInbox;
use App\Models\SupportMessage;
use App\Models\SupportNote;
use App\Models\User;
use App\Modules\Alerts\ApnsClient;
use App\Modules\Support\Inbox\SupportInboxesService;
use App\Modules\Support\Inbox\WidgetPush;
use App\Modules\Support\Inbox\WidgetToken;
use App\Modules\Support\SupportConversationsService;
use App\Modules\Support\SupportOrganizer;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Caixas de entrada do Atendimento (como as do Chatwoot): a do WhatsApp e as de website, o widget público (configuração,
 * mensagens, arquivos, identidade pelo HMAC, digitando, encerrar, nota e transcrição), a lista unificada com o filtro
 * por caixa, a resposta da equipe no widget e o frame-ancestors dos domínios permitidos. Tudo numa transação desfeita.
 */
class SupportInboxesTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        Database::connection('admin')->beginTransaction();
        User::admin()->where('platformRole', '!=', 'NONE')->update(['isActive' => false]);
    }

    protected function tearDown(): void
    {
        Database::connection('admin')->rollBack();
        parent::tearDown();
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} o Super Admin e a caixa criada pela API */
    private function website(array $body = []): array
    {
        $sa = $this->createSuperAdmin();
        $inbox = $sa['client']->post('/superadmin/support/inboxes', $body + ['name' => 'Site '.self::uid(), 'allowedDomains' => ['https://orvya.net', '*.orvya.net']])->assertStatus(201)->json('inbox');

        return [$sa, $inbox];
    }

    private function widget(string $method, string $path, array $inbox, ?string $token = null, mixed $body = null): TestResponse
    {
        $server = ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_WEBSITE_TOKEN' => $inbox['websiteToken'], 'REMOTE_ADDR' => '203.0.113.9'];
        if ($token) {
            $server['HTTP_X_WIDGET_TOKEN'] = $token;
        }
        $content = null;
        if ($body !== null) {
            $server['CONTENT_TYPE'] = 'application/json';
            $content = json_encode($body === [] ? new \stdClass : $body);
        }
        $server['QUERY_STRING'] = (string) (parse_url($path, PHP_URL_QUERY) ?? '');

        return $this->call($method, '/api/v1/widget'.$path, [], [], [], $server, $content);
    }

    private function answer(SupportMessage $m): mixed
    {
        return Ctx::run(new RequestCtx('job'), static fn () => app(JobsService::class)->runNow('support.answer', ['messageId' => $m->id]));
    }

    private function conversationOf(string $token): SupportConversation
    {
        return SupportConversation::admin()->where('channelKey', 'web:'.WidgetToken::parse($token))->firstOrFail();
    }

    public function test_cria_lista_edita_gira_o_hmac_e_exclui_a_caixa_de_website(): void
    {
        [$sa, $inbox] = $this->website(['settings' => ['color' => '#FF0000', 'welcomeTitle' => 'Oi!', 'position' => 'meio']]);
        $this->assertSame('WEBSITE', $inbox['channel']);
        $this->assertMatchesRegularExpression('/^[A-Za-z0-9_-]{24}$/', $inbox['websiteToken']);
        $this->assertSame(['https://orvya.net', '*.orvya.net'], $inbox['allowedDomains']);
        $this->assertSame(['#ff0000', 'Oi!', 'right'], [$inbox['settings']['color'], $inbox['settings']['welcomeTitle'], $inbox['settings']['position']], 'cor normalizada e posição inválida volta ao padrão');
        $this->assertStringContainsString("websiteToken: '{$inbox['websiteToken']}'", $inbox['script']);
        $this->assertStringContainsString('/widget/sdk.js', $inbox['script']);
        $this->assertSame(43, strlen((string) $inbox['hmacSecret']));
        $this->assertNotSame($inbox['hmacSecret'], SupportInbox::admin()->findOrFail($inbox['id'])->hmacSecretEnc, 'o segredo fica cifrado');

        $list = $sa['client']->get('/superadmin/support/inboxes')->assertOk()->json('inboxes');
        $this->assertContains('WHATSAPP', array_column($list, 'channel'), 'a caixa do WhatsApp sempre existe');
        $this->assertContains($inbox['id'], array_column($list, 'id'));

        $sa['client']->put("/superadmin/support/inboxes/{$inbox['id']}", ['allowedDomains' => ['nao é domínio']])->assertStatus(422);
        $edited = $sa['client']->put("/superadmin/support/inboxes/{$inbox['id']}", ['name' => 'Site novo', 'hmacMandatory' => true, 'settings' => ['preChat' => ['enabled' => true, 'phone' => 'required']]])->assertOk()->json('inbox');
        $this->assertSame(['Site novo', true, true, 'required', 'required', '#ff0000'], [$edited['name'], $edited['hmacMandatory'], $edited['settings']['preChat']['enabled'], $edited['settings']['preChat']['phone'], $edited['settings']['preChat']['email'], $edited['settings']['color']], 'os ajustes não enviados ficam');

        $rotated = $sa['client']->post("/superadmin/support/inboxes/{$inbox['id']}/hmac")->assertOk()->json('inbox');
        $this->assertNotSame($inbox['hmacSecret'], $rotated['hmacSecret']);

        // A do WhatsApp não é excluída; a de website sai com as conversas.
        $whatsapp = app(SupportInboxesService::class)->whatsapp();
        $sa['client']->del("/superadmin/support/inboxes/{$whatsapp->id}")->assertStatus(422);
        $sa['client']->put("/superadmin/support/inboxes/{$inbox['id']}", ['hmacMandatory' => false])->assertOk();
        $token = $this->widget('POST', '/messages', $inbox, null, ['text' => 'Olá'])->assertOk()->json('visitor.token');
        $conversation = $this->conversationOf($token);
        $this->assertSame(1, $sa['client']->del("/superadmin/support/inboxes/{$inbox['id']}")->assertOk()->json('deletedConversations'));
        $this->assertNull(SupportConversation::admin()->find($conversation->id));
        $this->assertNull(SupportInbox::admin()->find($inbox['id']));

        // Permissões: Suporte lê a lista, não vê os ajustes (segredo) nem cria.
        $support = $this->createSuperAdmin('SUPPORT');
        $support['client']->get('/superadmin/support/inboxes')->assertOk();
        $support['client']->get("/superadmin/support/inboxes/{$whatsapp->id}")->assertForbidden();
        $support['client']->post('/superadmin/support/inboxes', ['name' => 'X'])->assertForbidden();
    }

    public function test_widget_sem_visitante_ate_escrever_e_conversa_na_caixa_com_saudacao(): void
    {
        [$sa, $inbox] = $this->website(['settings' => ['greetingEnabled' => true, 'greetingMessage' => 'Bem-vindo ao Orvya!']]);
        $config = $this->widget('POST', '/config', $inbox, null, [])->assertOk()->json();
        $this->assertNull($config['visitor'], 'abrir o widget não cria contato');
        $this->assertSame(['Bem-vindo ao Orvya!', 'in_a_few_minutes', true], [$config['inbox']['greeting'], $config['inbox']['replyTime'], $config['inbox']['online']]);
        $this->widget('POST', '/config', ['websiteToken' => 'token-que-nao-existe-123456'], null, [])->assertNotFound();

        $sent = $this->widget('POST', '/messages', $inbox, null, ['text' => 'Quero saber dos planos', 'page' => 'https://orvya.net/planos?utm=x', 'locale' => 'pt-BR', 'contact' => ['name' => 'Ana Lima', 'email' => 'Ana@Exemplo.com']])->assertOk()->json();
        $token = $sent['visitor']['token'];
        $this->assertSame(['Ana Lima', 'ana@exemplo.com', false], [$sent['visitor']['name'], $sent['visitor']['email'], $sent['visitor']['identified']]);
        $this->assertSame(['Bem-vindo ao Orvya!', 'Quero saber dos planos'], array_column($sent['conversation']['messages'], 'text'), 'a saudação entra antes da primeira mensagem');

        $c = $this->conversationOf($token);
        $this->assertSame(['WEBSITE', $inbox['id'], 'orvya.net/planos', 'pt-BR'], [$c->channel, $c->inboxId, $c->meta['page'], $c->meta['locale']]);
        $m = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->firstOrFail();
        $this->assertSame('QUEUED', $this->answer($m), 'sem Amicus, a mensagem vai para "Aguardando a equipe"');

        // A equipe vê na lista (com a caixa) e responde; o widget recebe.
        $list = $sa['client']->get('/superadmin/support/conversations?inbox='.$inbox['id'])->assertOk()->json();
        $this->assertSame([$c->id], array_column($list['conversations'], 'id'));
        $this->assertSame(['WEBSITE', $inbox['name']], [$list['conversations'][0]['inbox']['channel'], $list['conversations'][0]['inbox']['name']]);
        $this->assertContains($inbox['id'], array_column($list['inboxes'], 'id'));
        $detail = $sa['client']->get("/superadmin/support/conversations/{$c->id}")->assertOk()->json('conversation');
        $this->assertSame(['orvya.net/planos', true], [$detail['widget']['page'], $detail['capabilities']['buttons']]);
        $sa['client']->post("/superadmin/support/conversations/{$c->id}/typing")->assertNoContent();
        $this->assertTrue($this->widget('GET', '/messages?after=0', $inbox, $token)->assertOk()->json('conversation.typing'));
        $sa['client']->post("/superadmin/support/conversations/{$c->id}/messages", ['text' => 'Oi Ana, *posso ajudar*!'])->assertOk();
        $last = (string) $m->seq;
        $poll = $this->widget('GET', "/messages?after={$last}", $inbox, $token)->assertOk()->json('conversation');
        $this->assertSame(['Oi Ana, *posso ajudar*!', 'TEAM', false], [$poll['messages'][0]['text'], $poll['messages'][0]['author'], $poll['typing']], 'a resposta para o "digitando…"');
        $reply = SupportMessage::admin()->findOrFail($poll['messages'][0]['id']);
        $this->assertSame('delivered', $reply->status);
        $this->widget('GET', "/messages?after={$poll['messages'][0]['seq']}", $inbox, $token)->assertOk();
        $this->assertSame('read', $reply->refresh()->status);

        // Token de outra caixa ou adulterado não serve.
        [, $other] = $this->website();
        $this->widget('GET', '/messages', $other, $token)->assertStatus(401);
        $this->widget('GET', '/messages', $inbox, substr($token, 0, -2).'xx')->assertStatus(401);

        // Digitando do visitante para a equipe.
        $this->widget('POST', '/typing', $inbox, $token, ['typing' => true])->assertNoContent();
        $this->assertTrue($sa['client']->get('/superadmin/support/conversations?inbox='.$inbox['id'])->json('conversations.0.contactTyping'));

        // Caixa desligada: o widget para, e a equipe não consegue responder.
        $sa['client']->put("/superadmin/support/inboxes/{$inbox['id']}", ['enabled' => false])->assertOk();
        $this->widget('POST', '/config', $inbox, $token, [])->assertStatus(503);
        $sa['client']->post("/superadmin/support/conversations/{$c->id}/messages", ['text' => 'Ainda aí?'])->assertStatus(422);
    }

    public function test_reacoes_do_visitante_e_da_equipe_nas_mensagens(): void
    {
        [$sa, $inbox] = $this->website();
        $sent = $this->widget('POST', '/messages', $inbox, null, ['text' => 'Olá'])->assertOk()->json();
        $token = $sent['visitor']['token'];
        $c = $this->conversationOf($token);
        $sa['client']->post("/superadmin/support/conversations/{$c->id}/messages", ['text' => 'Oi! Em que posso ajudar?'])->assertOk();
        $reply = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'OUT')->orderByDesc('seq')->firstOrFail();
        $mine = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->firstOrFail();

        // O visitante reage à resposta; o mesmo emoji de novo tira; texto não vale.
        $this->assertSame(['visitor' => '👍'], $this->widget('POST', '/reactions', $inbox, $token, ['messageId' => $reply->id, 'emoji' => '👍'])->assertOk()->json('reactions'));
        $this->assertSame(['visitor' => '👍'], collect($this->widget('GET', '/messages', $inbox, $token)->json('conversation.messages'))->firstWhere('id', $reply->id)['reactions']);
        $this->widget('POST', '/reactions', $inbox, $token, ['messageId' => $reply->id, 'emoji' => 'oi'])->assertStatus(422);
        $this->assertNull($this->widget('POST', '/reactions', $inbox, $token, ['messageId' => $reply->id, 'emoji' => '👍'])->assertOk()->json('reactions'));
        $this->widget('POST', '/reactions', $inbox, $token, ['messageId' => $reply->id, 'emoji' => '❤️'])->assertOk();

        // A equipe reage à mensagem do visitante e vê as duas reações na conversa.
        $this->assertSame(['team' => '🙏'], $sa['client']->post("/superadmin/support/conversations/{$c->id}/messages/{$mine->id}/reaction", ['emoji' => '🙏'])->assertOk()->json('reactions'));
        $items = collect($sa['client']->get("/superadmin/support/conversations/{$c->id}")->assertOk()->json('items'));
        $this->assertSame(['visitor' => '❤️'], $items->firstWhere('id', $reply->id)['reactions']);
        $this->assertSame(['team' => '🙏'], $items->firstWhere('id', $mine->id)['reactions']);

        // Mensagem de outra conversa não aceita reação.
        [, $other] = $this->website();
        $otherToken = $this->widget('POST', '/messages', $other, null, ['text' => 'Oi'])->json('visitor.token');
        $this->widget('POST', '/reactions', $other, $otherToken, ['messageId' => $reply->id, 'emoji' => '👍'])->assertNotFound();
    }

    public function test_identidade_pelo_hmac_junta_com_o_contato_e_liga_o_usuario_do_orvya(): void
    {
        [$sa, $inbox] = $this->website(['settings' => ['linkOrvyaUsers' => true]]);
        $user = User::admin()->create(['email' => 'cliente-'.self::uid().'@teste.local', 'name' => 'Cliente', 'passwordHash' => 'x', 'passwordChangedAt' => Carbon::now()]);
        $existing = SupportContact::admin()->create(['name' => 'Cliente WhatsApp', 'nameSource' => 'WHATSAPP', 'phone' => '55459'.random_int(10000000, 99999999)]);

        // Sem o HMAC: só o contato do visitante muda, sem juntar com quem já tem o celular.
        $token = $this->widget('POST', '/messages', $inbox, null, ['text' => 'Oi'])->assertOk()->json('visitor.token');
        $anon = $this->widget('POST', '/contact', $inbox, $token, ['identifier' => $user->id, 'phone' => '+'.$existing->phone, 'name' => 'Fulano'])->assertOk()->json();
        $c = $this->conversationOf($token);
        $this->assertNotSame($existing->id, $c->contactId);
        $this->assertFalse($anon['visitor']['identified']);
        $this->assertSame($existing->phone, $c->meta['phone'], 'o celular de outro contato fica só na conversa');
        $this->assertNull(SupportContact::admin()->findOrFail($c->contactId)->userId, 'sem HMAC, não liga ao usuário');

        // HMAC errado com a verificação obrigatória: recusado.
        $sa['client']->put("/superadmin/support/inboxes/{$inbox['id']}", ['hmacMandatory' => true])->assertOk();
        $this->widget('POST', '/contact', $inbox, $token, ['identifier' => $user->id, 'identifierHash' => str_repeat('a', 64)])->assertStatus(401);

        // HMAC certo: a conversa passa para o contato do celular, que recebe o identificador e o usuário.
        $hash = hash_hmac('sha256', $user->id, $inbox['hmacSecret']);
        $ok = $this->widget('POST', '/contact', $inbox, $token, ['identifier' => $user->id, 'identifierHash' => $hash, 'phone' => '+'.$existing->phone, 'email' => 'cliente@exemplo.com', 'customAttributes' => ['plano' => 'Pro']])->assertOk()->json();
        $this->assertTrue($ok['visitor']['identified']);
        $this->assertSame($existing->id, $c->refresh()->contactId);
        $contact = $existing->refresh();
        $this->assertSame([$user->id, $user->id, 'WIDGET', 'cliente@exemplo.com', ['plano' => 'Pro']], [$contact->identifier, $contact->userId, $contact->userLink, $contact->email, $contact->customAttributes]);
        $this->assertSame(1, SupportContactInbox::admin()->where('contactId', $existing->id)->where('hmacVerified', true)->count());

        // Outro navegador do mesmo usuário (sem token): volta para o mesmo visitante e a mesma conversa.
        $again = $this->widget('POST', '/contact', $inbox, null, ['identifier' => $user->id, 'identifierHash' => $hash])->assertOk()->json();
        $this->assertSame(WidgetToken::parse($token), WidgetToken::parse($again['visitor']['token']));
        $this->assertSame($c->id, $this->conversationOf($again['visitor']['token'])->id);
    }

    public function test_chat_do_suporte_no_app_com_o_hmac_do_usuario(): void
    {
        $owner = $this->createTenantWithOwner();
        $this->assertNull($owner['client']->get('/auth/me')->assertOk()->json('supportChat'), 'sem caixa ligada aos usuários, o app não carrega o widget');

        [$sa, $inbox] = $this->website(['settings' => ['linkOrvyaUsers' => true]]);
        $chat = $owner['client']->get('/auth/me')->assertOk()->json('supportChat');
        $this->assertSame($inbox['websiteToken'], $chat['websiteToken']);
        $this->assertSame($owner['user']->id, $chat['identifier']);
        $this->assertSame(hash_hmac('sha256', $owner['user']->id, $inbox['hmacSecret']), $chat['identifierHash']);
        $platform = $sa['client']->get('/auth/me')->assertOk()->json('supportChat');
        $this->assertSame($inbox['websiteToken'], $platform['websiteToken'], 'o Super Admin também carrega o chat');
        $this->assertSame(hash_hmac('sha256', $platform['identifier'], $inbox['hmacSecret']), $platform['identifierHash']);

        // O app identifica o usuário: a conversa fica ligada ao cadastro.
        $ok = $this->widget('POST', '/contact', $inbox, null, ['identifier' => $chat['identifier'], 'identifierHash' => $chat['identifierHash'], 'name' => 'Dono'])->assertOk()->json();
        $this->assertTrue($ok['visitor']['identified']);
        $sent = $this->widget('POST', '/messages', $inbox, $ok['visitor']['token'], ['text' => 'Preciso de ajuda'])->assertOk()->json();
        $conversation = $this->conversationOf($sent['visitor']['token']);
        $this->assertSame($owner['user']->id, WidgetPush::userOf($conversation), 'a resposta da equipe vira push no app do usuário');
        $reply = SupportMessage::admin()->make(['direction' => 'OUT', 'author' => 'AI', 'type' => 'text', 'body' => "Olá!\n\nPosso ajudar."]);
        $this->assertSame(['Amicus · Suporte Orvya', 'Olá! Posso ajudar.'], WidgetPush::text($reply));

        $sa['client']->put("/superadmin/support/inboxes/{$inbox['id']}", ['enabled' => false])->assertOk();
        $this->assertNull($owner['client']->get('/auth/me')->assertOk()->json('supportChat'), 'caixa desligada: sem chat');
    }

    public function test_arquivo_encerrar_nota_e_transcricao(): void
    {
        [$sa, $inbox] = $this->website();
        $token = $this->widget('POST', '/messages', $inbox, null, ['text' => 'Segue o print', 'contact' => ['email' => 'visitante-'.self::uid().'@teste.local']])->assertOk()->json('visitor.token');
        $c = $this->conversationOf($token);

        $tmp = tempnam(sys_get_temp_dir(), 'up');
        file_put_contents($tmp, base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='));
        $up = $this->call('POST', '/api/v1/widget/files', ['caption' => 'Tela'], [], ['file' => new UploadedFile($tmp, 'tela.png', null, null, true)], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_WEBSITE_TOKEN' => $inbox['websiteToken'], 'HTTP_X_WIDGET_TOKEN' => $token, 'CONTENT_TYPE' => 'multipart/form-data; boundary=x'])->assertOk()->json();
        $file = collect($up['conversation']['messages'])->firstWhere('type', 'image');
        $this->assertSame(['Tela', 'tela.png'], [$file['text'], $file['file']['name']]);
        $bytes = $this->widget('GET', "/files/{$file['id']}", $inbox, $token)->assertOk()->assertHeader('Content-Type', 'image/png');
        $this->assertStringStartsWith("\x89PNG", $bytes->getContent());
        $stored = SupportMessage::admin()->findOrFail($file['id']);
        $this->assertSame("platform/support/{$c->id}/in-{$stored->id}", $stored->media['storageKey']);

        // Encerrar pelo visitante: pede a nota (botões no widget) e a resposta grava a nota.
        $ended = $this->widget('POST', '/end', $inbox, $token, [])->assertOk()->json('conversation');
        $this->assertSame(['resolved', true], [$ended['status'], $ended['ratingRequested']]);
        $ask = collect($ended['messages'])->firstWhere('type', 'interactive');
        $this->assertSame('list', $ask['interactive']['type']);
        $this->widget('POST', '/messages', $inbox, $token, ['replyId' => 'sup:rate:9'])->assertStatus(422);
        $rated = $this->widget('POST', '/messages', $inbox, $token, ['replyId' => 'sup:rate:5'])->assertOk()->json('conversation');
        $this->assertSame(5, $rated['rating']);
        $this->assertSame(5, $c->refresh()->rating);

        // Transcrição para o e-mail informado.
        $this->widget('POST', '/transcript', $inbox, $token, [])->assertNoContent();
        $this->assertSame(1, OutboundMessage::admin()->where('template', 'support.transcript')->where('to', SupportContact::admin()->findOrFail($c->contactId)->email)->count());
    }

    public function test_frame_ancestors_dos_dominios_e_webview(): void
    {
        [$sa, $inbox] = $this->website();
        $frame = $this->call('GET', '/api/v1/widget/frame', [], [], [], ['HTTP_X_ORIGINAL_URI' => '/widget?websiteToken='.$inbox['websiteToken']])->assertNoContent();
        $this->assertSame("'self' https://orvya.net https://*.orvya.net", $frame->headers->get('X-Widget-Ancestors'));
        $sa['client']->put("/superadmin/support/inboxes/{$inbox['id']}", ['allowMobileWebview' => true])->assertOk();
        $this->assertSame('*', $this->call('GET', '/api/v1/widget/frame', [], [], [], ['HTTP_X_ORIGINAL_URI' => '/widget?websiteToken='.$inbox['websiteToken'], 'HTTP_ORIGIN' => 'null'])->headers->get('X-Widget-Ancestors'));
        $this->call('GET', '/api/v1/widget/frame', [], [], [], ['HTTP_X_ORIGINAL_URI' => '/widget?websiteToken=naoexiste-naoexiste-123'])->assertNotFound();

        // Stream do relay: só com o token interno.
        config(['orvya.realtime_token' => 'segredo-relay']);
        $token = $this->widget('POST', '/messages', $inbox, null, ['text' => 'Oi'])->assertOk()->json('visitor.token');
        $query = '?websiteToken='.$inbox['websiteToken'].'&token='.urlencode($token);
        $this->call('GET', '/api/v1/widget/stream/authorize'.$query, [], [], [], ['QUERY_STRING' => ltrim($query, '?')])->assertNotFound();
        $ok = $this->call('GET', '/api/v1/widget/stream/authorize'.$query, [], [], [], ['QUERY_STRING' => ltrim($query, '?'), 'HTTP_X_REALTIME_TOKEN' => 'segredo-relay'])->assertOk();
        $this->assertSame('widget:'.WidgetToken::parse($token), $ok->json('channel'));
    }

    public function test_fora_do_horario_responde_a_mensagem_de_ausencia_uma_vez(): void
    {
        [, $inbox] = $this->website(['settings' => ['hours' => ['enabled' => true, 'timezone' => 'America/Sao_Paulo', 'days' => []], 'awayMessage' => 'Voltamos amanhã.']]);
        $this->assertFalse($this->widget('POST', '/config', $inbox, null, [])->json('inbox.online'));
        $token = $this->widget('POST', '/messages', $inbox, null, ['text' => 'Alguém aí?'])->assertOk()->json('visitor.token');
        $c = $this->conversationOf($token);
        $this->answer(SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->firstOrFail());
        $this->widget('POST', '/messages', $inbox, $token, ['text' => 'Oi?'])->assertOk();
        $this->answer(SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->orderByDesc('seq')->firstOrFail());
        $away = SupportMessage::admin()->where('conversationId', $c->id)->where('action', 'away_reply')->pluck('body')->all();
        $this->assertSame(['Voltamos amanhã.'], $away);
    }

    public function test_whatsapp_entra_na_caixa_do_whatsapp(): void
    {
        $contact = SupportContact::admin()->create(['phone' => '55459'.random_int(10000000, 99999999)]);
        $c = app(SupportConversationsService::class)->conversation('WHATSAPP', 'wa:'.$contact->phone, $contact->id);
        $this->assertSame(app(SupportInboxesService::class)->whatsapp()->id, $c->inboxId);
    }

    /** A pessoa mencionada numa nota interna recebe o e-mail e o push no iPhone; quem escreveu, não. */
    public function test_mencao_em_nota_interna_avisa_por_email_e_push(): void
    {
        $author = $this->createSuperAdmin();
        $mentioned = $this->createSuperAdmin();
        $contact = SupportContact::admin()->create(['name' => 'Cliente Exemplo', 'phone' => '55459'.random_int(10000000, 99999999)]);
        $c = app(SupportConversationsService::class)->conversation('WHATSAPP', 'wa:'.$contact->phone, $contact->id);
        $session = Session::admin()->where('userId', $mentioned['user']->id)->firstOrFail();
        $token = bin2hex(random_bytes(32));
        PushDevice::admin()->create(['userId' => $mentioned['user']->id, 'sessionId' => $session->id, 'platform' => 'IOS', 'environment' => 'production', 'token' => $token]);
        $this->mock(ApnsClient::class, static function ($m) use ($token) {
            $m->shouldReceive('configured')->andReturnTrue();
            $m->shouldReceive('send')->once()->withArgs(static fn ($env, $to) => $to === $token)->andReturn(['status' => 200, 'reason' => null]);
        });

        $author['client']->post("/superadmin/support/conversations/{$c->id}/notes", ['text' => '@'.$mentioned['user']->name.' pode conferir o <contrato>?'])->assertSuccessful();
        $note = SupportNote::admin()->where('conversationId', $c->id)->sole();
        $this->assertSame([$mentioned['user']->id], $note->mentions);
        $this->assertSame(['emails' => 1, 'pushes' => 1], app(SupportOrganizer::class)->mentionJob(['noteId' => $note->id]));

        $mail = OutboundMessage::admin()->where('template', 'support.mention')->where('to', $mentioned['email'])->sole();
        $this->assertSame("Atendimento: {$author['user']->name} mencionou você", $mail->subject);
        $this->assertStringContainsString('pode conferir o &lt;contrato&gt;?', $mail->payload['html']);
        $this->assertStringContainsString('/superadmin/support?conversation='.$c->id, $mail->payload['html']);
        $this->assertFalse(OutboundMessage::admin()->where('template', 'support.mention')->where('to', $author['email'])->exists());
    }
}
