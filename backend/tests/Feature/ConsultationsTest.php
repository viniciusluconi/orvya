<?php

namespace Tests\Feature;

use App\Models\Consultation;
use App\Models\ConsultationNote;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\StakeholderRole;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Porte de apps/api/test/consultations.api.test.ts e dos casos de atendimentos em office-authorization e review. */
class ConsultationsTest extends TestCase
{
    private function contact(array $t, ?string $name = null): Contact
    {
        return Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name ?? 'Cliente '.self::uid(), 'isClient' => false, 'createdById' => $t['user']->id]);
    }

    private function consultation(array $t, array $extra = []): array
    {
        $c = $this->contact($t);
        $res = $t['client']->post('/consultations', $extra + ['clientIds' => [$c->id], 'subject' => 'Inventário', 'noteHtml' => '<p>Primeiro</p>']);
        $this->assertSame(201, $res->getStatusCode(), $res->getContent());

        return ['body' => $res->json(), 'contact' => $c];
    }

    public function test_cria_com_cliente_assunto_e_primeiro_registro_sanitizado(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        $c = $this->contact($t);
        $res = $client->post('/consultations', ['clientIds' => [$c->id], 'subject' => 'Dúvida sobre rescisão', 'noteHtml' => '<p>Cliente relatou <b>atraso</b><script>x()</script></p>']);
        $this->assertSame(201, $res->getStatusCode(), $res->getContent());
        $this->assertSame('ACTIVE', $res->json('status'));
        $this->assertCount(1, $res->json('notes'));
        $this->assertStringNotContainsString('script', $res->json('notes.0.contentHtml'));
        $this->assertSame($c->name, $res->json('clients.0.name'));
        $this->assertSame($t['user']->name, $res->json('responsibleName'));
        $this->assertSame(['canEdit' => true, 'canDelete' => true], $res->json('notes.0.permissions'));
        $this->assertArrayNotHasKey('restrictedMatterId', $res->json());
        $list = $client->get('/consultations');
        $this->assertContains($res->json('id'), array_column($list->json('items'), 'id'));
        $this->assertSame($c->name, $list->json('items.0.clients.0.name'));
        $this->assertSame(1, $list->json('items.0.notesCount'));
        $this->assertSame(1, $list->json('grandTotal'));
        $this->assertSame(1, $client->get("/consultations?clientId={$c->id}&status=ALL")->json('total'));
        $this->assertTrue(Contact::admin()->find($c->id)->isClient);
    }

    public function test_validacao_sem_clientes_e_primeiro_registro_vazio(): void
    {
        $t = $this->createTenantWithOwner();
        $r1 = $t['client']->post('/consultations', ['clientIds' => [], 'subject' => '', 'noteHtml' => '']);
        $r1->assertStatus(422);
        $paths = array_column($r1->json('error.details.fieldErrors'), 'path');
        foreach (['clientIds', 'subject', 'noteHtml'] as $expected) {
            $this->assertContains($expected, $paths);
        }
        $c = $this->contact($t);
        $r2 = $t['client']->post('/consultations', ['clientIds' => [$c->id], 'subject' => 'X', 'noteHtml' => '<p></p>']);
        $r2->assertStatus(422);
        $this->assertSame('noteHtml', $r2->json('error.details.fieldErrors.0.path'));
        $t['client']->post('/consultations', ['clientIds' => ['inexistente'], 'subject' => 'X', 'noteHtml' => '<p>y</p>'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'clientIds');
        $t['client']->post('/consultations', ['clientIds' => [$c->id], 'subject' => 'X', 'noteHtml' => '<p>y</p>', 'matterId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');
        $t['client']->post('/consultations', ['clientIds' => [$c->id], 'subject' => 'X', 'noteHtml' => '<p>y</p>', 'responsibleId' => 'ninguem'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
    }

    public function test_registros_encerrar_e_reabrir(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        ['body' => $cons] = $this->consultation($t);
        $id = $cons['id'];
        $added = $client->post("/consultations/$id/notes", ['contentHtml' => '<p>Segundo registro</p>']);
        $added->assertStatus(201);
        $this->assertCount(2, $added->json('notes'));
        $noteId = collect($added->json('notes'))->first(static fn ($n) => str_contains($n['contentHtml'], 'Segundo'))['id'];
        $upd = $client->put("/consultations/$id/notes/$noteId", ['contentHtml' => '<p>Segundo editado</p>', 'occurredAt' => '2026-01-02T03:04:05.000Z']);
        $upd->assertOk();
        $edited = collect($upd->json('notes'))->firstWhere('id', $noteId);
        $this->assertStringContainsString('editado', $edited['contentHtml']);
        $this->assertSame('2026-01-02T03:04:05.000Z', $edited['occurredAt']);
        $client->put("/consultations/$id/notes/$noteId", ['contentHtml' => '<p>x</p>', 'occurredAt' => 'ontem'])->assertStatus(422);
        $this->assertCount(1, $client->del("/consultations/$id/notes/$noteId")->json('notes'));
        $last = $client->get("/consultations/$id")->json('notes.0.id');
        $client->del("/consultations/$id/notes/$last")->assertStatus(422)->assertJsonPath('error.code', 'CONSULTATION_NEEDS_NOTE');
        $closed = $client->post("/consultations/$id/close");
        $closed->assertOk();
        $this->assertSame('CLOSED', $closed->json('status'));
        $this->assertNotNull($closed->json('closedAt'));
        $this->assertNotContains($id, array_column($client->get('/consultations')->json('items'), 'id'));
        $this->assertContains($id, array_column($client->get('/consultations?status=CLOSED')->json('items'), 'id'));
        $this->assertSame('ACTIVE', $client->post("/consultations/$id/reopen")->json('status'));
    }

    public function test_autoria_do_registro_e_edicao_do_atendimento(): void
    {
        $t = $this->createTenantWithOwner();
        ['body' => $cons] = $this->consultation($t);
        $id = $cons['id'];
        $lawyer = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $note = $lawyer['client']->post("/consultations/$id/notes", ['contentHtml' => '<p>Do advogado</p>']);
        $note->assertStatus(201);
        $own = collect($note->json('notes'))->first(static fn ($n) => str_contains($n['contentHtml'], 'Do advogado'));
        $foreign = collect($note->json('notes'))->first(static fn ($n) => ! str_contains($n['contentHtml'], 'Do advogado'));
        $this->assertTrue($own['permissions']['canEdit']);
        $this->assertFalse($foreign['permissions']['canEdit']);
        $lawyer['client']->put("/consultations/$id/notes/{$foreign['id']}", ['contentHtml' => '<p>Invadido</p>'])->assertStatus(403);
        $lawyer['client']->put("/consultations/$id/notes/{$own['id']}", ['contentHtml' => '<p>Do advogado editado</p>'])->assertOk();
        $t['client']->put("/consultations/$id/notes/{$own['id']}", ['contentHtml' => '<p>Coordenador edita</p>'])->assertOk();
        $lawyer['client']->put("/consultations/$id/notes/inexistente", ['contentHtml' => '<p>x</p>'])->assertStatus(404);
    }

    public function test_edicao_aberta_antes_nao_desfaz_o_vinculo_com_o_processo(): void
    {
        $t = $this->createTenantWithOwner();
        ['body' => $cons, 'contact' => $contact] = $this->consultation($t);
        $url = "/consultations/{$cons['id']}";
        $opened = $t['client']->get($url)->json();
        $this->assertNotEmpty($opened['version'] ?? null);
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Sigiloso', 'visibility' => 'PRIVATE', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $body = ['clientIds' => [$contact->id], 'subject' => $opened['subject']];
        $colleague = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER')['client'];

        // Outra pessoa vincula o atendimento enquanto o formulário está aberto.
        $linked = $t['client']->put($url, $body + ['matterId' => $matter->id], ['If-Match' => $opened['version']])->assertOk()->json();
        $this->assertNotSame($opened['version'], $linked['version']);
        $t['client']->put($url, ['subject' => 'Inventário corrigido'] + $body + ['matterId' => null], ['If-Match' => $opened['version']])
            ->assertStatus(409)->assertJsonPath('error.code', 'VERSION_CONFLICT');
        $this->assertSame([$matter->id, $opened['subject']], array_values(Consultation::admin()->find($cons['id'])->only(['matterId', 'subject'])));
        $colleague->get($url)->assertStatus(404);

        // Registro novo, espera e etiqueta não mudam o que o formulário edita: a versão continua valendo.
        $t['client']->post("$url/notes", ['contentHtml' => '<p>Segundo</p>'])->assertStatus(201)->assertJsonPath('version', $linked['version']);
        $t['client']->put("$url/waiting", ['waitingOn' => 'CLIENT'])->assertOk()->assertJsonPath('version', $linked['version']);
        $t['client']->put($url, ['subject' => 'Inventário corrigido'] + $body + ['matterId' => $matter->id], ['If-Match' => $linked['version']])->assertOk();
        // Sem o cabeçalho (aplicativos já instalados), grava como antes.
        $t['client']->put($url, ['subject' => 'Inventário'] + $body + ['matterId' => $matter->id])->assertOk()->assertJsonPath('subject', 'Inventário');
    }

    public function test_registro_alterado_por_outra_pessoa_nao_e_gravado_por_cima(): void
    {
        $t = $this->createTenantWithOwner();
        ['body' => $cons] = $this->consultation($t);
        $note = $cons['notes'][0];
        $url = "/consultations/{$cons['id']}/notes/{$note['id']}";
        $this->assertNotEmpty($note['version'] ?? null);
        $saved = $t['client']->put($url, ['contentHtml' => '<p>Primeiro, com o valor</p>'], ['If-Match' => $note['version']])->assertOk()->json('notes.0');
        $t['client']->put($url, ['contentHtml' => '<p>Outro texto</p>'], ['If-Match' => $note['version']])->assertStatus(409)->assertJsonPath('error.code', 'VERSION_CONFLICT');
        $this->assertSame('<p>Primeiro, com o valor</p>', ConsultationNote::admin()->find($note['id'])->contentHtml);
        $t['client']->put($url, ['contentHtml' => '<p>Outro texto</p>'], ['If-Match' => $saved['version']])->assertOk();
        $t['client']->put($url, ['contentHtml' => '<p>Pelo aplicativo</p>'])->assertOk();
    }

    public function test_lista_filtra_por_texto_periodo_e_processo(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        $token = 'Busca'.self::uid();
        ['body' => $a] = $this->consultation($t, ['subject' => "Assunto $token"]);
        ['body' => $b] = $this->consultation($t, ['subject' => 'Outro assunto', 'noteHtml' => "<p>Relato $token</p>"]);
        $this->consultation($t, ['subject' => 'Terceiro']);
        $found = array_column($client->get('/consultations?q='.$token)->json('items'), 'id');
        sort($found);
        $expected = [$a['id'], $b['id']];
        sort($expected);
        $this->assertSame($expected, $found);
        $this->assertSame(3, $client->get('/consultations?q='.$token)->json('grandTotal'));
        $this->assertSame(3, $client->get('/consultations?from=2020-01-01&to=2100-01-01')->json('total'));
        $this->assertSame(0, $client->get('/consultations?to=2020-01-01')->json('total'));
        $client->get('/consultations?from=invalida')->assertStatus(422);
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Vínculo', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $client->put("/consultations/{$a['id']}", ['clientIds' => $a['clientIds'], 'subject' => "Assunto $token", 'matterId' => $matter->id])->assertOk()->assertJsonPath('matter.id', $matter->id);
        $list = $client->get("/consultations?matterId={$matter->id}");
        $this->assertSame(1, $list->json('total'));
        $this->assertSame('Vínculo', $list->json('items.0.matter.title'));
    }

    public function test_transformar_em_processo_vincula_o_atendimento(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        $c = $this->contact($t);
        $cons = $client->post('/consultations', ['clientIds' => [$c->id], 'subject' => 'Ação trabalhista', 'noteHtml' => '<p>Horas extras</p>'])->json();
        $pre = $client->post("/consultations/{$cons['id']}/convert", ['type' => 'LAWSUIT']);
        $pre->assertOk();
        $this->assertSame('LAWSUIT', $pre->json('type'));
        $this->assertSame('Ação trabalhista', $pre->json('title'));
        $this->assertSame($cons['id'], $pre->json('fromConsultationId'));
        $this->assertSame($c->id, $pre->json('clients.0.id'));
        $this->assertSame('Horas extras', $pre->json('notes'));
        $autor = StakeholderRole::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Reclamante']);
        $m = $client->post('/matters', ['type' => 'LAWSUIT', 'title' => $pre->json('title'), 'parties' => [['contactId' => $c->id, 'roleId' => $autor->id, 'isClient' => true]], 'responsibleId' => $t['user']->id, 'fromConsultationId' => $cons['id']]);
        $m->assertStatus(201);
        $this->assertSame($cons['id'], $m->json('fromConsultation.id'));
        $this->assertSame($m->json('id'), $client->get("/consultations/{$cons['id']}")->json('matter.id'));
        $this->assertSame(1, $client->get("/matters/{$m->json('id')}/overview")->json('consultations.total'));
    }

    public function test_transformar_exige_editar_o_atendimento_e_atendimento_sem_processo(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $creator = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $role = StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Reclamante']);
        $client = $this->contact($owner);
        $linked = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Vinculado', 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id]);
        $free = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Livre', 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id]);
        $bound = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Vinculado', 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id, 'matterId' => $linked->id]);
        $body = fn (string $fromId, string $responsible) => ['type' => 'CASE', 'title' => 'Novo', 'visibility' => 'PUBLIC', 'parties' => [['contactId' => $client->id, 'roleId' => $role->id, 'isClient' => true]], 'responsibleId' => $responsible, 'fromConsultationId' => $fromId];
        $colleague['client']->post('/matters', $body($free->id, $colleague['user']->id))->assertStatus(403);
        $moved = $creator['client']->post('/matters', $body($bound->id, $creator['user']->id));
        $moved->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'fromConsultationId');
        $this->assertSame($linked->id, Consultation::admin()->find($bound->id)->matterId);
        $creator['client']->post('/matters', $body('inexistente', $creator['user']->id))->assertStatus(422);
        $creator['client']->post('/matters', $body($free->id, $creator['user']->id))->assertStatus(201);
    }

    public function test_isolamento_permissoes_e_relatorio_pdf(): void
    {
        Http::fake(['*' => Http::response('%PDF-1.4 sintetico', 200, ['Content-Type' => 'application/pdf'])]);
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        ['body' => $cons, 'contact' => $c] = $this->consultation($t, ['subject' => 'Contrato', 'noteHtml' => '<p>Ok</p>']);
        $id = $cons['id'];
        $other = $this->createTenantWithOwner();
        $other['client']->get("/consultations/$id")->assertStatus(404);
        $other['client']->post("/consultations/$id/notes", ['contentHtml' => '<p>x</p>'])->assertStatus(404);
        $col = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $col['client']->put("/consultations/$id", ['clientIds' => [$c->id], 'subject' => 'Hack'])->assertStatus(403);
        $col['client']->del("/consultations/$id")->assertStatus(403);
        $pdf = $client->get("/consultations/$id/report");
        $pdf->assertOk();
        $this->assertSame('application/pdf', $pdf->headers->get('Content-Type'));
        $this->assertStringContainsString('atendimento-Contrato.pdf', $pdf->headers->get('Content-Disposition'));
        Http::assertSent(static function ($request) use ($c) {
            $data = $request->data();

            return str_ends_with($request->url(), '/v1/reports/pdf') && $data['subtitle'] === 'Atendimento' && $data['title'] === 'Contrato' && $data['blocks'][0]['items'][0] === ['Clientes', $c->name] && $data['blocks'][0]['items'][1] === ['Status', 'Ativo'];
        });
        $client->del("/consultations/$id")->assertStatus(204);
        $client->get("/consultations/$id")->assertStatus(404);
    }

    public function test_atendimento_de_processo_oculto_nao_aparece(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Privado', 'visibility' => 'PRIVATE', 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $subject = 'Relato '.self::uid();
        $cons = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => $subject, 'matterId' => $matter->id, 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        ConsultationNote::admin()->create(['tenantId' => $tenantId, 'consultationId' => $cons->id, 'contentHtml' => '<p>Relato</p>', 'authorId' => $owner['user']->id]);
        $q = urlencode($subject);
        $listed = $colleague['client']->get("/consultations?q=$q");
        $this->assertSame([], $listed->json('items'));
        $this->assertSame($colleague['client']->get('/consultations')->json('total'), $listed->json('grandTotal'));
        $colleague['client']->get("/consultations/{$cons->id}")->assertStatus(404);
        $colleague['client']->post("/consultations/{$cons->id}/notes", ['contentHtml' => '<p>x</p>'])->assertStatus(404);
        $colleague['client']->get("/consultations/{$cons->id}/report")->assertStatus(404);
        $colleague['client']->post("/consultations/{$cons->id}/close")->assertStatus(404);
        $colleague['client']->post("/consultations/{$cons->id}/convert", ['type' => 'CASE'])->assertStatus(404);
        $this->assertSame([], $colleague['client']->get("/suggest?type=consultation&q=$q")->json());
        $this->assertSame([], $colleague['client']->get("/search?q=$q")->json());
        $owner['client']->get("/consultations/{$cons->id}")->assertOk();
        // Item restrito de processo excluído segue a visibilidade antiga.
        Consultation::admin()->where('id', $cons->id)->update(['matterId' => null, 'restrictedMatterId' => $matter->id]);
        $colleague['client']->get("/consultations/{$cons->id}")->assertStatus(404);
        $detail = $owner['client']->get("/consultations/{$cons->id}");
        $detail->assertOk();
        $this->assertArrayNotHasKey('restrictedMatterId', $detail->json());
    }
}
