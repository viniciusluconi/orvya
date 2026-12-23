<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Support\Pagination;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\Tenant;
use App\Models\User;
use App\Models\WebhookEvent;
use App\Modules\Odsign\OdsignEnvelopesService;
use Illuminate\Testing\TestResponse;
use Tests\ApiClient;
use Tests\TestCase;

/**
 * Envelopes do ODSign no Orvya: páginas e busca da lista, visibilidade do processo restrito, vínculos que o documento
 * assinado acompanha, e o aviso e o arquivamento que não se perdem com a conexão parada. O ODSign é o `OdsignFake`.
 */
class Lote04D1EnvelopesTest extends TestCase
{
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
        $start = $o['client']->post('/odsign/oauth/start', ['mode' => 'connect'])->assertOk();
        $o['client']->get('/odsign/oauth/callback?'.http_build_query($this->fake->authorize($start->json('authorizeUrl'))));

        return $o;
    }

    /** Envelope da conta ODSign já na lista do Orvya. @return array{0: string, 1: string} id no Orvya e no ODSign */
    private function imported(array $o, array $overrides = []): array
    {
        $env = $this->fake->seed($overrides + ['subject' => 'Contrato '.self::uid()]);
        $o['client']->post('/odsign/sync')->assertOk();

        return [OdsignEnvelope::admin()->where('tenantId', $o['tenant']->id)->where('odsignId', $env['id'])->value('id'), $env['id']];
    }

    /** O envelope muda de situação no ODSign. */
    private function becomes(string $odsignId, string $status, array $extra = []): void
    {
        $now = gmdate('Y-m-d\TH:i:s+00:00');
        $this->fake->envelopes[$odsignId] = array_replace($this->fake->envelopes[$odsignId], ['status' => $status, 'status_label' => null, 'updated_at' => $now], $extra);
    }

    private function matter(array $o, array $attrs = []): Matter
    {
        return Matter::admin()->create($attrs + ['tenantId' => $o['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Ação '.self::uid(), 'responsibleId' => $o['user']->id, 'createdById' => $o['user']->id]);
    }

    private function contact(array $o): Contact
    {
        return Contact::admin()->create(['tenantId' => $o['tenant']->id, 'kind' => 'PERSON', 'name' => 'Maria '.self::uid(), 'createdById' => $o['user']->id]);
    }

    private function create(ApiClient $client, array $overrides = []): TestResponse
    {
        return $client->upload('/odsign/envelopes', 'files', "%PDF-1.7\n%%EOF", 'contrato.pdf', ['payload' => json_encode($overrides + [
            'subject' => 'Contrato '.self::uid(), 'message' => null, 'signingOrder' => false, 'send' => true, 'documents' => ['upload:0'],
            'recipients' => [['name' => 'Maria Souza', 'email' => 'maria@exemplo.com.br', 'type' => 'signer', 'channel' => 'whatsapp', 'phone' => '11987654321', 'authMethods' => ['whatsapp'], 'requireTaxId' => true]],
        ])]);
    }

    /** Evento do ODSign recebido, ainda sem processar. @return string id do evento gravado */
    private function receive(array $o, string $event, string $odsignId): string
    {
        $now = gmdate('Y-m-d\TH:i:s+00:00');
        $e = $this->fake->envelopes[$odsignId];
        $raw = (string) json_encode([
            'event' => $event, 'sent_at' => $now, 'envelope' => ['id' => $odsignId, 'status' => $e['status'], 'completed_at' => $e['completed_at']], 'recipient' => null,
            'connection' => ['id' => (int) OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->value('odsignConnectionId'), 'account_id' => 1],
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $this->call('POST', '/api/v1/webhooks/odsign', [], [], [], [
            'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_X_EVENT' => $event, 'HTTP_X_DELIVERY' => '7', 'HTTP_X_SIGNATURE' => hash_hmac('sha256', $raw, OdsignFake::EVENTS_SECRET),
        ], $raw)->assertOk();

        return WebhookEvent::admin()->where('provider', 'ODSIGN')->where('tenantId', $o['tenant']->id)->where('eventType', $event)->orderByDesc('receivedAt')->value('id');
    }

    private function sync(array $o, bool $full = false): array
    {
        return Ctx::runAsTenant($o['tenant']->id, static fn () => app(OdsignEnvelopesService::class)->sync($full));
    }

    private static function envelope(string $id): OdsignEnvelope
    {
        return OdsignEnvelope::admin()->findOrFail($id);
    }

    /** @return list<string> quem recebeu aviso do envelope */
    private static function noticed(string $id): array
    {
        return Alert::admin()->where('link', "/app/odsign/envelopes/$id")->orderBy('userId')->pluck('userId')->all();
    }

    public function test_pagina_da_lista_pelo_cursor_da_tela_e_pelo_numero(): void
    {
        $o = $this->connected();
        foreach (range(1, 5) as $n) {
            $this->fake->seed(['subject' => "Envelope $n"]);
        }
        $o['client']->post('/odsign/sync')->assertOk()->assertJsonPath('imported', 5);
        $page = fn (string $cursor) => array_column($o['client']->get("/odsign/envelopes?period=all&sort=subject&dir=asc&limit=2$cursor")->assertOk()->json('items'), 'subject');
        $this->assertSame(['Envelope 1', 'Envelope 2'], $page(''));
        // A tela manda o cursor das outras listas; os aplicativos e o "Selecionar todos", o número que o servidor devolve.
        $this->assertSame(['Envelope 3', 'Envelope 4'], $page('&cursor='.Pagination::encodeCursor(2)));
        $this->assertSame(['Envelope 5'], $page('&cursor='.Pagination::encodeCursor(4)));
        $this->assertSame(['Envelope 3', 'Envelope 4'], $page('&cursor=2'));
        $o['client']->get('/odsign/envelopes?period=all&limit=2&cursor=2')->assertOk()->assertJsonPath('nextCursor', '4');
    }

    public function test_vinculo_do_envelope_concluido_leva_o_documento_assinado(): void
    {
        $o = $this->connected();
        $colleague = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER');
        [$id, $odsignId] = $this->imported($o);
        $this->fake->complete($odsignId);
        $o['client']->get("/odsign/envelopes/$id")->assertOk();
        $docId = self::envelope($id)->signedDocumentId;
        $this->assertNotNull($docId);
        $colleague['client']->get("/documents/$docId")->assertOk();
        $doc = fn () => Document::admin()->findOrFail($docId);
        $link = fn (array $body) => $o['client']->patch("/odsign/envelopes/$id", $body)->assertOk();

        // Vincular: o PDF vai para o contato e o processo e segue o acesso dele.
        $private = $this->matter($o, ['visibility' => 'PRIVATE']);
        $contact = $this->contact($o);
        $link(['matterId' => $private->id, 'contactId' => $contact->id]);
        $this->assertSame([$private->id, $contact->id], [$doc()->matterId, $doc()->contactId]);
        $colleague['client']->get("/documents/$docId")->assertNotFound();
        $log = AuditLog::admin()->where('entity', 'Document')->where('entityId', $docId)->where('action', 'document.update')->firstOrFail();
        $this->assertSame([['matterId' => null, 'contactId' => null], ['matterId' => $private->id, 'contactId' => $contact->id]], [array_replace(['matterId' => 0, 'contactId' => 0], $log->before), array_replace(['matterId' => 0, 'contactId' => 0], $log->after)]);

        // Trocar e tirar.
        $other = $this->matter($o);
        $link(['matterId' => $other->id]);
        $this->assertSame([$other->id, $contact->id], [$doc()->matterId, $doc()->contactId]);
        $link(['contactId' => null]);
        $this->assertSame([$other->id, null], [$doc()->matterId, $doc()->contactId]);

        // Quem mudou o vínculo em Documentos fica com ele; o contato, que ninguém mudou, continua acompanhando.
        $chosen = $this->matter($o);
        $o['client']->put("/documents/$docId", ['matterId' => $chosen->id])->assertOk();
        $link(['matterId' => $private->id, 'contactId' => $contact->id]);
        $this->assertSame([$chosen->id, $contact->id], [$doc()->matterId, $doc()->contactId]);

        // Documento excluído não volta nem muda.
        $o['client']->del("/documents/$docId")->assertNoContent();
        $link(['contactId' => null]);
        $this->assertNotNull($doc()->deletedAt);
        $this->assertSame($contact->id, $doc()->contactId);
    }

    public function test_documento_solto_pela_exclusao_do_processo_acompanha_o_novo_vinculo(): void
    {
        $o = $this->connected();
        [$id, $odsignId] = $this->imported($o);
        $old = $this->matter($o, ['visibility' => 'PRIVATE']);
        $o['client']->patch("/odsign/envelopes/$id", ['matterId' => $old->id])->assertOk();
        $this->fake->complete($odsignId);
        $o['client']->get("/odsign/envelopes/$id")->assertOk();
        $docId = self::envelope($id)->signedDocumentId;
        $this->assertSame($old->id, Document::admin()->findOrFail($docId)->matterId);
        $o['client']->del("/matters/{$old->id}")->assertSuccessful();
        $this->assertNull(Document::admin()->findOrFail($docId)->matterId);
        $new = $this->matter($o);
        $o['client']->patch("/odsign/envelopes/$id", ['matterId' => $new->id])->assertOk();
        $this->assertSame($new->id, Document::admin()->findOrFail($docId)->matterId);
    }
}
