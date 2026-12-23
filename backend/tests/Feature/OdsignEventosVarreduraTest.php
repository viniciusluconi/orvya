<?php

namespace Tests\Feature;

use App\Models\Alert;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\OdsignOauthAttempt;
use App\Models\WebhookEvent;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Odsign\OdsignWebhooksService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Eventos do ODSign na tabela dos webhooks de cobrança: a varredura e o reprocessamento do Super Admin os entregam ao
 * tratador do ODSign, e não ao das cobranças do escritório (que os ignorava, sem arquivar o PDF nem avisar).
 */
class OdsignEventosVarreduraTest extends TestCase
{
    private OdsignFake $fake;

    protected function setUp(): void
    {
        parent::setUp();
        $this->fake = new OdsignFake;
        $this->fake->install();
    }

    /** Envelope enviado e concluído no ODSign, com o evento gravado e ainda não processado. @return array{0: array<string, mixed>, 1: string, 2: string} */
    private function pendingEvent(): array
    {
        $o = $this->createTenantWithOwner();
        $start = $o['client']->post('/odsign/oauth/start', ['mode' => 'connect'])->assertOk();
        $o['client']->get('/odsign/oauth/callback?'.http_build_query($this->fake->authorize($start->json('authorizeUrl'))));
        $this->assertNotNull(OdsignOauthAttempt::admin()->where('tenantId', $o['tenant']->id)->first());
        $env = $this->fake->seed(['subject' => 'Contrato '.self::uid()]);
        $o['client']->post('/odsign/sync')->assertOk();
        $id = OdsignEnvelope::admin()->where('tenantId', $o['tenant']->id)->where('odsignId', $env['id'])->value('id');
        $this->fake->complete($env['id']);
        $now = gmdate('Y-m-d\TH:i:s+00:00');
        $raw = (string) json_encode([
            'event' => 'envelope.completed', 'sent_at' => $now, 'envelope' => ['id' => $env['id'], 'status' => 'completed', 'completed_at' => $now], 'recipient' => null,
            'connection' => ['id' => (int) OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->value('odsignConnectionId'), 'account_id' => 1],
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $this->call('POST', '/api/v1/webhooks/odsign', [], [], [], [
            'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_X_EVENT' => 'envelope.completed', 'HTTP_X_DELIVERY' => '7',
            'HTTP_X_SIGNATURE' => hash_hmac('sha256', $raw, OdsignFake::EVENTS_SECRET),
        ], $raw)->assertOk();
        $event = WebhookEvent::admin()->where('provider', 'ODSIGN')->where('tenantId', $o['tenant']->id)->where('eventType', 'envelope.completed')->firstOrFail();

        return [$o, $id, $event->id];
    }

    private function assertHandled(array $o, string $envelopeId, string $eventId): void
    {
        $this->assertSame('PROCESSED', WebhookEvent::admin()->findOrFail($eventId)->status);
        $this->assertNotNull(OdsignEnvelope::admin()->findOrFail($envelopeId)->signedDocumentId);
        $this->assertSame(1, Alert::admin()->where('tenantId', $o['tenant']->id)->where('link', "/app/odsign/envelopes/$envelopeId")->count());
    }

    public function test_varredura_entrega_ao_odsign_o_evento_atrasado(): void
    {
        [$o, $envelopeId, $eventId] = $this->pendingEvent();
        WebhookEvent::admin()->where('id', $eventId)->update(['receivedAt' => Carbon::now()->subMinutes(3)]);
        app(WebhooksService::class)->sweep();
        $this->assertHandled($o, $envelopeId, $eventId);
        // O job que ainda estava na fila não repete o que a varredura já fez.
        $this->assertSame('SKIPPED', app(OdsignWebhooksService::class)->process($eventId));
        $this->assertHandled($o, $envelopeId, $eventId);
    }

    public function test_reprocessar_no_super_admin_trata_o_evento_que_falhou(): void
    {
        [$o, $envelopeId, $eventId] = $this->pendingEvent();
        WebhookEvent::admin()->where('id', $eventId)->update(['status' => 'FAILED', 'attempts' => 6, 'error' => 'fora do ar']);
        $this->assertSame('PROCESSED', app(WebhooksService::class)->reprocess($eventId)['status']);
        $this->assertHandled($o, $envelopeId, $eventId);
    }
}
