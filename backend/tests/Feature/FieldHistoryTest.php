<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\FieldHistory;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Modules\Captain\Office\OfficeWrites;
use App\Modules\Tenants\TenantProvisioningService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Histórico de cada campo das fichas: antes, depois, quem, quando e por onde; "Restaurar" e quem pode ver e restaurar. */
class FieldHistoryTest extends TestCase
{
    private function contact(array $t, string $name = 'Ana Souza'): Contact
    {
        return Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'isClient' => false, 'createdById' => $t['user']->id]);
    }

    /** @return list<array<string, mixed>> */
    private function history(array $t, string $entity, string $id, string $query = ''): array
    {
        return $t['client']->get("/history/$entity/$id$query")->assertOk()->json();
    }

    public function test_contato_guarda_antes_e_depois_por_campo_e_restaura(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $id = $c->post('/contacts', ['name' => 'Ana Souza', 'kind' => 'PERSON'])->assertStatus(201)->json('id');
        $c->put("/contacts/$id", ['name' => 'Ana Souza Lima', 'kind' => 'PERSON', 'isClient' => true, 'phones' => [['type' => 'MOBILE', 'number' => '(11) 98765-4321']]])->assertOk();

        $items = $this->history($t, 'CONTACT', $id);
        $byField = collect($items)->keyBy(static fn ($i) => $i['field'] ?? 'create');
        $this->assertSame(['name', 'isClient', 'phones', 'create'], collect($items)->map(static fn ($i) => $i['field'] ?? 'create')->all());
        $this->assertSame(['Ana Souza', 'Ana Souza Lima', 'PERSON', $t['user']->name], [$byField['name']['beforeText'], $byField['name']['afterText'], $byField['name']['source'], $byField['name']['actorName']]);
        $this->assertSame(['Não', 'Sim'], [$byField['isClient']['beforeText'], $byField['isClient']['afterText']]);
        $this->assertSame([null, '(11) 98765-4321'], [$byField['phones']['beforeText'], $byField['phones']['afterText']]);
        $this->assertTrue($byField['name']['restorable']);
        $this->assertSame('Cadastro', $byField['create']['label']);
        // Só um campo, pelo link "Histórico" do campo.
        $this->assertSame(['name'], array_column($this->history($t, 'CONTACT', $id, '?field=name'), 'field'));

        $after = $c->post("/history/CONTACT/$id/restore", ['auditId' => $byField['name']['auditId'], 'field' => 'name'])->assertOk()->json();
        $this->assertSame('Ana Souza', Contact::admin()->findOrFail($id)->name);
        $this->assertTrue($after[0]['restored']);
        $this->assertSame(['Ana Souza Lima', 'Ana Souza'], [$after[0]['beforeText'], $after[0]['afterText']]);
        $this->assertSame('Restaurado do histórico', AuditLog::admin()->where('entityId', $id)->where('action', 'contact.restore')->value('reason'));
        // De novo: já está com esse valor. Campo sem restauração direta: edite a ficha.
        $c->post("/history/CONTACT/$id/restore", ['auditId' => $byField['name']['auditId'], 'field' => 'name'])->assertStatus(422)->assertJsonPath('error.code', 'HISTORY_SAME_VALUE');
        $c->post("/history/CONTACT/$id/restore", ['auditId' => $byField['name']['auditId'], 'field' => 'kind'])->assertStatus(422);
        $c->post("/history/CONTACT/$id/restore", ['auditId' => 'nao-existe', 'field' => 'name'])->assertStatus(404);
    }

    public function test_passaporte_fica_no_historico_e_valor_ocultado_nao_volta(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $id = $c->post('/contacts', ['name' => 'Ana Souza', 'kind' => 'PERSON', 'documents' => ['passport' => ['number' => 'AB123456', 'issuer' => 'PF']]])->assertStatus(201)->json('id');
        $c->put("/contacts/$id", ['name' => 'Ana Souza', 'kind' => 'PERSON', 'documents' => ['passport' => ['number' => 'CD987654', 'issuer' => 'PF']]])->assertOk();

        $change = collect($this->history($t, 'CONTACT', $id))->firstWhere('field', 'documents');
        $this->assertNotNull($change);
        $c->post("/history/CONTACT/$id/restore", ['auditId' => $change['auditId'], 'field' => 'documents'])->assertOk();
        $this->assertSame('AB123456', Contact::admin()->findOrFail($id)->documents['passport']['number']);

        // Registro antigo, de quando o passaporte saía ocultado: não grava o marcador no lugar do documento.
        $old = AuditLog::admin()->create(['tenantId' => $t['tenant']->id, 'actorId' => $t['user']->id, 'action' => 'contact.update', 'entity' => 'Contact', 'entityId' => $id,
            'before' => ['documents' => ['passport' => '[REDACTED]']], 'after' => ['documents' => ['passport' => '[REDACTED]']]]);
        $c->post("/history/CONTACT/$id/restore", ['auditId' => $old->id, 'field' => 'documents'])->assertStatus(422)->assertJsonPath('error.code', 'HISTORY_REDACTED');
        $this->assertSame('AB123456', Contact::admin()->findOrFail($id)->documents['passport']['number']);
        // Senha continua fora do log.
        $this->assertSame(['password' => '[REDACTED]', 'passport' => ['number' => 'X']], AuditService::redact(['password' => 'segredo', 'passport' => ['number' => 'X']]));
    }

    public function test_origem_captain_importacao_monitoramento_e_sistema(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $contact = $this->contact($t);
        $membership = Membership::admin()->where('tenantId', $tenantId)->where('userId', $t['user']->id)->firstOrFail();
        // Assistente: a gravação confirmada sai com a origem "Assistente", em nome de quem confirmou.
        Ctx::runAsTenant($tenantId, function () use ($contact) {
            $out = app(OfficeWrites::class)->apply('editar_contato', ['id' => $contact->id, 'patch' => ['nickname' => 'Aninha'], 'updatedAt' => $contact->updatedAt?->toIso8601String()]);
            $this->assertArrayNotHasKey('erro', $out, json_encode($out));
        }, ['userId' => $t['user']->id, 'member' => MemberCtx::from($membership)]);
        $nick = collect($this->history($t, 'CONTACT', $contact->id))->firstWhere('field', 'nickname');
        $this->assertSame(['CAPTAIN', 'Aninha', $t['user']->id], [$nick['source'], $nick['afterText'], $nick['actorId']]);

        // Importação: o cadastro de cada contato da planilha.
        $csv = "nome;tipo;email\nBeto Importado;PF;beto@exemplo.com.br\n";
        $t['client']->upload('/contacts/import', 'file', $csv, 'contatos.csv')->assertOk()->assertJsonPath('created', 1);
        $imported = Contact::admin()->where('tenantId', $tenantId)->where('name', 'like', 'Beto%')->firstOrFail();
        $created = $this->history($t, 'CONTACT', $imported->id);
        $this->assertSame([['CREATE', 'IMPORT']], array_map(static fn ($i) => [$i['kind'], $i['source']], $created));

        // Rotina sem usuário: sistema. Marcada como monitoramento: monitoramento.
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Processo X', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
        Ctx::asSystem(static fn () => Ctx::runAsTenant($tenantId, static fn () => app(AuditService::class)->log(['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $matter->id, 'before' => ['subject' => null], 'after' => ['subject' => 'Cobrança']])));
        AuditService::as('MONITOR', static fn () => Ctx::asSystem(static fn () => Ctx::runAsTenant($tenantId, static fn () => app(AuditService::class)->log(['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $matter->id, 'before' => ['actionType' => null], 'after' => ['actionType' => 'Procedimento Comum Cível']]))));
        $sources = collect($this->history($t, 'MATTER', $matter->id))->pluck('source', 'field')->all();
        $this->assertSame(['actionType' => 'MONITOR', 'subject' => 'SYSTEM'], $sources);
    }

    public function test_processo_atendimento_e_lancamento(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $ana = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $client = $this->contact($t, 'Cliente Atendimento');
        $party = ['contactId' => $client->id, 'roleId' => StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Requerente'])->id, 'isClient' => true, 'isMainClient' => true];
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Inventário', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
        $res = $t['client']->put("/matters/{$matter->id}", ['type' => 'CASE', 'title' => 'Inventário da família', 'parties' => [$party], 'responsibleId' => $ana['user']->id, 'subject' => 'Partilha'], ['If-Match' => '1']);
        $this->assertSame(200, $res->getStatusCode(), $res->getContent());
        $items = collect($this->history($t, 'MATTER', $matter->id))->keyBy('field');
        $this->assertSame([$t['user']->name, $ana['user']->name], [$items['responsibleId']['beforeText'], $items['responsibleId']['afterText']]);
        // O título do processo sai das partes: o histórico mostra o título que ficou gravado.
        $this->assertSame(['Inventário', $res->json('title'), 'Partilha'], [$items['title']['beforeText'], $items['title']['afterText'], $items['subject']['afterText']]);
        $t['client']->post("/history/MATTER/{$matter->id}/restore", ['auditId' => $items['responsibleId']['auditId'], 'field' => 'responsibleId'])->assertOk();
        $this->assertSame([$t['user']->id, 3], [Matter::admin()->findOrFail($matter->id)->responsibleId, Matter::admin()->findOrFail($matter->id)->version]);

        $cid = $t['client']->post('/consultations', ['clientIds' => [$client->id], 'subject' => 'Divórcio', 'noteHtml' => '<p>Primeiro</p>'])->assertStatus(201)->json('id');
        $t['client']->put("/consultations/$cid", ['clientIds' => [$client->id], 'subject' => 'Divórcio consensual'])->assertOk();
        $t['client']->post("/consultations/$cid/close")->assertSuccessful();
        $fields = collect($this->history($t, 'CONSULTATION', $cid))->pluck('afterText', 'field')->all();
        $this->assertSame(['status' => 'Encerrado', 'subject' => 'Divórcio consensual', '' => null], $fields);

        Db::adminTx(static fn () => app(TenantProvisioningService::class)->provision($tenantId, $t['user']->id));
        $entry = FinancialEntry::admin()->create([
            'tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse('2026-12-30'), 'description' => 'Honorários iniciais', 'value' => '1500.00',
            'categoryId' => FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->value('id'),
            'accountId' => FinancialAccount::admin()->where('tenantId', $tenantId)->value('id'), 'counterpartId' => $client->id, 'createdById' => $t['user']->id,
        ]);
        $t['client']->put("/financial/entries/{$entry->id}", ['description' => 'Honorários de êxito', 'value' => '2000.00'])->assertOk();
        $changes = collect($this->history($t, 'ENTRY', $entry->id))->keyBy('field');
        $this->assertSame(['R$ 1.500,00', 'R$ 2.000,00', false], [$changes['value']['beforeText'], $changes['value']['afterText'], $changes['value']['restorable']]);
        $this->assertTrue($changes['description']['restorable']);
        $t['client']->post("/history/ENTRY/{$entry->id}/restore", ['auditId' => $changes['value']['auditId'], 'field' => 'value'])->assertStatus(422);
        $t['client']->post("/history/ENTRY/{$entry->id}/restore", ['auditId' => $changes['description']['auditId'], 'field' => 'description'])->assertOk();
        $this->assertSame('Honorários iniciais', FinancialEntry::admin()->findOrFail($entry->id)->description);
    }

    public function test_quem_nao_ve_nao_le_e_quem_nao_edita_nao_restaura(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $other = $this->createTenantWithOwner();
        $intern = $this->addMember($tenantId, 'COLLABORATOR');
        $contact = $this->contact($t);
        $t['client']->put("/contacts/{$contact->id}", ['name' => 'Ana Nova', 'kind' => 'PERSON'])->assertOk();
        $change = $this->history($t, 'CONTACT', $contact->id)[0];

        // Outro escritório não lê nem restaura.
        $other['client']->get("/history/CONTACT/{$contact->id}")->assertStatus(404);
        $other['client']->post("/history/CONTACT/{$contact->id}/restore", ['auditId' => $change['auditId'], 'field' => 'name'])->assertStatus(404);
        Ctx::runAsTenant($other['tenant']->id, fn () => $this->assertSame(0, AuditLog::query()->where('entityId', $contact->id)->count()));

        // Processo privado do titular: quem não vê o processo não vê o histórico.
        $private = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Sigiloso', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PRIVATE']);
        $intern['client']->get("/history/MATTER/{$private->id}")->assertStatus(404);
        // Lançamento sem acesso ao financeiro.
        $intern['client']->get('/history/ENTRY/qualquer')->assertStatus(403);
        // Entidade desconhecida.
        $t['client']->get("/history/OUTRA/{$contact->id}")->assertStatus(422);
    }

    public function test_responsavel_volta_em_par_encerrar_aparece_e_lancamento_respeita_cobranca_e_sigilo(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Cível']);
        $m = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Inventário', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PUBLIC']);
        // Pessoa → equipe (como a ficha grava: uma ou outra) e restaurar a pessoa traz o par inteiro de volta.
        Matter::admin()->where('id', $m->id)->update(['responsibleId' => null, 'responsibleTeamId' => $team->id]);
        Ctx::runAsTenant($tenantId, static fn () => app(AuditService::class)->log(['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $m->id, 'before' => ['responsibleId' => $u, 'responsibleTeamId' => null], 'after' => ['responsibleId' => null, 'responsibleTeamId' => $team->id]]), ['userId' => $u]);
        $change = collect($this->history($t, 'MATTER', $m->id))->firstWhere('field', 'responsibleId');
        $t['client']->post("/history/MATTER/{$m->id}/restore", ['auditId' => $change['auditId'], 'field' => 'responsibleId'])->assertOk();
        $this->assertSame([$u, null], [Matter::admin()->find($m->id)->responsibleId, Matter::admin()->find($m->id)->responsibleTeamId]);

        // Encerrar pela ficha também muda a situação no histórico.
        $t['client']->post("/matters/{$m->id}/close")->assertSuccessful();
        $status = collect($this->history($t, 'MATTER', $m->id))->firstWhere('field', 'status');
        $this->assertSame(['Ativo', 'Encerrado', false], [$status['beforeText'], $status['afterText'], $status['restorable']]);

        // Lançamento: processo privado aparece sem o nome para quem não o vê; contato com cobrança ativa não volta.
        Db::adminTx(static fn () => app(TenantProvisioningService::class)->provision($tenantId, $u));
        $finance = $this->addMember($tenantId, 'COLLABORATOR', ['canAccessFinancial' => true]);
        $private = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Acordo sigiloso', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PRIVATE']);
        $old = $this->contact($t, 'Cliente antigo');
        $new = $this->contact($t, 'Cliente novo');
        $entry = FinancialEntry::admin()->create([
            'tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse('2026-12-30'), 'description' => 'Honorários', 'value' => '100.00',
            'categoryId' => FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->value('id'),
            'accountId' => FinancialAccount::admin()->where('tenantId', $tenantId)->value('id'), 'counterpartId' => $new->id, 'createdById' => $u,
            'chargeExternalId' => 'pay_1', 'chargeStatus' => 'PENDING',
        ]);
        Ctx::runAsTenant($tenantId, static fn () => app(AuditService::class)->log(['action' => 'financial.entry.update', 'entity' => 'FinancialEntry', 'entityId' => $entry->id, 'before' => ['matterId' => $private->id, 'counterpartId' => $old->id], 'after' => ['matterId' => null, 'counterpartId' => $new->id]]), ['userId' => $u]);
        $items = collect($finance['client']->get("/history/ENTRY/{$entry->id}")->assertOk()->json())->keyBy('field');
        $this->assertSame('Processo restrito', $items['matterId']['beforeText']);
        $this->assertSame('Acordo sigiloso', collect($this->history($t, 'ENTRY', $entry->id))->firstWhere('field', 'matterId')['beforeText']);
        $this->assertFalse($items['counterpartId']['restorable']);
        $t['client']->post("/history/ENTRY/{$entry->id}/restore", ['auditId' => $items['counterpartId']['auditId'], 'field' => 'counterpartId'])->assertStatus(422);
        $this->assertSame($new->id, FinancialEntry::admin()->find($entry->id)->counterpartId);

        // Sem cobrança, o contato anterior pode voltar, mas não se foi para a lixeira (excluído ou mesclado).
        FinancialEntry::admin()->where('id', $entry->id)->update(['chargeExternalId' => null, 'chargeStatus' => null]);
        Contact::admin()->where('id', $old->id)->update(['deletedAt' => Carbon::now()]);
        $t['client']->post("/history/ENTRY/{$entry->id}/restore", ['auditId' => $items['counterpartId']['auditId'], 'field' => 'counterpartId'])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Contato não encontrado');
        $this->assertSame($new->id, FinancialEntry::admin()->find($entry->id)->counterpartId);
    }

    public function test_baixa_na_auditoria_responsavel_do_atendimento_ativo_e_comparacao_so_no_valor(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $client = $this->contact($t, 'Cliente');

        // Baixa pela edição: sem histórico de campo, mas no antes e depois da auditoria.
        Db::adminTx(static fn () => app(TenantProvisioningService::class)->provision($tenantId, $u));
        $entry = FinancialEntry::admin()->create([
            'tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse('2026-12-30'), 'description' => 'Honorários', 'value' => '100.00',
            'categoryId' => FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->value('id'),
            'accountId' => FinancialAccount::admin()->where('tenantId', $tenantId)->value('id'), 'counterpartId' => $client->id, 'createdById' => $u,
        ]);
        $t['client']->put("/financial/entries/{$entry->id}", ['settled' => true, 'settledAt' => '2026-12-16'])->assertOk();
        $log = AuditLog::admin()->where('entityId', $entry->id)->where('action', 'financial.entry.update')->latest('createdAt')->firstOrFail();
        $this->assertSame([false, true], [$log->before['settled'], $log->after['settled']]);
        $this->assertArrayHasKey('settledAt', $log->after);

        // Responsável anterior do atendimento que saiu do escritório não volta.
        $ana = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $cid = $t['client']->post('/consultations', ['clientIds' => [$client->id], 'subject' => 'Consulta', 'responsibleId' => $ana['user']->id, 'noteHtml' => '<p>x</p>'])->assertStatus(201)->json('id');
        $t['client']->put("/consultations/$cid", ['clientIds' => [$client->id], 'subject' => 'Consulta', 'responsibleId' => $u])->assertOk();
        Membership::admin()->where('tenantId', $tenantId)->where('userId', $ana['user']->id)->update(['status' => 'INACTIVE']);
        $change = collect($this->history($t, 'CONSULTATION', $cid))->firstWhere('field', 'responsibleId');
        $t['client']->post("/history/CONSULTATION/$cid/restore", ['auditId' => $change['auditId'], 'field' => 'responsibleId'])
            ->assertStatus(422)->assertJsonPath('error.code', 'HISTORY_RESPONSIBLE_INACTIVE');

        // Categoria anterior desativada não volta.
        $old = FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->where('id', '<>', $entry->categoryId)->where('status', 'ACTIVE')->whereNull('defaultFor')->firstOrFail();
        $t['client']->put("/financial/entries/{$entry->id}", ['categoryId' => $old->id])->assertOk();
        FinancialCategory::admin()->where('id', $old->id)->update(['status' => 'INACTIVE']);
        $t['client']->put("/financial/entries/{$entry->id}", ['categoryId' => FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->where('status', 'ACTIVE')->whereNull('defaultFor')->value('id')])->assertOk();
        $cat = collect($this->history($t, 'ENTRY', $entry->id))->firstWhere('field', 'categoryId');
        $t['client']->post("/history/ENTRY/{$entry->id}/restore", ['auditId' => $cat['auditId'], 'field' => 'categoryId'])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Categoria inativa');

        // Só o valor compara como número.
        $this->assertTrue(FieldHistory::same('100', '100.00', 'value'));
        $this->assertFalse(FieldHistory::same('001', '1', 'code'));
        $this->assertFalse(FieldHistory::same('001', '1'));
    }
}
