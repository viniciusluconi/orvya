<?php

namespace Tests\Feature;

use Illuminate\Testing\TestResponse;
use Tests\ApiClient;
use Tests\TestCase;

/** Envio do envelope ao ODSign: o que a pessoa lê quando a criação falha (repetir pode duplicar o contrato). */
class Lote04D2EnvioTest extends TestCase
{
    private OdsignFake $fake;

    protected function setUp(): void
    {
        parent::setUp();
        $this->fake = new OdsignFake;
        $this->fake->install();
    }

    private function connected(): ApiClient
    {
        $o = $this->createTenantWithOwner();
        $start = $o['client']->post('/odsign/oauth/start', ['mode' => 'connect'])->assertOk();
        $o['client']->get('/odsign/oauth/callback?'.http_build_query($this->fake->authorize($start->json('authorizeUrl'))));

        return $o['client'];
    }

    private function create(ApiClient $client): TestResponse
    {
        return $client->upload('/odsign/envelopes', 'files', "%PDF-1.7\n%%EOF", 'contrato.pdf', ['payload' => json_encode([
            'subject' => 'Contrato '.self::uid(), 'message' => null, 'signingOrder' => false, 'send' => true, 'documents' => ['upload:0'],
            'recipients' => [['name' => 'Maria Souza', 'email' => 'maria@exemplo.com.br', 'type' => 'signer', 'channel' => 'email', 'authMethods' => ['link']]],
        ])]);
    }

    public function test_criacao_de_resultado_incerto_manda_conferir_a_lista_antes_de_repetir(): void
    {
        $client = $this->connected();
        foreach ([500, 502, 503, 504, 408] as $status) {
            $this->fake->failNext['POST /envelopes'] = ['status' => $status, 'body' => ['message' => 'Server Error']];
            $res = $this->create($client)->assertStatus(504)->assertJsonPath('error.code', 'ODSIGN_TIMEOUT');
            $this->assertStringContainsString('pode ter sido criado: atualize a lista antes de enviar de novo', $res->json('error.message'), (string) $status);
        }
        // Sucesso sem os dados do envelope: a criação provavelmente aconteceu.
        foreach ([[200, '<html>ok</html>'], [201, ''], [202, ['message' => 'Accepted']], [201, ['data' => ['subject' => 'Contrato']]]] as [$status, $body]) {
            $this->fake->failNext['POST /envelopes'] = ['status' => $status, 'body' => $body];
            $res = $this->create($client)->assertStatus(504)->assertJsonPath('error.code', 'ODSIGN_TIMEOUT');
            $this->assertStringContainsString('pode ter sido criado: atualize a lista antes de enviar de novo', $res->json('error.message'), (string) $status);
        }
        $this->create($client)->assertCreated();
    }

    public function test_criacao_recusada_diz_que_foi_recusada_e_nao_manda_repetir(): void
    {
        $client = $this->connected();
        foreach ([400, 409, 415] as $status) {
            $this->fake->failNext['POST /envelopes'] = ['status' => $status, 'body' => ['message' => 'O arquivo está protegido por senha.']];
            $this->create($client)->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_REJECTED')
                ->assertJsonPath('error.message', 'O ODSign recusou o envio: O arquivo está protegido por senha.');
        }
        // Sem explicação do ODSign (a resposta pode ser uma página do servidor deles).
        $this->fake->failNext['POST /envelopes'] = ['status' => 400, 'body' => '<html>400 Bad Request</html>'];
        $this->create($client)->assertStatus(422)
            ->assertJsonPath('error.message', 'O ODSign recusou o envio. Confira os documentos e os destinatários antes de enviar de novo.');

        $this->fake->failNext['POST /envelopes'] = ['status' => 413, 'body' => '<html>413 Request Entity Too Large</html>'];
        $this->create($client)->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_REJECTED')
            ->assertJsonPath('error.message', 'O ODSign recusou o envio porque os arquivos são grandes demais. Reduza os arquivos ou divida-os em mais de um envelope.')
            ->assertJsonPath('error.details.fieldErrors.0.path', 'documents');
    }

    public function test_as_outras_acoes_continuam_podendo_ser_repetidas(): void
    {
        $client = $this->connected();
        $envelope = $this->create($client)->assertCreated();
        $this->fake->failNext['POST /envelopes/'.$envelope->json('odsignId').'/resend'] = ['status' => 502];
        $client->post('/odsign/envelopes/'.$envelope->json('id').'/resend')->assertStatus(502)->assertJsonPath('error.code', 'ODSIGN_UNAVAILABLE');
        $client->post('/odsign/envelopes/'.$envelope->json('id').'/resend')->assertOk();
    }
}
