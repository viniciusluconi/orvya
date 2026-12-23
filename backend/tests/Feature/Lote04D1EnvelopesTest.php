<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Context\RequestCtx;
use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Support\Pagination;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Models\WebhookEvent;
use App\Modules\Documents\DocumentsService;
use App\Modules\Odsign\OdsignEnvelopesService;
use App\Modules\Odsign\OdsignWebhooksService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;
use Tests\ApiClient;
use Tests\TestCase;
use Throwable;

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
        $this->sync($o, true);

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

    public function test_envelope_segue_a_visibilidade_do_processo(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        $colleague = $this->addMember($tenantId, 'COLLABORATOR');
        $teammate = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Equipe do caso']);
        TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $teammate['user']->id]);
        $matter = $this->matter($o, ['visibility' => 'TEAM', 'teamId' => $team->id]);
        [$id, $odsignId] = $this->imported($o, ['subject' => 'Acordo reservado']);
        [$open] = $this->imported($o, ['subject' => 'Contrato comum']);
        $o['client']->patch("/odsign/envelopes/$id", ['matterId' => $matter->id])->assertOk();

        // Leitura: lista, pastas, exportação, detalhes, trilha e arquivos.
        $subjects = static fn (ApiClient $c, string $q = '') => collect($c->get("/odsign/envelopes?period=all$q")->assertOk()->json('items'))->pluck('subject')->sort()->values()->all();
        $this->assertSame(['Contrato comum'], $subjects($colleague['client']));
        $this->assertSame([], $subjects($colleague['client'], '&matterId='.$matter->id));
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['all' => 1, 'progress' => 1]);
        $this->assertStringNotContainsString('Acordo reservado', (string) $colleague['client']->get('/odsign/envelopes/export?period=all')->assertOk()->getContent());
        $colleague['client']->get("/odsign/envelopes/$open")->assertOk();
        $colleague['client']->get("/odsign/envelopes/$id")->assertNotFound();
        $colleague['client']->get("/odsign/envelopes/$id/events")->assertNotFound();
        foreach ([$o, $teammate] as $who) {
            $this->assertSame(['Acordo reservado', 'Contrato comum'], $subjects($who['client']));
            $who['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['all' => 2]);
            $who['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('matterRestricted', false);
        }

        // Ações.
        $colleague['client']->patch("/odsign/envelopes/$id", ['matterId' => null])->assertNotFound();
        foreach (['send' => [], 'resend' => [], 'void' => ['reason' => 'Motivo.'], 'restore' => []] as $action => $body) {
            $colleague['client']->post("/odsign/envelopes/$id/$action", $body)->assertNotFound();
        }
        $colleague['client']->del("/odsign/envelopes/$id", ['reason' => 'Motivo.'])->assertNotFound();
        $this->assertSame([$matter->id, null, 'sent'], [self::envelope($id)->matterId, self::envelope($id)->deletedAt, $this->fake->envelopes[$odsignId]['status']]);

        // Concluído: o arquivo e a cópia do original também.
        $this->fake->complete($odsignId);
        $o['client']->get("/odsign/envelopes/$id")->assertOk();
        $colleague['client']->get("/odsign/envelopes/$id/documents/signed")->assertNotFound();
        $teammate['client']->get("/odsign/envelopes/$id/documents/signed")->assertOk();
        $this->create($colleague['client'], ['documents' => ["odsign:$id"]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'documents.0');

        // Processo na lixeira: o envelope segue com quem via o processo, e o excluído também.
        $matter->update(['deletedAt' => Carbon::now()]);
        $this->assertSame(['Contrato comum'], $subjects($colleague['client']));
        $teammate['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('matterRestricted', true)->assertJsonPath('matter', null);
        $o['client']->del("/odsign/envelopes/$id")->assertOk();
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['deleted' => 0]);
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['deleted' => 1]);
    }

    public function test_avisos_do_envelope_so_para_quem_ve_o_processo(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $teammate = $this->addMember($tenantId, 'COLLABORATOR');
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Equipe do caso']);
        TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $teammate['user']->id]);
        $viewers = collect([$o['user']->id, $teammate['user']->id])->sort()->values()->all();
        $matter = $this->matter($o, ['visibility' => 'PRIVATE', 'responsibleId' => null, 'responsibleTeamId' => $team->id]);

        // Recusado, pelo evento em fila (sem pessoa no contexto).
        [$id, $odsignId] = $this->imported($o, ['subject' => 'Acordo reservado']);
        $o['client']->patch("/odsign/envelopes/$id", ['matterId' => $matter->id])->assertOk();
        $this->becomes($odsignId, 'declined');
        $this->assertSame('PROCESSED', app(OdsignWebhooksService::class)->process($this->receive($o, 'envelope.declined', $odsignId)));
        $this->assertSame($viewers, self::noticed($id));

        // Anulado, visto pela conferência, com o processo na lixeira.
        [$second, $secondOdsign] = $this->imported($o);
        $o['client']->patch("/odsign/envelopes/$second", ['matterId' => $matter->id])->assertOk();
        $matter->update(['deletedAt' => Carbon::now()]);
        $this->becomes($secondOdsign, 'voided');
        $this->sync($o);
        $this->assertSame($viewers, self::noticed($second));
        $matter->update(['deletedAt' => null]);

        // "Visualizou o envelope" a quem enviou e perdeu o acesso ao processo.
        $created = $this->create($colleague['client'])->assertCreated();
        $o['client']->patch('/odsign/envelopes/'.$created->json('id'), ['matterId' => $matter->id])->assertOk();
        $this->fake->envelopes[$created->json('odsignId')]['recipients'][0]['status'] = 'delivered';
        $o['client']->get('/odsign/envelopes/'.$created->json('id'))->assertOk();
        $this->assertSame([], self::noticed($created->json('id')));

        // Avisado antes do vínculo: o aviso e o contador do menu acompanham o processo do envelope.
        [$late, $lateOdsign] = $this->imported($o, ['subject' => 'Contrato aberto']);
        $this->becomes($lateOdsign, 'expired');
        $this->sync($o);
        $this->assertContains($colleague['user']->id, self::noticed($late));
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 1);
        $o['client']->patch("/odsign/envelopes/$late", ['matterId' => $matter->id])->assertOk();
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 0);
        $this->assertStringNotContainsString('Contrato aberto', (string) $colleague['client']->get('/alerts')->assertOk()->getContent());
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 3);
        $o['client']->patch("/odsign/envelopes/$late", ['matterId' => null])->assertOk();
        $this->assertStringContainsString('Contrato aberto', (string) $colleague['client']->get('/alerts')->assertOk()->getContent());
    }

    public function test_situacao_final_recebida_com_a_conexao_parada_avisa_quando_ela_volta(): void
    {
        foreach (['conta parada' => 'FAILED', 'reconectar' => 'IGNORED'] as $case => $outcome) {
            foreach (['completed' => 'Envelope concluído:', 'declined' => 'Envelope recusado:'] as $status => $title) {
                $o = $this->connected();
                [$id, $odsignId] = $this->imported($o);
                $status === 'completed' ? $this->fake->complete($odsignId) : $this->becomes($odsignId, $status);
                if ($case === 'conta parada') {
                    $this->fake->accountStopped = 'inactive';
                } else {
                    OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->update(['status' => 'RECONNECT_REQUIRED']);
                }
                $event = $this->receive($o, "envelope.$status", $odsignId);
                for ($attempt = 0; $attempt < OdsignWebhooksService::MAX_ATTEMPTS; $attempt++) {
                    try {
                        app(OdsignWebhooksService::class)->process($event);
                    } catch (Throwable) {
                        // A fila repetiria.
                    }
                }
                $this->assertSame($outcome, WebhookEvent::admin()->findOrFail($event)->status);
                $this->assertSame('sent', self::envelope($id)->status, 'sem a conferência, a situação final ainda não vale');

                $this->fake->accountStopped = null;
                OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->update(['status' => 'ACTIVE']);
                $this->sync($o);
                $this->sync($o, true);
                $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('status', $status);
                $alerts = Alert::admin()->where('link', "/app/odsign/envelopes/$id")->pluck('title')->all();
                $this->assertCount(1, $alerts, "$case, $status");
                $this->assertStringStartsWith($title, $alerts[0]);
                $this->assertSame($status === 'completed', self::envelope($id)->signedDocumentId !== null);
            }
        }
    }

    public function test_situacao_final_descoberta_ao_copiar_o_envelope_tambem_avisa(): void
    {
        $o = $this->connected();
        // Copiar os arquivos de um envelope que o Orvya ainda não sabia concluído.
        [$id, $odsignId] = $this->imported($o);
        $this->fake->complete($odsignId);
        $this->create($o['client'], ['documents' => ["odsign:$id"]])->assertCreated();
        $this->assertSame([$o['user']->id], self::noticed($id));
        $this->assertNotNull(self::envelope($id)->signedDocumentId);
    }

    public function test_documento_assinado_guardado_uma_vez_so_com_abertura_durante_a_conclusao(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        [$id, $odsignId] = $this->imported($o);
        $contact = $this->contact($o);
        $before = (int) Tenant::admin()->findOrFail($tenantId)->storageUsedBytes;
        $this->fake->complete($odsignId);
        // Alguém abre o envelope, e outra pessoa o vincula, enquanto a conclusão grava o arquivo.
        $storage = new class($this->app->make(SettingsService::class)) extends StorageService
        {
            /** @var callable|null */
            public $meanwhile = null;

            public function put(string $key, string $body, string $contentType = 'application/octet-stream', ?array $to = null): array
            {
                [$run, $this->meanwhile] = [$this->meanwhile, null];
                $run && $run();

                return parent::put($key, $body, $contentType, $to);
            }
        };
        $this->app->instance(StorageService::class, $storage);
        $storage->meanwhile = static function () use ($o, $id, $contact) {
            $ctx = new RequestCtx('colega');
            [$ctx->tenantId, $ctx->userId, $ctx->member] = [$o['tenant']->id, $o['user']->id, new MemberCtx($o['user']->id, 'COORDINATOR', true, true, true, [])];
            Ctx::run($ctx, static fn () => app(OdsignEnvelopesService::class)->get($id));
            OdsignEnvelope::query()->where('id', $id)->update(['contactId' => $contact->id]);
        };
        $this->assertSame('PROCESSED', app(OdsignWebhooksService::class)->process($this->receive($o, 'envelope.completed', $odsignId)));

        $docs = Document::admin()->where('tenantId', $tenantId)->get();
        $this->assertCount(1, $docs);
        $this->assertSame($docs[0]->id, self::envelope($id)->signedDocumentId);
        $this->assertSame((int) $docs[0]->sizeBytes, (int) Tenant::admin()->findOrFail($tenantId)->storageUsedBytes - $before);
        // Fica na auditoria, uma vez.
        $this->assertSame([$docs[0]->id], AuditLog::admin()->where('tenantId', $tenantId)->where('action', 'document.create')->pluck('entityId')->all());
        $this->assertSame(1, count(self::noticed($id)));
    }

    public function test_vinculo_feito_durante_o_arquivamento_vale_para_o_documento(): void
    {
        $o = $this->connected();
        [$id, $odsignId] = $this->imported($o);
        $contact = $this->contact($o);
        $this->fake->complete($odsignId);
        $storage = new class($this->app->make(SettingsService::class)) extends StorageService
        {
            public string $envelopeId = '';

            public string $contactId = '';

            public function put(string $key, string $body, string $contentType = 'application/octet-stream', ?array $to = null): array
            {
                OdsignEnvelope::admin()->where('id', $this->envelopeId)->update(['contactId' => $this->contactId]);

                return parent::put($key, $body, $contentType, $to);
            }
        };
        [$storage->envelopeId, $storage->contactId] = [$id, $contact->id];
        $this->app->instance(StorageService::class, $storage);
        $this->sync($o);
        $this->assertSame($contact->id, Document::admin()->findOrFail(self::envelope($id)->signedDocumentId)->contactId);
    }

    public function test_documento_assinado_de_quem_saiu_do_escritorio_fica_com_quem_continua(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        $archived = function (string $id, string $odsignId) use ($o): ?string {
            $this->fake->complete($odsignId);
            app(OdsignWebhooksService::class)->process($this->receive($o, 'envelope.completed', $odsignId));
            $this->assertStringContainsString('foi guardado', (string) Alert::admin()->where('link', "/app/odsign/envelopes/$id")->value('body'));

            return Document::admin()->findOrFail(self::envelope($id)->signedDocumentId)->responsibleId;
        };
        // Quem enviou continua: o documento é dele. Desativado ou fora do escritório: do titular.
        $sender = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $ids = array_map(fn () => $this->create($sender['client'])->assertCreated()->json(), [1, 2, 3]);
        $this->assertSame($sender['user']->id, $archived($ids[0]['id'], $ids[0]['odsignId']));
        Membership::admin()->where('tenantId', $tenantId)->where('userId', $sender['user']->id)->update(['status' => 'INACTIVE']);
        $this->assertSame($o['user']->id, $archived($ids[1]['id'], $ids[1]['odsignId']));
        $gone = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        OdsignEnvelope::admin()->where('id', $ids[2]['id'])->update(['createdById' => $gone['user']->id]);
        TaskList::admin()->where('tenantId', $tenantId)->where('ownerId', $gone['user']->id)->delete();
        Membership::admin()->where('tenantId', $tenantId)->where('userId', $gone['user']->id)->delete();
        $this->assertSame($o['user']->id, $archived($ids[2]['id'], $ids[2]['odsignId']));

        // Criado no ODSign, com a conta conectada por quem já saiu.
        OdsignConnection::admin()->where('tenantId', $tenantId)->update(['createdById' => $gone['user']->id]);
        [$id, $odsignId] = $this->imported($o);
        $this->assertSame($o['user']->id, $archived($id, $odsignId));
    }

    public function test_conferencia_retoma_o_documento_assinado_que_nao_foi_guardado(): void
    {
        $o = $this->connected();
        [$id, $odsignId] = $this->imported($o);
        [$old] = $this->imported($o, ['status' => 'completed', 'completed_at' => '2026-12-01T10:00:00+00:00', 'updated_at' => '2026-12-01T10:00:00+00:00']);
        [$deleted, $deletedOdsign] = $this->imported($o);
        $this->fake->complete($deletedOdsign);
        OdsignEnvelope::admin()->where('id', $deleted)->update(['status' => 'completed', 'completedAt' => Carbon::now(), 'deletedAt' => Carbon::now()]);
        $this->fake->complete($odsignId);
        $this->fake->failNext["GET /envelopes/$odsignId/documents/signed"] = ['status' => 503, 'times' => 3];
        app(OdsignWebhooksService::class)->process($this->receive($o, 'envelope.completed', $odsignId));
        $this->assertNull(self::envelope($id)->signedDocumentId);
        $this->assertStringContainsString('próxima conferência', (string) Alert::admin()->where('link', "/app/odsign/envelopes/$id")->value('body'));

        // A listagem não o traz mais: nada mudou nele desde a última conferência.
        OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->update(['syncedUntil' => Carbon::now()->addHour()]);
        $this->sync($o);
        $this->assertNotNull(self::envelope($id)->signedDocumentId);
        $this->assertCount(1, self::noticed($id));
        // O histórico anterior à conta conectada e o que está em Excluídos não entram sozinhos.
        $this->assertNull(self::envelope($old)->signedDocumentId);
        $this->assertNull(self::envelope($deleted)->signedDocumentId);
        // Quem excluiu o documento de propósito não o recebe de volta.
        $o['client']->del('/documents/'.self::envelope($id)->signedDocumentId)->assertNoContent();
        $this->sync($o);
        $o['client']->get("/odsign/envelopes/$id")->assertOk();
        $this->assertSame(0, Document::admin()->where('tenantId', $o['tenant']->id)->whereNull('deletedAt')->count());
    }

    /** @return list<array{0: string, 1: int}> contagem que o comando do acervo mostra */
    private static function archiveTable(int $connected, int $disconnected, int $links, int $manual, int $notices = 0): array
    {
        return [
            ['Concluídos sem o PDF, conta conectada', $connected], ['Concluídos sem o PDF, conta desconectada', $disconnected],
            ['Documentos com vínculo diferente do envelope', $links], ['Documentos com vínculo mudado em Documentos', $manual],
            ['Avisos de envelope sem o processo dele', $notices],
        ];
    }

    public function test_comando_conta_e_so_com_a_opcao_guarda_os_concluidos_antigos(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        $done = ['status' => 'completed', 'completed_at' => '2026-12-01T10:00:00+00:00', 'updated_at' => '2026-12-01T10:00:00+00:00'];
        [$old] = $this->imported($o, $done);
        [$deleted] = $this->imported($o, $done);
        OdsignEnvelope::admin()->where('id', $deleted)->update(['deletedAt' => Carbon::now()]);
        // Vínculo feito depois de guardado, antes de o documento acompanhar; o segundo, a pessoa já mudou em Documentos.
        [$linked, $byHand] = array_map(function () use ($o) {
            [$id, $odsignId] = $this->imported($o);
            $this->fake->complete($odsignId);
            $o['client']->get("/odsign/envelopes/$id")->assertOk();

            return $id;
        }, [1, 2]);
        $matter = $this->matter($o);
        $chosen = $this->matter($o);
        foreach ([$linked, $byHand] as $id) {
            OdsignEnvelope::admin()->where('id', $id)->update(['matterId' => $matter->id]);
            AuditLog::admin()->create(['tenantId' => $tenantId, 'action' => 'odsign.envelope.link', 'entity' => 'OdsignEnvelope', 'entityId' => $id, 'before' => ['contactId' => null, 'matterId' => null, 'autoArchive' => null], 'after' => ['matterId' => $matter->id]]);
        }
        $docOf = static fn (string $id) => Document::admin()->findOrFail(self::envelope($id)->signedDocumentId);
        $docOf($byHand)->update(['matterId' => $chosen->id]);
        // Outro escritório, com a conta desconectada.
        [$account, $this->fake->envelopes] = [$this->fake->envelopes, []];
        $off = $this->connected();
        [$unreachable] = $this->imported($off, $done);
        $this->fake->envelopes += $account;
        $off['client']->del('/odsign/connection')->assertOk();

        $run = fn (array $o, bool $write = false) => $this->artisan('orvya:odsign-arquivar', ['--escritorio' => $o['tenant']->id] + ($write ? ['--executar' => true] : []));
        $run($o)->expectsTable(['Situação', 'Quantidade'], self::archiveTable(1, 0, 1, 1, 2))->expectsOutputToContain('Nada foi gravado')->assertSuccessful()->execute();
        $run($off)->expectsTable(['Situação', 'Quantidade'], self::archiveTable(0, 1, 0, 0))->assertSuccessful()->execute();
        $this->assertNull(self::envelope($old)->signedDocumentId);
        $this->assertNull($docOf($linked)->matterId);

        $run($o, true)->assertSuccessful()->execute();
        $this->assertNotNull(self::envelope($old)->signedDocumentId);
        $this->assertNull(self::envelope($deleted)->signedDocumentId);
        $this->assertSame([$matter->id, $chosen->id], [$docOf($linked)->matterId, $docOf($byHand)->matterId]);
        $run($o)->expectsTable(['Situação', 'Quantidade'], self::archiveTable(0, 0, 0, 1))->assertSuccessful()->execute();
        $run($off, true)->assertSuccessful()->execute();
        $this->assertNull(self::envelope($unreachable)->signedDocumentId);
    }

    public function test_situacao_final_vista_pela_conferencia_traz_as_datas(): void
    {
        $o = $this->connected();
        [$completed, $completedOdsign] = $this->imported($o);
        [$declined, $declinedOdsign] = $this->imported($o);
        [$draft, $draftOdsign] = $this->imported($o, ['status' => 'created', 'sent_at' => null]);
        $this->fake->complete($completedOdsign);
        $now = gmdate('Y-m-d\TH:i:s+00:00');
        $this->becomes($declinedOdsign, 'declined', ['declined_at' => $now]);
        $this->fake->envelopes[$declinedOdsign]['recipients'][0] = ['status' => 'declined', 'decline_reason' => 'Valor errado'] + $this->fake->envelopes[$declinedOdsign]['recipients'][0];
        $this->becomes($draftOdsign, 'sent', ['sent_at' => $now]);
        $this->sync($o);
        $this->assertNotNull(self::envelope($completed)->completedAt);
        $this->assertNotNull(self::envelope($declined)->declinedAt);
        $this->assertNotNull(self::envelope($draft)->sentAt);
        // O motivo da recusa só vem no detalhe.
        $this->assertSame('Maria Souza recusou: Valor errado', Alert::admin()->where('link', "/app/odsign/envelopes/$declined")->value('body'));
    }

    public function test_conferencia_sem_novidade_nao_conta_alteracao(): void
    {
        $o = $this->connected();
        [$id, $odsignId] = $this->imported($o);
        $sync = fn () => $o['client']->post('/odsign/sync')->assertOk()->json();
        $this->assertSame([0, 0], [$sync()['imported'], $sync()['updated']]);
        $this->becomes($odsignId, 'delivered');
        $this->assertSame(1, $sync()['updated']);
        $this->assertSame('delivered', self::envelope($id)->status);
        $this->assertSame(0, $sync()['updated']);
    }

    public function test_importacao_cortada_no_limite_continua_em_vez_de_dar_a_lista_por_lida(): void
    {
        $o = $this->connected();
        $seeded = $this->fake->seed();
        foreach (range(1, 1009) as $n) {
            $id = OdsignFake::uuid();
            $this->fake->envelopes[$id] = ['id' => $id, 'subject' => "Contrato $n", 'updated_at' => gmdate('Y-m-d\TH:i:s+00:00', time() - $n * 60)] + $seeded;
        }
        $count = static fn () => OdsignEnvelope::admin()->where('tenantId', $o['tenant']->id)->count();
        $until = static fn () => OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->value('syncedUntil');
        Queue::fake();
        // A importação completa da conexão falhou; a conferência comum lê 10 páginas.
        $this->assertTrue($this->sync($o)['partial']);
        $this->assertSame(1000, $count());
        $this->assertNull($until());
        $job = null;
        Queue::assertPushed(HandlerJob::class, function (HandlerJob $j) use (&$job) {
            return $j->jobName === 'odsign.sync' && ($job = $j) !== null;
        });
        // O escritório foi limpo com o resto na fila: o que ficou para trás não volta.
        OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->update(['syncedUntil' => Carbon::now()]);
        $rest = static fn () => Ctx::runAsTenant($o['tenant']->id, static fn () => app(JobsService::class)->runNow($job->jobName, $job->data));
        $rest();
        $this->assertSame(1000, $count());
        OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->update(['syncedUntil' => null]);
        $rest();
        $this->assertSame(1010, $count());
        $this->assertSame(Carbon::parse($seeded['updated_at'])->timestamp, $until()->timestamp);
        $this->assertFalse($this->sync($o)['partial']);
    }

    public function test_pesquisa_so_no_nome_email_e_celular_dos_destinatarios(): void
    {
        $o = $this->connected();
        [, $odsignId] = $this->imported($o, ['subject' => 'Contrato', 'recipients' => [['name' => 'João Antônio', 'email' => 'joao@exemplo.com.br', 'phone' => '5511987654321', 'status' => 'signed', 'signed_at' => '2026-12-20T10:00:00+00:00']]]);
        $o['client']->get('/odsign/envelopes/'.OdsignEnvelope::admin()->where('odsignId', $odsignId)->value('id'))->assertOk();
        $total = fn (string $q) => $o['client']->get('/odsign/envelopes?period=all&q='.urlencode($q))->assertOk()->json('total');
        foreach (['Nel', 'signer', 'null', '2026', 'type', 'sign', 'Zulmira'] as $q) {
            $this->assertSame(0, $total($q), $q);
        }
        foreach (['joao', 'ANTONIO', 'exemplo.com', '98765', 'contrato', $odsignId] as $q) {
            $this->assertSame(1, $total($q), $q);
        }
    }

    public function test_lista_nao_mostra_documento_guardado_depois_de_excluido(): void
    {
        $o = $this->connected();
        [$id, $odsignId] = $this->imported($o);
        $this->fake->complete($odsignId);
        $this->sync($o);
        $docId = self::envelope($id)->signedDocumentId;
        $o['client']->get('/odsign/envelopes?period=all')->assertOk()->assertJsonPath('items.0.signedDocumentId', $docId);
        $o['client']->del("/documents/$docId")->assertNoContent();
        $o['client']->get('/odsign/envelopes?period=all')->assertOk()->assertJsonPath('items.0.signedDocumentId', null);
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('signedDocumentId', null)->assertJsonPath('signedDocument', null);
        $this->assertSame($docId, self::envelope($id)->signedDocumentId);
    }

    public function test_evento_no_instante_da_criacao_nao_apaga_os_vinculos(): void
    {
        $o = $this->connected();
        $matter = $this->matter($o);
        $contact = $this->contact($o);
        $tenantId = $o['tenant']->id;
        // A fila grava o envelope do evento "enviado" entre a procura e a gravação da criação.
        $raced = false;
        DB::listen(function ($query) use (&$raced, $tenantId) {
            if ($raced || ! str_starts_with($query->sql, 'select') || ! str_contains($query->sql, 'from "OdsignEnvelope"') || ! str_contains($query->sql, '"odsignId" = ?')) {
                return;
            }
            $raced = true;
            $odsignId = array_key_last($this->fake->envelopes);
            OdsignEnvelope::admin()->create(['tenantId' => $tenantId, 'odsignId' => $odsignId, 'subject' => 'Do evento', 'status' => 'sent', 'origin' => 'ODSIGN', 'recipientsText' => '', 'recipients' => []]);
        });
        $id = $this->create($o['client'], ['matterId' => $matter->id, 'contactId' => $contact->id])->assertCreated()->json('id');
        $this->assertTrue($raced);
        $e = self::envelope($id);
        $this->assertSame(['ORVYA', $matter->id, $contact->id, $o['user']->id], [$e->origin, $e->matterId, $e->contactId, $e->createdById]);
    }

    public function test_evento_que_perde_a_corrida_mantem_o_contato_de_cada_destinatario(): void
    {
        $o = $this->connected();
        $contact = $this->contact($o);
        $env = $this->fake->seed();
        $recipient = $env['recipients'][0];
        $raced = false;
        DB::listen(function ($query) use (&$raced, $o, $env, $recipient, $contact) {
            if ($raced || ! str_starts_with($query->sql, 'select') || ! str_contains($query->sql, 'from "OdsignEnvelope"') || ! str_contains($query->sql, '"odsignId" = ?')) {
                return;
            }
            $raced = true;
            OdsignEnvelope::admin()->create(['tenantId' => $o['tenant']->id, 'odsignId' => $env['id'], 'subject' => 'Da criação', 'status' => 'sent', 'origin' => 'ORVYA', 'recipientsText' => '', 'recipients' => [['id' => $recipient['id'], 'name' => 'Maria Souza', 'contactId' => $contact->id]]]);
        });
        Ctx::runAsTenant($o['tenant']->id, static fn () => app(OdsignEnvelopesService::class)->upsertDetail($env));
        $this->assertTrue($raced);
        $this->assertSame($contact->id, OdsignEnvelope::admin()->where('odsignId', $env['id'])->firstOrFail()->recipients[0]['contactId']);
    }

    public function test_situacao_final_de_envelope_que_a_conta_nao_mostra_mais_vale_pelo_evento(): void
    {
        foreach ([404 => 'Envelope não encontrado.', 403 => 'Sem permissão.'] as $http => $message) {
            foreach (['voided' => 'Envelope anulado:', 'completed' => 'Envelope concluído:'] as $status => $title) {
                $o = $this->connected();
                [$id, $odsignId] = $this->imported($o);
                $status === 'completed' ? $this->fake->complete($odsignId) : $this->becomes($odsignId, $status);
                $event = $this->receive($o, "envelope.$status", $odsignId);
                $this->fake->failNext["GET /envelopes/$odsignId"] = ['status' => $http, 'body' => ['message' => $message], 'times' => 99];
                app(OdsignWebhooksService::class)->process($event);
                unset($this->fake->envelopes[$odsignId]);
                $this->sync($o, true);
                $e = self::envelope($id);
                $this->assertSame([$status, $status === 'completed'], [$e->status, $e->completedAt !== null], "$http, $status");
                $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('progress', 0);
                $alerts = Alert::admin()->where('link', "/app/odsign/envelopes/$id")->get();
                $this->assertCount(1, $alerts);
                $this->assertStringStartsWith($title, $alerts[0]->title);
                if ($status === 'completed') {
                    $this->assertStringContainsString('não foi guardado', (string) $alerts[0]->body);
                }
            }
        }

        // Evento em curso não muda nada, e o que já terminou ou saiu do Orvya fica como está.
        $o = $this->connected();
        [$open, $openOdsign] = $this->imported($o);
        [$expired, $expiredOdsign] = $this->imported($o, ['status' => 'expired']);
        [$deleted, $deletedOdsign] = $this->imported($o);
        $o['client']->del("/odsign/envelopes/$deleted", ['reason' => 'Motivo.'])->assertOk();
        OdsignEnvelope::admin()->where('id', $deleted)->update(['status' => 'sent']);
        foreach ([$openOdsign => 'recipient.sent', $expiredOdsign => 'envelope.voided', $deletedOdsign => 'envelope.voided'] as $odsignId => $name) {
            $this->becomes($odsignId, $name === 'envelope.voided' ? 'voided' : 'sent');
            $event = $this->receive($o, $name, $odsignId);
            unset($this->fake->envelopes[$odsignId]);
            $this->assertSame('IGNORED', app(OdsignWebhooksService::class)->process($event));
        }
        $this->assertSame(['sent', 'expired', 'sent'], [self::envelope($open)->status, self::envelope($expired)->status, self::envelope($deleted)->status]);
        $this->assertSame([], [...self::noticed($open), ...self::noticed($expired), ...self::noticed($deleted)]);
    }

    public function test_concluido_com_o_processo_na_lixeira_guarda_o_documento_solto_dele(): void
    {
        $o = $this->connected();
        $colleague = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER');
        foreach (['PUBLIC', 'PRIVATE'] as $visibility) {
            [$id, $odsignId] = $this->imported($o);
            $matter = $this->matter($o, ['visibility' => $visibility]);
            $o['client']->patch("/odsign/envelopes/$id", ['matterId' => $matter->id])->assertOk();
            $o['client']->del("/matters/{$matter->id}")->assertSuccessful();
            $this->fake->complete($odsignId);
            app(OdsignWebhooksService::class)->process($this->receive($o, 'envelope.completed', $odsignId));

            // Como a exclusão deixa os documentos do processo: solto e, se restrito, só para quem o via.
            $docId = self::envelope($id)->signedDocumentId;
            $doc = fn () => Document::admin()->findOrFail($docId)->only(['matterId', 'restrictedMatterId']);
            $this->assertSame(['matterId' => null, 'restrictedMatterId' => $visibility === 'PRIVATE' ? $matter->id : null], $doc());
            $o['client']->get("/documents/$docId")->assertOk();
            $colleague['client']->get("/documents/$docId")->assertStatus($visibility === 'PRIVATE' ? 404 : 200);
            $this->assertSame('O documento assinado foi guardado nos documentos do Orvya.', Alert::admin()->where('link', "/app/odsign/envelopes/$id")->value('body'));

            // Restaurado, o processo leva o documento.
            $o['client']->post("/trash/MATTER/{$matter->id}/restore")->assertSuccessful();
            $this->assertSame(['matterId' => $matter->id, 'restrictedMatterId' => null], $doc());
        }
    }

    public function test_documento_de_arquivamento_interrompido_acompanha_o_vinculo_feito_depois(): void
    {
        $o = $this->connected();
        $colleague = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER');
        $private = $this->matter($o, ['visibility' => 'PRIVATE']);
        $chosen = $this->matter($o);
        $docs = [];
        foreach (['segue', 'mudado'] as $case) {
            [$id, $odsignId] = $this->imported($o);
            $this->fake->complete($odsignId);
            // O arquivo foi gravado, e a tentativa parou antes de ligá-lo ao envelope.
            $docs[$case] = Ctx::runAsTenant($o['tenant']->id, static fn () => app(DocumentsService::class)->storeGenerated("%PDF-1.7\n%%EOF", 'a.pdf', 'Assinado: x', ['contactId' => null, 'matterId' => null], $o['user']->id, "odsign:$odsignId"))->id;
            if ($case === 'mudado') {
                $o['client']->put("/documents/{$docs[$case]}", ['matterId' => $chosen->id])->assertOk();
            }
            $o['client']->patch("/odsign/envelopes/$id", ['matterId' => $private->id])->assertOk();
            $this->sync($o);
            $this->assertSame($docs[$case], self::envelope($id)->signedDocumentId);
        }
        $this->assertSame([$private->id, $chosen->id], array_map(static fn ($doc) => Document::admin()->findOrFail($doc)->matterId, array_values($docs)));
        $colleague['client']->get("/documents/{$docs['segue']}")->assertNotFound();
        $colleague['client']->get("/documents/{$docs['mudado']}")->assertOk();
    }

    public function test_comando_leva_o_processo_aos_avisos_antigos_do_envelope(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $matters = [$this->matter($o, ['visibility' => 'PRIVATE']), $this->matter($o, ['visibility' => 'PRIVATE', 'deletedAt' => Carbon::now()])];
        foreach (['Acordo reservado', 'Acordo na lixeira'] as $i => $subject) {
            [$id] = $this->imported($o, ['subject' => $subject]);
            OdsignEnvelope::admin()->where('id', $id)->update(['matterId' => $matters[$i]->id]);
            foreach ([$o, $colleague] as $who) {
                Alert::admin()->create(['tenantId' => $tenantId, 'userId' => $who['user']->id, 'category' => 'DOCUMENT', 'title' => "Envelope recusado: $subject", 'link' => "/app/odsign/envelopes/$id"]);
            }
        }
        $titles = static fn (array $who) => collect($who['client']->get('/alerts')->assertOk()->json('items'))->pluck('title')->filter(static fn ($t) => str_starts_with($t, 'Envelope recusado:'))->sort()->values()->all();
        $both = ['Envelope recusado: Acordo na lixeira', 'Envelope recusado: Acordo reservado'];
        $run = fn (array $options, int $count) => $this->artisan('orvya:odsign-arquivar', ['--escritorio' => $tenantId] + $options)->expectsTable(['Situação', 'Quantidade'], self::archiveTable(0, 0, 0, 0, $count))->assertSuccessful()->execute();
        $run([], 3);
        $this->assertSame($both, $titles($colleague));
        $run(['--executar' => true], 3);
        $this->assertSame([], $titles($colleague));
        $colleague['client']->get('/alerts/counts')->assertOk()->assertJsonPath('unread', 0);
        // Quem vê o processo continua com os avisos, também com ele na lixeira.
        $this->assertSame($both, $titles($o));
        $run([], 0);
    }

    public function test_comando_solta_o_documento_preso_a_processo_excluido(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        [$id, $odsignId] = $this->imported($o);
        $matter = $this->matter($o, ['visibility' => 'PRIVATE']);
        $o['client']->patch("/odsign/envelopes/$id", ['matterId' => $matter->id])->assertOk();
        $o['client']->del("/matters/{$matter->id}")->assertSuccessful();
        $this->fake->complete($odsignId);
        $this->sync($o);
        // Como ficava o documento guardado com o processo já na lixeira.
        $doc = Document::admin()->findOrFail(self::envelope($id)->signedDocumentId);
        $doc->update(['matterId' => $matter->id, 'restrictedMatterId' => null]);
        $o['client']->get("/documents/{$doc->id}")->assertNotFound();
        $run = fn (array $options, int $count) => $this->artisan('orvya:odsign-arquivar', ['--escritorio' => $tenantId] + $options)->expectsTable(['Situação', 'Quantidade'], self::archiveTable(0, 0, $count, 0))->assertSuccessful()->execute();
        $run([], 1);
        $run(['--executar' => true], 1);
        $this->assertSame(['matterId' => null, 'restrictedMatterId' => $matter->id], $doc->refresh()->only(['matterId', 'restrictedMatterId']));
        $o['client']->get("/documents/{$doc->id}")->assertOk();
        $run([], 0);
    }
}
