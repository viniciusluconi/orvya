<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\OdsignOauthAttempt;
use Tests\TestCase;

/** Cartões da Assinatura digital no Assistente: a pessoa lê tudo o que vai aos destinatários antes de autorizar. */
class CaptainAssinaturasTest extends TestCase
{
    use CaptainCartoes;

    private OdsignFake $fake;

    protected function setUp(): void
    {
        parent::setUp();
        $this->fake = new OdsignFake;
        $this->fake->install();
        $this->startCaptain();
    }

    protected function tearDown(): void
    {
        $this->stopCaptain();
        parent::tearDown();
    }

    /** Escritório conectado ao ODSign, com a Maria e um documento. */
    private function signing(): array
    {
        $t = $this->createTenantWithOwner();
        $start = $t['client']->post('/odsign/oauth/start', ['mode' => 'connect'])->assertOk();
        $t['client']->get('/odsign/oauth/callback?'.http_build_query($this->fake->authorize($start->json('authorizeUrl'))));
        $this->assertNotNull(OdsignOauthAttempt::admin()->where('tenantId', $t['tenant']->id)->first());
        $t['contact'] = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Maria Souza', 'createdById' => $t['user']->id, 'emails' => [['type' => 'PERSONAL', 'address' => 'maria@exemplo.com.br']], 'phones' => [['type' => 'MOBILE', 'number' => '(11) 98765-4321']]]);
        $t['document'] = $t['client']->upload('/documents', 'files', "%PDF-1.7\n%%EOF", 'contrato.pdf', ['description' => 'Contrato de honorários'])->assertCreated()->json('0.id');

        return $t;
    }

    public function test_cartao_de_envio_mostra_tudo_o_que_vai_aos_destinatarios(): void
    {
        $t = $this->signing();
        $message = 'Olá, Maria! '.str_repeat('Leia o contrato com atenção. ', 20).'Ao assinar, você aceita a multa de 20%.';
        $p = $this->card($t['client'], 'criar_envelope', [
            'assunto' => 'Contrato de honorários', 'mensagem' => $message, 'documentos' => ['documento:'.$t['document']],
            'destinatarios' => [[
                'contatoId' => $t['contact']->id, 'envio' => 'email', 'codigoParaAbrir' => 'sms', 'rubrica' => true, 'salvarNaAgenda' => false,
                'documentosPedidos' => [['nome' => 'RG', 'obrigatorio' => false], ['nome' => 'Comprovante', 'ajuda' => 'Dos últimos 3 meses']],
            ]],
        ]);
        $lines = self::lines($p['card']);
        // A mensagem inteira, e não só o começo.
        $this->assertSame($message, $lines['Mensagem']);
        $this->assertSame('Maria Souza · Assinatura obrigatória · E-mail (maria@exemplo.com.br) · Documento pessoal · pede CPF · rubrica · código por SMS para abrir ((11) 98765-4321) · envia: RG (opcional), Comprovante (Dos últimos 3 meses)', $lines['Destinatário 1']);
        $this->assertArrayNotHasKey('Agenda do ODSign', $lines);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $sent = OdsignEnvelope::admin()->where('tenantId', $t['tenant']->id)->sole();
        $this->assertSame(['Contrato de honorários', 'sent'], [$sent->subject, $sent->status]);

        // Com o padrão, a pessoa sabe que o destinatário vai para a agenda do ODSign.
        $lines = self::lines($this->card($t['client'], 'criar_envelope', ['assunto' => 'Outro', 'documentos' => ['documento:'.$t['document']], 'destinatarios' => [['contatoId' => $t['contact']->id]]])['card']);
        $this->assertSame(['Guarda Maria Souza nos contatos de lá', 'Sim, nos documentos do Orvya ao concluir'], [$lines['Agenda do ODSign'], $lines['Guardar o assinado']]);

        OdsignConnection::admin()->where('tenantId', $t['tenant']->id)->update(['autoArchive' => false]);
        $lines = self::lines($this->card($t['client'], 'criar_envelope', ['assunto' => 'Outro', 'documentos' => ['documento:'.$t['document']], 'destinatarios' => [['contatoId' => $t['contact']->id]]])['card']);
        $this->assertSame('Não: está desligado em Assinatura digital › Configurações', $lines['Guardar o assinado']);
    }

    public function test_destinatario_so_com_celular_recebe_pelo_whatsapp(): void
    {
        $t = $this->signing();
        $p = $this->card($t['client'], 'criar_envelope', ['assunto' => 'Contrato', 'documentos' => ['documento:'.$t['document']], 'destinatarios' => [['nome' => 'João Lima', 'celular' => '11987654321']]]);
        $this->assertStringContainsString('João Lima · Assinatura obrigatória · WhatsApp (', self::lines($p['card'])['Destinatário 1']);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $this->assertSame('sent', OdsignEnvelope::admin()->where('tenantId', $t['tenant']->id)->sole()->status);
    }

    public function test_cartao_avisa_que_o_pdf_ja_tem_assinatura_digital(): void
    {
        $t = $this->signing();
        $signed = $t['client']->upload('/documents', 'files', "%PDF-1.7\n<< /Type /Sig /ByteRange [0 840 960 240] >>\n%%EOF", 'laudo.pdf', ['description' => 'Laudo assinado'])->assertCreated()->json('0.id');
        $card = fn (array $documents) => $this->card($t['client'], 'criar_envelope', ['assunto' => 'Contrato', 'documentos' => $documents, 'destinatarios' => [['contatoId' => $t['contact']->id]]])['card'];
        $this->assertStringContainsString('Já tem assinatura digital, que não vale no documento assinado: Laudo assinado.', $card(['documento:'.$t['document'], "documento:$signed"])['warning']);
        $this->assertStringNotContainsString('assinatura digital', $card(['documento:'.$t['document']])['warning']);
    }

    public function test_acoes_do_envelope_mostram_a_situacao_e_gravam_o_confirmado(): void
    {
        $t = $this->signing();
        $draft = $this->card($t['client'], 'criar_envelope', ['assunto' => 'Contrato', 'enviar' => false, 'documentos' => ['documento:'.$t['document']], 'destinatarios' => [['contatoId' => $t['contact']->id]]]);
        $this->assertSame(['Criar rascunho de envelope', 'Guardar como rascunho'], [$draft['card']['title'], self::lines($draft['card'])['Envio']]);
        $this->answer($t['client'], $draft);
        $id = OdsignEnvelope::admin()->where('tenantId', $t['tenant']->id)->sole()->id;
        $status = static fn () => OdsignEnvelope::admin()->findOrFail($id)->status;
        $this->assertSame('created', $status());

        $p = $this->card($t['client'], 'enviar_envelope', ['id' => $id]);
        $lines = self::lines($p['card']);
        $this->assertSame(['Contrato', 'Rascunho'], [$p['card']['item'], $lines['Situação']]);
        $this->assertStringContainsString('Maria Souza', $lines['Destinatários']);
        $this->answer($t['client'], $p);
        $this->assertSame('sent', $status());

        $p = $this->card($t['client'], 'anular_envelope', ['id' => $id, 'motivo' => 'Valor errado']);
        $lines = self::lines($p['card']);
        $this->assertStringEndsWith(' -> Anulado', $lines['Situação']);
        $this->assertSame('Valor errado', $lines['Motivo']);
        // Recusado: nada muda.
        $this->answer($t['client'], $p, false);
        $this->assertSame('sent', $status());

        $this->assertStringContainsString('Informe o motivo', $this->refusal($t['client'], 'excluir_envelope', ['id' => $id]));
        $p = $this->card($t['client'], 'excluir_envelope', ['id' => $id, 'motivo' => 'Valor errado']);
        $lines = self::lines($p['card']);
        $this->assertSame('Anular e excluir envelope', $p['card']['title']);
        $this->assertStringContainsString('Maria Souza', $lines['Destinatários']);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $gone = OdsignEnvelope::admin()->findOrFail($id);
        $this->assertSame('voided', $gone->status);
        $this->assertNotNull($gone->deletedAt);

        $p = $this->card($t['client'], 'restaurar_envelope', ['id' => $id]);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $this->assertNull(OdsignEnvelope::admin()->findOrFail($id)->deletedAt);
    }
}
