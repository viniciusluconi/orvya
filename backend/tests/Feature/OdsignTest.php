<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\Document;
use App\Models\FeatureFlag;
use App\Models\Matter;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\Tenant;
use App\Models\User;
use App\Models\WebhookEvent;
use App\Modules\Odsign\OdsignWebhooksService;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use Tests\ApiClient;
use Tests\TestCase;

/**
 * Integração com o ODSign (docs/modulos/odsign.md): conexão da conta, envelopes criados pelo Orvya com todas as formas
 * de autenticação, ações (enviar, reenviar, anular), trilha, downloads, vínculos com contato e processo, arquivamento do
 * PDF assinado e webhooks com o `X-Signature`. A API do ODSign é o `OdsignFake`: nenhuma chamada sai para o ODSign.
 */
class OdsignTest extends TestCase
{
    private const SECRET = 'whsec_SegredoDoWebhookDeTeste123';

    private OdsignFake $fake;

    protected function setUp(): void
    {
        parent::setUp();
        $this->fake = new OdsignFake;
        $this->fake->install();
    }

    /** @return array{client: ApiClient, user: User, tenant: Tenant, email: string} */
    private function connected(): array
    {
        $o = $this->createTenantWithOwner();
        $o['client']->put('/odsign/connection', ['apiToken' => OdsignFake::TOKEN, 'webhookSecret' => self::SECRET])->assertOk();

        return $o;
    }

    private function contact(string $tenantId, string $name = 'Maria Souza'): Contact
    {
        return Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => $name.' '.self::uid(), 'createdById' => 'sistema', 'emails' => [['type' => 'PERSONAL', 'address' => 'maria@exemplo.com.br']]]);
    }

    private function envelopePayload(array $overrides = []): array
    {
        return array_replace([
            'subject' => 'Contrato '.self::uid().' - Prestação de serviços',
            'message' => 'Olá! Segue o contrato para assinatura.',
            'signingOrder' => false,
            'send' => true,
            'documents' => ['upload:0'],
            'recipients' => [
                ['name' => 'Maria Souza', 'email' => 'maria@exemplo.com.br', 'type' => 'signer', 'channel' => 'whatsapp', 'phone' => '11987654321', 'authMethod' => 'whatsapp', 'requireTaxId' => true],
                ['name' => 'João Lima', 'email' => 'joao@exemplo.com.br', 'type' => 'cc', 'channel' => 'email'],
            ],
        ], $overrides);
    }

    private function create(ApiClient $client, array $payload, string $file = "%PDF-1.7\n%%EOF", string $name = 'contrato.pdf'): TestResponse
    {
        return $client->upload('/odsign/envelopes', 'files', $file, $name, ['payload' => json_encode($payload)]);
    }

    private function webhook(string $url, array $body, ?string $secret = self::SECRET, ?string $event = null): TestResponse
    {
        $raw = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $path = (string) parse_url($url, PHP_URL_PATH);

        return $this->call('POST', $path, [], [], [], array_filter([
            'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_X_EVENT' => $event ?? ($body['event'] ?? ''),
            'HTTP_X_SIGNATURE' => $secret !== null ? hash_hmac('sha256', $raw, $secret) : null,
        ]), $raw);
    }

    public function test_conexao_confere_o_token_no_odsign_e_so_administrador_gerencia(): void
    {
        $o = $this->createTenantWithOwner();
        $member = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER');
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', false)->assertJsonPath('canManage', true);
        $member['client']->put('/odsign/connection', ['apiToken' => OdsignFake::TOKEN])->assertStatus(403);
        $o['client']->put('/odsign/connection', ['apiToken' => 'abc'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'apiToken');
        $o['client']->put('/odsign/connection', ['apiToken' => 'ods_TokenQueOOdsignRecusa0123456789'])->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0.path', 'apiToken');
        $this->assertSame(0, OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->count());

        $this->fake->seed();
        $res = $o['client']->put('/odsign/connection', ['apiToken' => OdsignFake::TOKEN, 'webhookSecret' => self::SECRET])->assertOk()
            ->assertJsonPath('connected', true)->assertJsonPath('status', 'ACTIVE')->assertJsonPath('tokenLast4', substr(OdsignFake::TOKEN, -4))
            ->assertJsonPath('webhookSecretConfigured', true)->assertJsonPath('accountTotal', 1);
        $this->assertStringContainsString('/api/v1/webhooks/odsign/tenant/'.$o['tenant']->id.'/', (string) $res->json('webhookUrl'));
        $this->assertStringNotContainsString(OdsignFake::TOKEN, $res->getContent());
        $this->assertStringNotContainsString(self::SECRET, $res->getContent());
        $row = OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->firstOrFail();
        $this->assertSame(OdsignFake::TOKEN, Crypto::decrypt($row->apiTokenEnc));
        $this->assertSame('Bearer '.OdsignFake::TOKEN, $this->fake->last('GET', '/envelopes')['auth']);

        // Membros veem se está conectada, sem os detalhes da conexão.
        $member['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', true)->assertJsonPath('canManage', false)->assertJsonMissingPath('webhookUrl');

        $url = $res->json('webhookUrl');
        $rotated = $o['client']->post('/odsign/connection/webhook-url')->assertOk()->json('webhookUrl');
        $this->assertNotSame($url, $rotated);
        $o['client']->post('/odsign/connection/test')->assertOk()->assertJsonPath('message', 'Conexão confirmada: o token alcança 1 envelope.');
        $o['client']->del('/odsign/connection')->assertNoContent();
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', false);
    }

    public function test_cria_e_envia_envelope_com_forma_de_envio_autenticacao_e_vinculos(): void
    {
        $o = $this->connected();
        $contact = $this->contact($o['tenant']->id);
        $payload = $this->envelopePayload(['contactId' => $contact->id, 'signingOrder' => true]);
        $payload['recipients'][0]['routingOrder'] = 1;
        $payload['recipients'][1]['routingOrder'] = 2;
        $res = $this->create($o['client'], $payload)->assertCreated()
            ->assertJsonPath('status', 'sent')->assertJsonPath('origin', 'ORVYA')->assertJsonPath('contact.id', $contact->id)
            ->assertJsonPath('signingOrder', true)->assertJsonPath('recipients.0.authMethod', 'whatsapp')->assertJsonPath('actions.resend', true);
        $sent = $this->fake->last('POST', '/envelopes');
        $this->assertSame([
            'subject' => $payload['subject'], 'message' => 'Olá! Segue o contrato para assinatura.', 'signing_order' => '1',
            'recipients[0][name]' => 'Maria Souza', 'recipients[0][email]' => 'maria@exemplo.com.br', 'recipients[0][type]' => 'signer',
            'recipients[0][channel]' => 'whatsapp', 'recipients[0][phone]' => '11987654321', 'recipients[0][routing_order]' => '1',
            'recipients[0][auth_method]' => 'whatsapp', 'recipients[0][require_tax_id]' => '1',
            'recipients[1][name]' => 'João Lima', 'recipients[1][email]' => 'joao@exemplo.com.br', 'recipients[1][type]' => 'cc',
            'recipients[1][channel]' => 'email', 'recipients[1][routing_order]' => '2', 'send' => '1',
        ], $sent['fields']);
        $this->assertSame([['name' => 'files[]', 'filename' => 'contrato.pdf', 'size' => 14]], $sent['files']);
        $envelope = OdsignEnvelope::admin()->findOrFail($res->json('id'));
        $this->assertSame([$o['tenant']->id, 'ORVYA', $o['user']->id, $contact->id], [$envelope->tenantId, $envelope->origin, $envelope->createdById, $envelope->contactId]);
        $this->assertSame('Maria Souza, João Lima', $envelope->recipientsText);

        // Rascunho (sem envio): não sai para ninguém; o envio depois usa POST /envelopes/{id}/send.
        $draft = $this->create($o['client'], $this->envelopePayload(['send' => false]))->assertCreated()->assertJsonPath('status', 'created')->assertJsonPath('actions.send', true);
        $o['client']->post('/odsign/envelopes/'.$draft->json('id').'/send')->assertOk()->assertJsonPath('status', 'sent');
        $o['client']->post('/odsign/envelopes/'.$draft->json('id').'/send')->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_VALIDATION')
            ->assertJsonPath('error.message', 'Este envelope já foi enviado.');
    }

    public function test_valida_as_regras_de_cada_forma_de_autenticacao_antes_de_chamar_o_odsign(): void
    {
        $o = $this->connected();
        $cases = [
            ['recipients.0.phone', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email', 'authMethod' => 'sms']],
            ['recipients.0.authMethod', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'sms', 'phone' => '11987654321', 'authMethod' => 'email']],
            ['recipients.0.authMethod', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email']],
            ['recipients.0.phone', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'whatsapp', 'authMethod' => 'link']],
            ['recipients.0.phone', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'sms', 'phone' => '123', 'authMethod' => 'link']],
            ['recipients.0.email', ['name' => 'Ana', 'email' => 'ana', 'channel' => 'email', 'authMethod' => 'link']],
            // O e-mail é obrigatório com envio por e-mail; com WhatsApp ou SMS é opcional, mas, se vier, precisa ser válido.
            ['recipients.0.email', ['name' => 'Ana', 'channel' => 'email', 'authMethod' => 'link']],
            ['recipients.0.email', ['name' => 'Ana', 'email' => '  ', 'channel' => 'email', 'authMethod' => 'link']],
            ['recipients.0.email', ['name' => 'Ana', 'email' => 'ana', 'channel' => 'whatsapp', 'phone' => '11987654321', 'authMethod' => 'link']],
        ];
        $before = count($this->fake->requests);
        foreach ($cases as [$path, $recipient]) {
            $res = $this->create($o['client'], $this->envelopePayload(['recipients' => [$recipient]]))->assertStatus(422);
            $this->assertContains($path, array_column($res->json('error.details.fieldErrors'), 'path'), json_encode($recipient));
        }
        $this->assertCount($before, $this->fake->requests);

        // Todas as formas aceitas pela API, inclusive o documento pessoal e a selfie; cópia e visualização não levam forma.
        $methods = ['link', 'signature', 'email', 'sms', 'whatsapp', 'document', 'selfie'];
        $recipients = array_map(static fn ($m, $i) => ['name' => "Pessoa $i", 'email' => "p$i@x.com.br", 'channel' => 'email', 'phone' => in_array($m, ['sms', 'whatsapp'], true) ? '+351912345678' : null, 'authMethod' => $m], $methods, array_keys($methods));
        $recipients[] = ['name' => 'Visualizador', 'email' => 'v@x.com.br', 'type' => 'viewer', 'channel' => 'email', 'authMethod' => 'link'];
        $this->create($o['client'], $this->envelopePayload(['recipients' => $recipients]))->assertCreated();
        $fields = $this->fake->last('POST', '/envelopes')['fields'];
        foreach ($methods as $i => $m) {
            $this->assertSame($m, $fields["recipients[$i][auth_method]"]);
        }
        $this->assertSame('+351912345678', $fields['recipients[3][phone]']);

        // Com o celular, o ODSign também manda o convite pelo WhatsApp: só segue quando a forma de envio ou de autenticação o usa.
        $this->create($o['client'], $this->envelopePayload(['recipients' => [['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email', 'phone' => '123', 'authMethod' => 'link']]]))->assertCreated();
        $this->assertArrayNotHasKey('recipients[0][phone]', $this->fake->last('POST', '/envelopes')['fields']);
        $this->assertArrayNotHasKey('recipients[7][auth_method]', $fields);

        // Sem forma de autenticação, o signatário assina pelos campos posicionados (precisa de um campo de assinatura).
        $this->create($o['client'], $this->envelopePayload(['recipients' => [['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email']], 'fields' => [
            ['recipientIndex' => 0, 'type' => 'signature', 'page' => 1, 'x' => 72, 'y' => 740],
            ['recipientIndex' => 0, 'type' => 'date_signed', 'page' => 1, 'x' => 220, 'y' => 760, 'required' => false],
        ]]))->assertCreated();
        $fields = $this->fake->last('POST', '/envelopes')['fields'];
        $this->assertSame(['signature', '72', '740', '1', '0', '0'], [$fields['fields[0][type]'], $fields['fields[0][x]'], $fields['fields[0][y]'], $fields['fields[0][page]'], $fields['fields[0][document_index]'], $fields['fields[1][required]']]);
        $this->create($o['client'], $this->envelopePayload(['fields' => [['recipientIndex' => 0, 'documentIndex' => 3, 'type' => 'signature', 'page' => 1, 'x' => 1, 'y' => 1]]]))
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'fields.0.documentIndex');
        $this->create($o['client'], $this->envelopePayload(), 'MZ', 'programa.exe')->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'documents.0');
    }

    public function test_whatsapp_e_sms_dispensam_o_email_e_a_recusa_do_odsign_volta_explicada(): void
    {
        $o = $this->connected();
        $payload = $this->envelopePayload(['recipients' => [
            ['name' => 'Maria Souza', 'email' => ' ', 'type' => 'signer', 'channel' => 'whatsapp', 'phone' => '11987654321', 'authMethod' => 'whatsapp'],
            ['name' => 'João Lima', 'type' => 'cc', 'channel' => 'sms', 'phone' => '11912345678'],
        ]]);

        // Com a API aceitando só o celular, o e-mail vazio ou ausente não segue para o ODSign.
        $this->fake->emailRequired = false;
        $this->create($o['client'], $payload)->assertCreated()->assertJsonPath('recipients.0.email', null)->assertJsonPath('recipients.1.email', null);
        $fields = $this->fake->last('POST', '/envelopes')['fields'];
        $this->assertArrayNotHasKey('recipients[0][email]', $fields);
        $this->assertArrayNotHasKey('recipients[1][email]', $fields);
        $this->assertSame(['whatsapp', '11987654321', 'sms', '11912345678'], [$fields['recipients[0][channel]'], $fields['recipients[0][phone]'], $fields['recipients[1][channel]'], $fields['recipients[1][phone]']]);

        // A API v1 de hoje ainda exige o e-mail de todos: a recusa em inglês volta explicada no campo E-mail, sem rascunho.
        $this->fake->emailRequired = true;
        $before = OdsignEnvelope::admin()->count();
        $res = $this->create($o['client'], $payload)->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_VALIDATION')
            ->assertJsonPath('error.message', 'O ODSign ainda exige o e-mail de todos os destinatários, mesmo com envio por WhatsApp ou SMS.')
            ->assertJsonPath('error.details.draftId', null);
        $this->assertSame([
            ['path' => 'recipients.0.email', 'message' => 'Informe o e-mail: o ODSign ainda o exige, mesmo com envio por WhatsApp ou SMS.'],
            ['path' => 'recipients.1.email', 'message' => 'Informe o e-mail: o ODSign ainda o exige, mesmo com envio por WhatsApp ou SMS.'],
        ], $res->json('error.details.fieldErrors'));
        $this->assertSame($before, OdsignEnvelope::admin()->count());
    }

    public function test_pendencia_no_envio_guarda_o_rascunho_com_os_vinculos(): void
    {
        $o = $this->connected();
        $this->fake->pendingOnSend = 'O limite mensal de envelopes do seu plano foi atingido.';
        $payload = $this->envelopePayload();
        $res = $this->create($o['client'], $payload)->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_VALIDATION')
            ->assertJsonPath('error.details.fieldErrors.0.path', 'envelope')->assertJsonPath('error.message', 'O limite mensal de envelopes do seu plano foi atingido.');
        $draft = OdsignEnvelope::admin()->findOrFail($res->json('error.details.draftId'));
        $this->assertSame(['created', 'ORVYA', $o['user']->id, $payload['subject']], [$draft->status, $draft->origin, $draft->createdById, $draft->subject]);
    }

    public function test_lista_espelhada_com_pastas_busca_periodo_e_contadores(): void
    {
        $o = $this->connected();
        $sign = $this->fake->seed(['subject' => 'Procuração '.self::uid(), 'recipients' => [['name' => 'Ana Prado', 'email' => 'ana@escritorio.com.br', 'status' => 'sent']]]);
        $done = $this->fake->seed(['subject' => 'Acordo '.self::uid()]);
        $this->fake->complete($done['id']);
        $old = $this->fake->seed(['subject' => 'Antigo '.self::uid(), 'status' => 'voided', 'status_label' => 'Anulado', 'updated_at' => gmdate('Y-m-d\TH:i:s+00:00', time() - 400 * 86400)]);
        $o['client']->post('/odsign/sync')->assertOk()->assertJsonPath('imported', 3);

        $o['client']->get('/odsign/envelopes')->assertOk()->assertJsonPath('total', 2);
        $o['client']->get('/odsign/envelopes?period=all')->assertOk()->assertJsonPath('total', 3);
        $o['client']->get('/odsign/envelopes?folder=action')->assertOk()->assertJsonPath('total', 1)->assertJsonPath('items.0.subject', $sign['subject'])->assertJsonPath('items.0.waitingFor', 'me');
        $o['client']->get('/odsign/envelopes?folder=completed')->assertOk()->assertJsonPath('total', 1)->assertJsonPath('items.0.progress', 100)->assertJsonPath('items.0.statusLabel', 'Concluído');
        $o['client']->get('/odsign/envelopes?period=all&folder=closed')->assertOk()->assertJsonPath('items.0.id', OdsignEnvelope::admin()->where('odsignId', $old['id'])->value('id'));
        $o['client']->get('/odsign/envelopes?q='.urlencode('acordo'))->assertOk()->assertJsonPath('total', 1);
        $o['client']->get('/odsign/envelopes?q='.$done['id'])->assertOk()->assertJsonPath('total', 1);
        $o['client']->get('/odsign/envelopes?status=completed,voided&period=all')->assertOk()->assertJsonPath('total', 2);
        $o['client']->get('/odsign/envelopes?sort=subject&dir=asc&period=all')->assertOk()->assertJsonPath('items.0.subject', $done['subject']);
        $o['client']->get('/odsign/envelopes?limit=1&period=all')->assertOk()->assertJsonPath('nextCursor', '1')->assertJsonCount(1, 'items');
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['all' => 3, 'action' => 1, 'completed' => 1, 'closed' => 1, 'drafts' => 0]);

        // Conferência incremental: só o que mudou desde a última alteração vista (com sobreposição).
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertNotNull($this->fake->last('GET', '/envelopes')['query']['from_date'] ?? null);
    }

    public function test_detalhes_conferidos_no_odsign_e_ultima_versao_quando_fora_do_ar(): void
    {
        $o = $this->connected();
        $res = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        $id = $res->json('id');
        $odsignId = $res->json('odsignId');
        $this->fake->envelopes[$odsignId]['recipients'][0]['status'] = 'delivered';
        $this->fake->envelopes[$odsignId]['status'] = 'delivered';
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('stale', false)->assertJsonPath('status', 'delivered')
            ->assertJsonPath('recipients.0.current', true)->assertJsonPath('appUrl', 'https://app.odsign.com.br/envelopes/'.$odsignId);
        // Sem resposta do ODSign nas três tentativas: mostra a última versão sincronizada, com o aviso.
        $this->fake->failNext["GET /envelopes/$odsignId"] = ['status' => 503, 'times' => 3];
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('stale', true)->assertJsonPath('status', 'delivered')
            ->assertJsonPath('staleReason', 'O ODSign não respondeu. Tente novamente em instantes.');

        // Token revogado no ODSign: 502 (não 401, que encerraria a sessão do Orvya) e conexão marcada como inválida.
        OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->update(['apiTokenEnc' => Crypto::encrypt('ods_TokenRevogadoNoOdsign000000000000')]);
        $o['client']->post("/odsign/envelopes/$id/resend")->assertStatus(502)->assertJsonPath('error.code', 'ODSIGN_UNAUTHORIZED');
        $this->assertSame('INVALID', OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->value('status'));
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('stale', true);
    }

    public function test_reenviar_anular_trilha_e_downloads_pelo_orvya(): void
    {
        $o = $this->connected();
        $res = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        $id = $res->json('id');
        $odsignId = $res->json('odsignId');
        $o['client']->post("/odsign/envelopes/$id/resend")->assertOk()->assertJsonPath('notice', 'Envelope reenviado aos destinatários.');
        $o['client']->get("/odsign/envelopes/$id/events")->assertOk()->assertJsonPath('items.1.actionLabel', 'Convite enviado')->assertJsonPath('items.1.source', 'api');
        $o['client']->get("/odsign/envelopes/$id/documents/signed")->assertStatus(404)->assertJsonPath('error.message', 'Documento ainda não concluído.');
        $o['client']->get("/odsign/envelopes/$id/documents/outro")->assertStatus(422);

        $this->fake->complete($odsignId);
        $file = $o['client']->get("/odsign/envelopes/$id/documents/signed")->assertOk()->assertHeader('Content-Type', 'application/pdf');
        $this->assertStringStartsWith('%PDF-1.7', $file->getContent());
        $this->assertStringContainsString(rawurlencode('-signed.pdf'), (string) $file->headers->get('Content-Disposition'));
        $zip = $o['client']->get("/odsign/envelopes/$id/documents/package")->assertOk()->assertHeader('Content-Type', 'application/zip');
        $this->assertSame("package-$odsignId", $zip->getContent());

        // Copiar um envelope concluído leva o documento original dele; antes da conclusão, o ODSign não libera o arquivo.
        $this->create($o['client'], $this->envelopePayload(['documents' => ["odsign:$id"]]))->assertCreated();
        $copied = $this->fake->last('POST', '/envelopes')['files'];
        $this->assertCount(1, $copied);
        $this->assertStringEndsWith('.pdf', $copied[0]['filename']);
        $pending = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $this->create($o['client'], $this->envelopePayload(['documents' => ["odsign:$pending"]]))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'documents.0');

        // Exportar CSV: a lista filtrada, com o assunto e o estado como no app.
        $csv = $o['client']->get('/odsign/envelopes/export?period=all&folder=completed')->assertOk()->assertHeader('Content-Type', 'text/csv; charset=utf-8');
        $this->assertStringContainsString('Assunto;Estado;Destinatários', $csv->getContent());
        $this->assertStringContainsString('Concluído', $csv->getContent());
        $this->assertStringNotContainsString('Em curso', $csv->getContent());
        $o['client']->post("/odsign/envelopes/$id/void", ['reason' => 'Valores revisados.'])->assertStatus(422)->assertJsonPath('error.message', 'Só é possível anular envelopes em curso.');

        $other = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $o['client']->post("/odsign/envelopes/$other/void", ['reason' => ''])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'reason');
        $o['client']->post("/odsign/envelopes/$other/void", ['reason' => 'Valores revisados; um novo contrato será enviado.'])->assertOk()
            ->assertJsonPath('status', 'voided')->assertJsonPath('voidReason', 'Valores revisados; um novo contrato será enviado.')->assertJsonPath('actions.resend', false);

        // Excluir, só no Orvya (a API do ODSign não exclui): em curso, só anulando antes; o anulado sai das listas e dos
        // contadores, e a conferência com o ODSign não traz de volta. Os demais casos estão no teste da exclusão.
        $o['client']->del("/odsign/envelopes/$pending")->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_DELETE_IN_PROGRESS');
        $before = $o['client']->get('/odsign/envelopes/counts')->json('all');
        $o['client']->del("/odsign/envelopes/$other")->assertOk()->assertJsonPath('voided', false);
        $this->assertSame($before - 1, $o['client']->get('/odsign/envelopes/counts')->json('all'));
        $this->assertNotContains($other, array_column($o['client']->get('/odsign/envelopes?period=all')->json('items'), 'id'));
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertNotContains($other, array_column($o['client']->get('/odsign/envelopes?period=all')->json('items'), 'id'));
        $this->assertTrue(AuditLog::admin()->where('action', 'odsign.envelope.delete')->where('entityId', $other)->exists());
    }

    public function test_exclui_como_o_eliminar_do_odsign_anula_antes_o_envelope_em_curso_e_restaura_pela_pasta_excluidos(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        $ids = fn (string $query = 'period=all') => array_column($o['client']->get("/odsign/envelopes?$query")->assertOk()->json('items'), 'id');
        $url = $o['client']->get('/odsign/connection')->json('webhookUrl');
        $now = static fn (int $plus = 0) => gmdate('Y-m-d\TH:i:s+00:00', time() + $plus);

        // Na pasta Excluídos, o período é o da exclusão: o envelope antigo excluído agora entra nos últimos 6 meses.
        $old = $this->fake->seed(['subject' => 'Antigo '.self::uid(), 'status' => 'expired', 'status_label' => 'Expirado', 'updated_at' => $now(-400 * 86400)]);
        $o['client']->post('/odsign/sync')->assertOk()->assertJsonPath('imported', 1);
        $oldId = OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('odsignId', $old['id'])->value('id');
        $this->assertNotContains($oldId, $ids('folder=all'));
        $o['client']->del("/odsign/envelopes/$oldId")->assertOk();
        $this->assertSame([$oldId], $ids('folder=deleted'));

        // Rascunho: sai direto, sem chamar o ODSign (lá ele continua em Rascunhos), e vai para a pasta Excluídos.
        $draft = $this->create($o['client'], $this->envelopePayload(['send' => false]))->assertCreated()->assertJsonPath('status', 'created')->assertJsonPath('actions.delete', true);
        $draftId = $draft->json('id');
        $calls = count($this->fake->requests);
        $o['client']->del("/odsign/envelopes/$draftId")->assertOk()->assertJson(['ok' => true, 'voided' => false, 'notice' => null]);
        $this->assertCount($calls, $this->fake->requests);
        $this->assertNotContains($draftId, $ids());
        $o['client']->get('/odsign/envelopes?folder=deleted')->assertOk()->assertJsonPath('total', 2)->assertJsonPath('items.0.id', $draftId)
            ->assertJsonPath('items.0.deletedBy.id', $o['user']->id)->assertJsonPath('items.0.deletedBy.name', $o['user']->name);
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['all' => 0, 'drafts' => 0, 'deleted' => 2]);
        // Os detalhes, com Restaurar, continuam abertos; as ações que mudam o envelope, não.
        $detail = $o['client']->get("/odsign/envelopes/$draftId")->assertOk()->assertJsonPath('actions.restore', true)->assertJsonPath('actions.send', false)->assertJsonPath('actions.delete', false);
        $this->assertNotNull($detail->json('deletedAt'));
        $o['client']->post("/odsign/envelopes/$draftId/send")->assertNotFound();
        $o['client']->del("/odsign/envelopes/$draftId")->assertNotFound();
        // A conferência não traz de volta enquanto nada muda no ODSign.
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertNotContains($draftId, $ids());

        // Restaurar (também o Desfazer do aviso): volta para as pastas; repetir não muda nada.
        $o['client']->post("/odsign/envelopes/$draftId/restore")->assertOk()->assertJsonPath('deletedAt', null)->assertJsonPath('actions.send', true);
        $o['client']->post("/odsign/envelopes/$draftId/restore")->assertOk();
        $this->assertContains($draftId, $ids());
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['drafts' => 1, 'deleted' => 1]);
        $this->assertSame(1, AuditLog::admin()->where('action', 'odsign.envelope.restore')->where('entityId', $draftId)->count());

        // Em curso: sem o motivo, recusa; "Anular e excluir" anula no ODSign antes de tirar do Orvya.
        $sent = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        [$sentId, $sentOdsign] = [$sent->json('id'), $sent->json('odsignId')];
        $o['client']->del("/odsign/envelopes/$sentId")->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_DELETE_IN_PROGRESS');
        $o['client']->del("/odsign/envelopes/$sentId", ['reason' => '  '])->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_DELETE_IN_PROGRESS');
        $o['client']->del("/odsign/envelopes/$sentId", ['reason' => str_repeat('a', 201)])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'reason');
        $this->assertSame('sent', $this->fake->envelopes[$sentOdsign]['status']);
        $o['client']->del("/odsign/envelopes/$sentId", ['reason' => 'Valores revisados.'])->assertOk()->assertJson(['voided' => true, 'notice' => null]);
        $this->assertSame('voided', $this->fake->envelopes[$sentOdsign]['status']);
        $this->assertSame('Valores revisados.', $this->fake->last('POST', "/envelopes/$sentOdsign/void")['fields']['reason']);
        $this->assertContains($sentId, $ids('folder=deleted'));
        $this->assertSame('voided', OdsignEnvelope::admin()->findOrFail($sentId)->status);
        // O webhook da anulação chega depois: não avisa ninguém nem traz o envelope de volta.
        $this->webhook($url, ['event' => 'envelope.voided', 'sent_at' => $now(), 'envelope' => ['id' => $sentOdsign, 'status' => 'voided'], 'recipient' => null])->assertOk();
        $this->processLast($tenantId, 'envelope.voided');
        $this->assertNotNull(OdsignEnvelope::admin()->findOrFail($sentId)->deletedAt);
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/odsign/envelopes/$sentId")->count());

        // Concluído, com aviso ainda não visto: sai do Orvya e os avisos dele contam como lidos para todos.
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $done = $this->fake->seed(['subject' => 'Acordo '.self::uid()]);
        $o['client']->post('/odsign/sync')->assertOk();
        $doneId = OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('odsignId', $done['id'])->value('id');
        $this->fake->complete($done['id']);
        $this->webhook($url, ['event' => 'envelope.completed', 'sent_at' => $now(), 'envelope' => ['id' => $done['id'], 'status' => 'completed'], 'recipient' => null])->assertOk();
        $this->processLast($tenantId, 'envelope.completed');
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 1);
        $colleague['client']->del("/odsign/envelopes/$doneId")->assertOk();
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 0);
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 0);
        $this->assertSame($colleague['user']->id, OdsignEnvelope::admin()->findOrFail($doneId)->deletedById);
        // Downloads e histórico do envelope excluído continuam, como os do envelope eliminado no ODSign.
        $o['client']->get("/odsign/envelopes/$doneId/documents/signed")->assertOk()->assertHeader('Content-Type', 'application/pdf');
        $o['client']->get("/odsign/envelopes/$doneId/events")->assertOk()->assertJsonCount(2, 'items');
        $o['client']->post("/odsign/envelopes/$doneId/archive", [])->assertNotFound();

        // Rascunho excluído e depois enviado pelo app do ODSign: volta para as pastas, porque alguém voltou a usá-lo.
        $o['client']->del("/odsign/envelopes/$draftId")->assertOk();
        $draftOdsign = $draft->json('odsignId');
        $this->fake->envelopes[$draftOdsign] = array_replace($this->fake->envelopes[$draftOdsign], ['status' => 'sent', 'status_label' => 'Em curso', 'sent_at' => $now(60), 'updated_at' => $now(60)]);
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertContains($draftId, $ids());
        $this->assertSame('sent', OdsignEnvelope::admin()->findOrFail($draftId)->status);

        // Fora da conta conectada (eliminado no ODSign ou de outra conta): os detalhes avisam e a cópia sai só do Orvya.
        $gone = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        unset($this->fake->envelopes[$gone->json('odsignId')]);
        $o['client']->get('/odsign/envelopes/'.$gone->json('id'))->assertOk()->assertJsonPath('stale', true)->assertJsonPath('missing', true);
        $o['client']->del('/odsign/envelopes/'.$gone->json('id'), ['reason' => 'Envelope de outra conta.'])->assertOk()->assertJsonPath('voided', false)
            ->assertJsonPath('notice', 'O envelope não foi encontrado na conta ODSign conectada e saiu só do Orvya, sem ser anulado.');
        $this->assertContains($gone->json('id'), $ids('folder=deleted'));
    }

    public function test_vincula_contato_e_processo_e_arquiva_o_pdf_assinado_nos_documentos(): void
    {
        $o = $this->connected();
        $contact = $this->contact($o['tenant']->id);
        $matterId = Matter::admin()->create(['tenantId' => $o['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Ação de cobrança '.self::uid(), 'responsibleId' => $o['user']->id, 'createdById' => $o['user']->id])->id;
        $res = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        $id = $res->json('id');
        $o['client']->patch("/odsign/envelopes/$id", ['contactId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'contactId');
        $o['client']->patch("/odsign/envelopes/$id", ['contactId' => $contact->id, 'matterId' => $matterId])->assertOk()
            ->assertJsonPath('contact.id', $contact->id)->assertJsonPath('matter.id', $matterId);
        $o['client']->get('/odsign/envelopes?contactId='.$contact->id)->assertOk()->assertJsonPath('total', 1);
        $o['client']->get('/odsign/envelopes?matterId='.$matterId)->assertOk()->assertJsonPath('total', 1);
        $o['client']->post("/odsign/envelopes/$id/archive")->assertStatus(409)->assertJsonPath('error.code', 'ODSIGN_NOT_COMPLETED');

        $this->fake->complete($res->json('odsignId'));
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('status', 'completed');
        $archived = $o['client']->post("/odsign/envelopes/$id/archive")->assertCreated();
        $doc = Document::admin()->findOrFail($archived->json('document.id'));
        $this->assertSame([$contact->id, $matterId, 'FILE', 'application/pdf'], [$doc->contactId, $doc->matterId, $doc->kind, $doc->mimeType]);
        $this->assertStringStartsWith('Assinado: Contrato', $doc->description);
        $o['client']->get('/documents/'.$doc->id)->assertOk();
        $o['client']->post("/odsign/envelopes/$id/archive")->assertStatus(409)->assertJsonPath('error.code', 'ODSIGN_ALREADY_ARCHIVED');
        $o['client']->patch("/odsign/envelopes/$id", ['contactId' => null])->assertOk()->assertJsonPath('contact', null);
    }

    public function test_documento_do_orvya_vai_como_arquivo_do_envelope(): void
    {
        $o = $this->connected();
        $docId = $o['client']->upload('/documents', 'files', "%PDF-1.7\nprocuracao\n%%EOF", 'procuracao.pdf', ['description' => 'Procuração'])->assertCreated()->json('0.id');
        $payload = $this->envelopePayload(['documents' => ['document:'.$docId]]);
        $o['client']->post('/odsign/envelopes', [])->assertStatus(422);
        $res = $o['client']->upload('/odsign/envelopes', 'other', 'x', 'x.pdf', ['payload' => json_encode($payload)]);
        $res->assertStatus(400);
        $this->create($o['client'], ['documents' => ['document:'.$docId, 'upload:0']] + $payload)->assertCreated();
        $files = $this->fake->last('POST', '/envelopes')['files'];
        $this->assertSame(['procuracao.pdf', 'contrato.pdf'], array_column($files, 'filename'));
        $intruder = $this->createTenantWithOwner();
        $intruder['client']->put('/odsign/connection', ['apiToken' => OdsignFake::TOKEN])->assertOk();
        $this->create($intruder['client'], ['documents' => ['document:'.$docId]] + $payload)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'documents.0');
    }

    public function test_webhook_confere_token_e_assinatura_e_processa_o_evento(): void
    {
        $o = $this->connected();
        $contact = $this->contact($o['tenant']->id);
        $res = $this->create($o['client'], $this->envelopePayload(['contactId' => $contact->id]))->assertCreated();
        $id = $res->json('id');
        $odsignId = $res->json('odsignId');
        $url = $o['client']->get('/odsign/connection')->json('webhookUrl');
        $ping = ['event' => 'test.ping', 'sent_at' => gmdate('Y-m-d\TH:i:s+00:00')];

        $this->webhook(str_replace('/tenant/'.$o['tenant']->id.'/', '/tenant/'.$o['tenant']->id.'/x', $url), $ping)->assertStatus(401)->assertJsonPath('error.code', 'WEBHOOK_UNAUTHORIZED');
        $this->webhook($url, $ping, 'whsec_outroSegredo')->assertStatus(401)->assertJsonPath('error.code', 'WEBHOOK_SIGNATURE_INVALID');
        $this->webhook($url, $ping, null)->assertStatus(401)->assertJsonPath('error.code', 'WEBHOOK_SIGNATURE_INVALID');
        $this->webhook($url, $ping)->assertOk()->assertJsonPath('received', true);
        $this->assertSame('test.ping', OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->value('lastWebhookEvent'));

        $this->fake->complete($odsignId);
        $event = ['event' => 'envelope.completed', 'sent_at' => gmdate('Y-m-d\TH:i:s+00:00'), 'envelope' => [
            'id' => $odsignId, 'subject' => 'Contrato de prestação', 'status' => 'completed', 'sent_at' => gmdate('Y-m-d\TH:i:s+00:00'),
            'completed_at' => gmdate('Y-m-d\TH:i:s+00:00'), 'final_sha256' => $this->fake->envelopes[$odsignId]['final_sha256'],
        ], 'recipient' => null];
        $this->webhook($url, $event)->assertOk()->assertJsonPath('received', true);
        $this->webhook($url, $event)->assertOk()->assertJsonPath('duplicate', true);
        // A recepção já grava o estado do corpo; o processamento em fila confere o detalhe no ODSign.
        $this->assertSame('completed', OdsignEnvelope::admin()->findOrFail($id)->status);
        $evt = WebhookEvent::admin()->where('provider', 'ODSIGN')->where('tenantId', $o['tenant']->id)->where('eventType', 'envelope.completed')->firstOrFail();
        $this->assertSame('PROCESSED', app(OdsignWebhooksService::class)->process($evt->id));
        $this->assertSame('PROCESSED', WebhookEvent::admin()->findOrFail($evt->id)->status);
        $this->assertSame('SKIPPED', app(OdsignWebhooksService::class)->process($evt->id));

        // Concluído com contato vinculado: o PDF assinado vai para os documentos do contato e quem criou é avisado.
        $envelope = OdsignEnvelope::admin()->findOrFail($id);
        $this->assertNotNull($envelope->signedDocumentId);
        $this->assertSame($contact->id, Document::admin()->findOrFail($envelope->signedDocumentId)->contactId);
        $alert = Alert::admin()->where('tenantId', $o['tenant']->id)->where('userId', $o['user']->id)->where('link', "/app/odsign/envelopes/$id")->firstOrFail();
        $this->assertStringStartsWith('Envelope concluído:', $alert->title);
        $this->assertStringContainsString('documentos do Orvya', (string) $alert->body);

        // Envelope criado direto no ODSign chega pelo webhook e entra no espelho.
        $outside = $this->fake->seed(['subject' => 'Criado no app do ODSign']);
        $this->webhook($url, ['event' => 'recipient.sent', 'sent_at' => gmdate('Y-m-d\TH:i:s+00:00'), 'envelope' => ['id' => $outside['id'], 'status' => 'sent'], 'recipient' => ['id' => 1, 'name' => 'Maria', 'status' => 'sent', 'routing_order' => 1]])->assertOk();
        $evt = WebhookEvent::admin()->where('provider', 'ODSIGN')->where('tenantId', $o['tenant']->id)->where('eventType', 'recipient.sent')->firstOrFail();
        app(OdsignWebhooksService::class)->process($evt->id);
        $this->assertSame('ODSIGN', OdsignEnvelope::admin()->where('tenantId', $o['tenant']->id)->where('odsignId', $outside['id'])->value('origin'));
    }

    /** Processa o último webhook recebido com o evento, como o job da fila faria. */
    private function processLast(string $tenantId, string $event): void
    {
        $evt = WebhookEvent::admin()->where('provider', 'ODSIGN')->where('tenantId', $tenantId)->where('eventType', $event)->orderByDesc('receivedAt')->firstOrFail();
        $this->assertSame('PROCESSED', app(OdsignWebhooksService::class)->process($evt->id));
    }

    public function test_avisa_todo_o_escritorio_uma_vez_e_conta_os_nao_vistos_ate_abrir_o_envelope(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $optedOut = $this->addMember($tenantId, 'COLLABORATOR');
        $optedOut['client']->put('/me/preferences', ['notificationPrefs' => ['inApp' => ['odsign' => false]]])->assertOk();
        $url = $o['client']->get('/odsign/connection')->json('webhookUrl');
        $now = static fn () => gmdate('Y-m-d\TH:i:s+00:00');
        $users = fn (string $id) => Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/odsign/envelopes/$id")->orderBy('userId')->pluck('userId')->all();
        $everyone = collect([$o['user']->id, $colleague['user']->id])->sort()->values()->all();

        // Criado direto no app do ODSign (sem autor no Orvya): a importação não avisa.
        $outside = $this->fake->seed(['subject' => 'Criado no app '.self::uid()]);
        $o['client']->post('/odsign/sync')->assertOk()->assertJsonPath('imported', 1);
        $id = OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('odsignId', $outside['id'])->value('id');
        $this->assertSame([], $users($id));

        // Concluído: todos os usuários ativos são avisados (menos quem desligou), uma vez, mesmo com a conferência repetindo.
        $this->fake->complete($outside['id']);
        $this->webhook($url, ['event' => 'envelope.completed', 'sent_at' => $now(), 'envelope' => ['id' => $outside['id'], 'status' => 'completed', 'completed_at' => $now()], 'recipient' => null])->assertOk();
        $this->processLast($tenantId, 'envelope.completed');
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertSame($everyone, $users($id));
        $this->assertStringStartsWith('Envelope concluído: Criado no app', Alert::admin()->where('userId', $colleague['user']->id)->where('link', "/app/odsign/envelopes/$id")->value('title'));

        // Contador do menu: não vistos de cada pessoa, até ela abrir o envelope.
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 1);
        $colleague['client']->get("/odsign/envelopes/$id")->assertOk();
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 0);
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 1);

        // Anulado pelo webhook, com o motivo no aviso.
        $created = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        $voided = $created->json('id');
        $this->fake->envelopes[$created->json('odsignId')] = array_replace($this->fake->envelopes[$created->json('odsignId')], ['status' => 'voided', 'status_label' => 'Anulado', 'void_reason' => 'Documento errado', 'voided_at' => $now(), 'updated_at' => $now()]);
        $this->webhook($url, ['event' => 'envelope.voided', 'sent_at' => $now(), 'envelope' => ['id' => $created->json('odsignId'), 'status' => 'voided'], 'recipient' => null])->assertOk();
        $this->processLast($tenantId, 'envelope.voided');
        $this->assertSame($everyone, $users($voided));
        $this->assertSame('Motivo da anulação: Documento errado', Alert::admin()->where('userId', $colleague['user']->id)->where('link', "/app/odsign/envelopes/$voided")->value('body'));

        // Expirado sem webhook: a conferência periódica vê a mudança e avisa.
        $expiring = $this->fake->seed(['subject' => 'Prazo '.self::uid()]);
        $o['client']->post('/odsign/sync')->assertOk();
        $expired = OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('odsignId', $expiring['id'])->value('id');
        $this->fake->envelopes[$expiring['id']] = array_replace($this->fake->envelopes[$expiring['id']], ['status' => 'expired', 'status_label' => 'Expirado', 'updated_at' => $now()]);
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertSame($everyone, $users($expired));
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 2);
        $this->assertSame(0, Alert::admin()->where('userId', $optedOut['user']->id)->count());
    }

    public function test_webhook_sem_segredo_cadastrado_e_escritorio_desconhecido(): void
    {
        $o = $this->createTenantWithOwner();
        $o['client']->put('/odsign/connection', ['apiToken' => OdsignFake::TOKEN])->assertOk()->assertJsonPath('webhookSecretConfigured', false);
        $url = $o['client']->get('/odsign/connection')->json('webhookUrl');
        $this->webhook($url, ['event' => 'test.ping', 'sent_at' => gmdate('c')])->assertStatus(401)->assertJsonPath('error.code', 'WEBHOOK_SECRET_MISSING');
        $this->webhook('https://x/api/v1/webhooks/odsign/tenant/inexistente/abc', ['event' => 'test.ping'])->assertOk()->assertJsonPath('ignored', true);
        $o['client']->put('/odsign/connection', ['webhookSecret' => self::SECRET])->assertOk()->assertJsonPath('webhookSecretConfigured', true);
        $this->webhook($url, ['event' => 'test.ping', 'sent_at' => gmdate('c')])->assertOk();
        $o['client']->put('/odsign/connection', ['clearWebhookSecret' => true])->assertOk()->assertJsonPath('webhookSecretConfigured', false);
    }

    public function test_isolamento_entre_escritorios_permissoes_e_funcionalidade_desligada(): void
    {
        $o = $this->connected();
        $id = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $other = $this->connected();
        $other['client']->get("/odsign/envelopes/$id")->assertStatus(404);
        $other['client']->post("/odsign/envelopes/$id/resend")->assertStatus(404);
        $other['client']->del("/odsign/envelopes/$id", ['reason' => 'Outro escritório.'])->assertStatus(404);
        $other['client']->post("/odsign/envelopes/$id/restore")->assertStatus(404);
        $other['client']->get('/odsign/envelopes')->assertOk()->assertJsonPath('total', 0);

        // Colaborador usa o módulo (envia e acompanha), mas não mexe na conexão.
        $collaborator = $this->addMember($o['tenant']->id, 'COLLABORATOR');
        $collaborator['client']->get("/odsign/envelopes/$id")->assertOk();
        $this->create($collaborator['client'], $this->envelopePayload())->assertCreated();
        $collaborator['client']->post('/odsign/connection/test')->assertStatus(403);
        $collaborator['client']->get('/odsign/envelopes?sender=mine')->assertOk()->assertJsonPath('total', 1);

        $flag = FeatureFlag::admin()->find('odsign');
        $previous = $flag?->only(['enabledGlobal', 'tenantOverrides']);
        FeatureFlag::admin()->updateOrInsert(['key' => 'odsign'], ['enabledGlobal' => true, 'tenantOverrides' => json_encode([$o['tenant']->id => false]), 'description' => 'ODSign', 'updatedAt' => Carbon::now()]);
        try {
            $o['client']->get('/odsign/envelopes')->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');
            $o['client']->get('/auth/me')->assertOk()->assertJsonPath('features.odsign', false);
            $other['client']->get('/auth/me')->assertOk()->assertJsonPath('features.odsign', true);
        } finally {
            if ($previous === null) {
                FeatureFlag::admin()->where('key', 'odsign')->delete();
            } else {
                FeatureFlag::admin()->where('key', 'odsign')->update(['enabledGlobal' => $previous['enabledGlobal'], 'tenantOverrides' => json_encode($previous['tenantOverrides'])]);
            }
        }
    }

    public function test_sem_conexao_responde_409_e_detalhe_fica_disponivel_da_ultima_sincronizacao(): void
    {
        $o = $this->createTenantWithOwner();
        $this->create($o['client'], $this->envelopePayload())->assertStatus(409)->assertJsonPath('error.code', 'ODSIGN_NOT_CONNECTED');
        $o['client']->put('/odsign/connection', ['apiToken' => OdsignFake::TOKEN])->assertOk();
        $id = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $o['client']->del('/odsign/connection')->assertNoContent();
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('stale', true)->assertJsonPath('actions.resend', false)->assertJsonPath('actions.delete', false);
        $o['client']->post("/odsign/envelopes/$id/resend")->assertStatus(409);
        // Em curso, excluir anula antes no ODSign: sem a conta, não sai do Orvya.
        $o['client']->del("/odsign/envelopes/$id", ['reason' => 'Valores revisados.'])->assertStatus(409);
        $this->assertNull(OdsignEnvelope::admin()->findOrFail($id)->deletedAt);
    }
}
