<?php

namespace Tests\Feature\Revisao;

use Tests\TestCase;

/** Correções de contrato HTTP apontadas na revisão funcional (docs/REVISAO_FUNCIONAL.md). */
class ContratosHttpTest extends TestCase
{
    use \Tests\Feature\ActivitiesHelpers;

    /** REV-016: lista onde o esquema exige objeto é recusada, como no zod; objeto vazio continua aceito. */
    public function test_rev016_lista_vazia_no_lugar_de_objeto_e_recusada(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $r = $c->put('/me/preferences', ['widgetsConfig' => []]);
        $r->assertStatus(422);
        $this->assertSame('widgetsConfig', $r->json('error.details.fieldErrors.0.path'));

        $c->put('/me/preferences', ['widgetsConfig' => new \stdClass])->assertOk();
        $c->put('/me/preferences', ['widgetsConfig' => ['showLawsuitsWidget' => true]])->assertOk();
        // Corpo vazio segue como objeto vazio, como o body-parser do original.
        $c->put('/me/preferences')->assertOk();
    }

    /** REV-004: `url()` segue o parser WHATWG (`new URL()`), como o zod do original. */
    public function test_rev004_link_de_documento_valida_url_como_o_whatwg(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        foreach (['https://999.1.1.1/contrato', '52998224725', 'https://exa mple.com', 'http://a b', 'https://[::1', 'https://xn--.com'] as $url) {
            $r = $c->post('/documents/link', ['url' => $url, 'description' => 'REV link']);
            $r->assertStatus(422);
            $this->assertSame('url', $r->json('error.details.fieldErrors.0.path'), $url);
        }
        foreach (['https://exemplo.com/a?b=c', 'exemplo.com.br', 'https://é.com', 'https://1.2.3.4:8080/x'] as $url) {
            $c->post('/documents/link', ['url' => $url, 'description' => 'REV link'])->assertStatus(201);
        }
        // Como no zod, TAB e quebras de linha são removidos do valor gravado.
        $r = $c->post('/documents/link', ['url' => "https://exem\tplo.com/a", 'description' => 'REV link']);
        $r->assertStatus(201);
        $this->assertSame('https://exemplo.com/a', $r->json('url'));
    }

    /** REV-012: limites de texto do plano com a mensagem do original. */
    public function test_rev012_limites_do_plano_em_portugues(): void
    {
        $r = \App\Modules\Plans\Schemas::planInput()->safeParse(['highlightTag' => str_repeat('a', 41)]);
        $messages = collect($r['error']->fieldErrors())->pluck('message', 'path')->all();
        $this->assertSame('Máximo de 40 caracteres.', $messages['highlightTag']);
    }

    /** REV-013: fuso com deslocamento, que o `Intl.DateTimeFormat` do original aceita. */
    public function test_rev013_fuso_com_deslocamento_e_aceito(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        foreach (['+03:00', '-0300', '+03', 'America/Sao_Paulo'] as $tz) {
            $c->put('/me/preferences', ['timezone' => $tz])->assertOk();
        }
        foreach (['+24:00', '+3:00', 'Lua/Base'] as $tz) {
            $c->put('/me/preferences', ['timezone' => $tz])->assertStatus(422);
        }
    }

    /** REV-015: "0" é verdadeiro em JS e não escapa da checagem de PEM. */
    public function test_rev015_ca_certificate_zero_e_validado(): void
    {
        $base = ['name' => 'REV banco', 'engine' => 'POSTGRES', 'host' => 'db.exemplo.com', 'database' => 'orvya', 'sslMode' => 'require'];
        $r = \App\Modules\Superadmin\Schemas::databaseConnection()->safeParse($base + ['caCertificate' => '0']);
        $this->assertContains('caCertificate', array_column($r['success'] ? [] : $r['error']->fieldErrors(), 'path'));
    }

    /** REV-017: andamento de outro escritório em `sourceMovementId` responde 422 no campo, não 409 IN_USE. */
    public function test_rev017_andamento_de_outro_escritorio_e_recusado_no_campo(): void
    {
        ['client' => $c, 'user' => $u] = $this->createTenantWithOwner();
        $other = $this->createTenantWithOwner();
        $matter = \App\Models\Matter::admin()->create(['tenantId' => $other['tenant']->id, 'type' => 'CASE', 'title' => 'Caso '.self::uid(), 'visibility' => 'PUBLIC', 'responsibleId' => $other['user']->id, 'createdById' => $other['user']->id]);
        $movement = \App\Models\Movement::admin()->create(['tenantId' => $other['tenant']->id, 'matterId' => $matter->id, 'occurredAt' => now(), 'contentHtml' => '<p>Andamento</p>', 'source' => 'MANUAL', 'createdById' => $other['user']->id]);
        $r = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'REV tarefa') + ['responsibleId' => $u->id, 'taskListId' => $this->defaultList($c), 'sourceMovementId' => $movement->id]);
        $r->assertStatus(422);
        $this->assertSame('sourceMovementId', $r->json('error.details.fieldErrors.0.path'));
    }

    /** REV-018: `X-Orvya-Context` vazio é ignorado, como no original. */
    public function test_rev018_cabecalho_de_contexto_vazio_e_ignorado(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $c->get('/contacts', ['X-Orvya-Context' => ''])->assertOk();
        $c->get('/contacts', ['X-Orvya-Context' => '["outro"]'])->assertStatus(409);
    }

    /** REV-023: "Reprocessar falhas" ignora o filtro de status da tela, como o original. */
    public function test_rev023_reprocessar_falhas_ignora_filtro_de_status(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $sa = $this->createSuperAdmin()['client'];
        $failed = \App\Models\WebhookEvent::admin()->create(['provider' => 'SYNTHETIC', 'externalId' => 'evt_'.self::uid(), 'scope' => 'PLATFORM', 'eventType' => 'SUBSCRIPTION_UPDATED', 'tenantId' => $tenant->id, 'status' => 'FAILED', 'payload' => ['subscription' => ['id' => 'nao-existe']]]);
        $bulk = $sa->post('/superadmin/billing/webhook-events/reprocess-failed', ['tenantId' => $tenant->id, 'status' => 'RECEIVED']);
        $bulk->assertOk();
        $this->assertSame(1, $bulk->json('queued'));
        $this->assertNotSame('FAILED', $failed->fresh()->status);
    }

    /** REV-025: `at` dos eventos de tempo real com milissegundos, como `toISOString()`. */
    public function test_rev025_evento_sse_com_milissegundos(): void
    {
        $published = [];
        \Illuminate\Support\Facades\Redis::shouldReceive('connection->publish')->andReturnUsing(function ($channel, $message) use (&$published) {
            $published[] = json_decode($message, true);

            return 1;
        });
        $at = [];
        for ($i = 0; $i < 5; $i++) {
            app(\App\Core\Services\EventsService::class)->publish('u1', 'teste', [], 't1');
            usleep(3000);
        }
        foreach ($published as $event) {
            $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/', $event['at']);
            $at[] = substr($event['at'], -4, 3);
        }
        $this->assertNotSame(['000'], array_values(array_unique($at)));
    }

    /** REV-026: CPF "0" é recusado como no original ("0" é verdadeiro em JS), em vez de virar "sem CPF". */
    public function test_rev026_cpf_zero_e_recusado(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $r = $c->post('/contacts', ['name' => 'REV '.self::uid(), 'kind' => 'PERSON', 'documents' => ['cpf' => '0']]);
        $r->assertStatus(422);
        $this->assertSame('CPF inválido.', $r->json('error.details.fieldErrors.0.message'));
    }
}
