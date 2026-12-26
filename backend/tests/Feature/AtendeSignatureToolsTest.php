<?php

namespace Tests\Feature;

use App\Models\Matter;
use App\Models\OdsignEnvelope;

/** Documentos para assinatura pelo atendimento, com o ODSign em memória (OdsignFake). */
class AtendeSignatureToolsTest extends AtendeTestCase
{
    public function test_consulta_reenvia_e_anula(): void
    {
        $fake = new OdsignFake;
        $fake->install();
        $o = $this->createTenantWithOwner();
        $start = $o['client']->post('/odsign/oauth/start', ['mode' => 'connect'])->assertOk();
        $o['client']->get('/odsign/oauth/callback?'.http_build_query($fake->authorize($start->json('authorizeUrl'))));
        $subject = 'Contrato '.self::uid();
        $id = $o['client']->upload('/odsign/envelopes', 'files', "%PDF-1.7\n%%EOF", 'contrato.pdf', ['payload' => json_encode([
            'subject' => $subject, 'message' => 'Segue.', 'signingOrder' => false, 'send' => true, 'documents' => ['upload:0'],
            'recipients' => [['name' => 'Maria Souza', 'email' => 'maria@exemplo.com.br', 'type' => 'signer', 'channel' => 'whatsapp', 'phone' => '11987654321', 'authMethods' => ['whatsapp']]],
        ])])->assertSuccessful()->json('id');
        $talk = $this->signedIn($o['user']->id);

        $this->assertSame([$id], array_column($this->ok('orvya_buscar_documentos_assinatura', ['busca' => $subject], $talk)['documentos'], 'id'));
        $view = $this->ok('orvya_ver_documento_assinatura', ['documento_id' => $id], $talk);
        $this->assertSame('Maria Souza', $view['quem_assina'][0]['nome']);
        $this->assertStringNotContainsString('987654321', json_encode($view));
        $this->assertTrue($this->ok('orvya_reenviar_convite_assinatura', ['documento_id' => $id], $talk)['feito']);
        $this->assertStringContainsString('15 minutos', $this->refused('orvya_reenviar_convite_assinatura', ['documento_id' => $id], $this->next($talk)));

        $this->refused('orvya_ver_documento_assinatura', ['documento_id' => $id], $this->signedIn($this->createTenantWithOwner()['user']->id));
        $secret = Matter::admin()->create(['tenantId' => $o['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Reservado', 'judicialSecrecy' => true, 'responsibleId' => $o['user']->id, 'createdById' => $o['user']->id]);
        OdsignEnvelope::admin()->where('id', $id)->update(['matterId' => $secret->id]);
        $this->assertStringContainsString('segredo de justiça', $this->refused('orvya_anular_documento_assinatura', ['documento_id' => $id, 'motivo' => 'Erro'], $talk));
        OdsignEnvelope::admin()->where('id', $id)->update(['matterId' => null]);

        $this->confirmed('orvya_anular_documento_assinatura', ['documento_id' => $id, 'motivo' => 'Dados errados'], $talk);
        $this->assertSame('voided', OdsignEnvelope::admin()->find($id)->status);
        $this->assertStringContainsString('em curso', $this->refused('orvya_anular_documento_assinatura', ['documento_id' => $id, 'motivo' => 'x'], $talk));
    }
}
