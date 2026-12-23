<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Models\AuditLog;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Court;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\StakeholderRole;
use App\Modules\Contacts\PartyDocuments;
use Tests\TestCase;

/** Toda mudança na ficha do processo entra no histórico, venha da edição, do lote, das partes, da instância ou de outra rotina. */
class HistoricoDoProcessoTest extends TestCase
{
    private const CNJ = '10001236420268260100';

    /** @return array{0: array<string, mixed>, 1: string, 2: array<string, string>, 3: Contact} */
    private function scenario(): array
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $roles = [];
        foreach (['Autor', 'Réu', 'Terceiro interessado'] as $name) {
            $roles[$name] = StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => $name])->id;
        }
        $client = $this->contact($t, 'Ana Autora');
        $matter = $t['client']->post('/matters', [
            'type' => 'LAWSUIT', 'responsibleId' => $t['user']->id, 'cnjNumber' => self::CNJ, 'instance' => 'FIRST',
            'parties' => [
                ['contactId' => $client->id, 'roleId' => $roles['Autor'], 'isClient' => true, 'isMainClient' => true],
                ['contactId' => $this->contact($t, 'Rita Ré')->id, 'roleId' => $roles['Réu']],
            ],
        ])->assertStatus(201)->json('id');

        return [$t, $matter, $roles, $client];
    }

    private function contact(array $t, string $name): Contact
    {
        return Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $t['user']->id]);
    }

    /** @return array<string, array<string, mixed>> mudanças da ficha por campo, da mais nova para a mais antiga */
    private function changes(array $t, string $id, string $entity = 'MATTER'): array
    {
        $out = [];
        foreach ($t['client']->get("/history/$entity/$id")->assertOk()->json() as $item) {
            if ($item['kind'] === 'CHANGE') {
                $out[$item['field']] ??= $item;
            }
        }

        return $out;
    }

    private function bulk(array $t, array $body): void
    {
        $jobs = $this->app->make(JobsService::class);
        $id = $t['client']->post('/matters/bulk', $body)->assertStatus(202)->json('jobId');
        $this->assertSame(0, $jobs->runNow('matters.bulk', $jobs->find($id)['data'])['failed']);
        $jobs->forget($id);
    }

    public function test_troca_em_lote_de_responsavel_e_de_cliente(): void
    {
        [$t, $id] = $this->scenario();
        $other = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $this->bulk($t, ['action' => 'CHANGE_RESPONSIBLE', 'ids' => [$id], 'params' => ['responsibleId' => $other['user']->id]]);
        $change = $this->changes($t, $id)['responsibleId'] ?? null;
        $this->assertNotNull($change, 'A troca de responsável em lote não entrou no histórico');
        $this->assertSame([$t['user']->name, $other['user']->name, $t['user']->id, true], [$change['beforeText'], $change['afterText'], $change['actorId'], $change['restorable']]);
        // Repetir o lote com a mesma pessoa não acrescenta linha.
        $count = count($t['client']->get("/history/MATTER/$id")->json());
        $this->bulk($t, ['action' => 'CHANGE_RESPONSIBLE', 'ids' => [$id], 'params' => ['responsibleId' => $other['user']->id]]);
        $this->assertCount($count, $t['client']->get("/history/MATTER/$id")->json());

        $new = $this->contact($t, 'Nova Cliente');
        $this->bulk($t, ['action' => 'CHANGE_CLIENT', 'ids' => [$id], 'params' => ['clientId' => $new->id]]);
        $changes = $this->changes($t, $id);
        $this->assertSame(
            ['Partes', 'Ana Autora (Autor, polo ativo, cliente principal)', 'Nova Cliente (Autor, polo ativo, cliente principal)', false],
            [$changes['parties']['label'], $changes['parties']['beforeText'], $changes['parties']['afterText'], $changes['parties']['restorable']],
        );
        $this->assertSame(['Ana Autora x Rita Ré', 'Nova Cliente x Rita Ré'], [$changes['title']['beforeText'], $changes['title']['afterText']]);
        $t['client']->post("/history/MATTER/$id/restore", ['auditId' => $changes['parties']['auditId'], 'field' => 'parties'])->assertStatus(422);
    }

    public function test_instancia_atual(): void
    {
        [$t, $id] = $this->scenario();
        $t['client']->patch("/matters/$id/current-instance", ['instance' => 'SUPREME'])->assertOk();
        $change = $this->changes($t, $id)['instance'] ?? null;
        $this->assertNotNull($change, 'A troca de instância não entrou no histórico');
        // Os mesmos nomes da ficha.
        $this->assertSame(['1º Grau', 'Supremo'], [$change['beforeText'], $change['afterText']]);

        // Recurso cadastrado à mão deixa registro na auditoria, como o que vem da busca.
        $court = Court::admin()->firstOrCreate(['code' => 'TJSP'], ['name' => 'Tribunal de Justiça de São Paulo', 'kind' => 'JUSTICA_ESTADUAL']);
        $t['client']->post("/matters/$id/instances", ['kind' => 'APPEAL', 'mode' => 'MANUAL', 'instance' => 'SECOND', 'courtId' => $court->id])->assertSuccessful();
        $this->assertSame(1, AuditLog::admin()->where('entityId', $id)->where('action', 'matter.instance.manual')->count());
    }

    public function test_partes_incluida_alterada_removida_e_pela_edicao(): void
    {
        [$t, $id, $roles, $client] = $this->scenario();
        $third = $this->contact($t, 'Téo Terceiro');
        $t['client']->post("/matters/$id/parties", ['contactId' => $third->id, 'roleId' => $roles['Terceiro interessado'], 'pole' => 'THIRD'])->assertSuccessful();
        $added = $this->changes($t, $id)['parties'] ?? null;
        $this->assertNotNull($added, 'A parte incluída não entrou no histórico');
        $this->assertSame([null, 'Téo Terceiro (Terceiro interessado)'], [$added['beforeText'], $added['afterText']]);

        $partyId = MatterParty::admin()->where('matterId', $id)->where('contactId', $third->id)->value('id');
        $t['client']->put("/matters/$id/parties/$partyId", ['contactId' => $third->id, 'roleId' => $roles['Autor'], 'pole' => 'ACTIVE'])->assertOk();
        $edited = $this->changes($t, $id)['parties'];
        $this->assertSame(['Téo Terceiro (Terceiro interessado)', 'Téo Terceiro (Autor, polo ativo)'], [$edited['beforeText'], $edited['afterText']]);

        $t['client']->del("/matters/$id/parties/$partyId")->assertOk();
        $removed = $this->changes($t, $id)['parties'];
        $this->assertSame(['Téo Terceiro (Autor, polo ativo)', null], [$removed['beforeText'], $removed['afterText']]);

        // Edição da ficha: só as partes que mudaram, e nada quando elas voltam iguais.
        $body = ['type' => 'LAWSUIT', 'responsibleId' => $t['user']->id, 'cnjNumber' => self::CNJ, 'instance' => 'FIRST', 'subject' => 'Cobrança'];
        $ana = ['contactId' => $client->id, 'roleId' => $roles['Autor'], 'pole' => 'ACTIVE', 'isClient' => true, 'isMainClient' => true];
        $rita = ['contactId' => Contact::admin()->where('tenantId', $t['tenant']->id)->where('name', 'Rita Ré')->value('id'), 'roleId' => $roles['Réu'], 'pole' => 'PASSIVE'];
        $t['client']->put("/matters/$id", $body + ['parties' => [$rita, $ana]])->assertOk();
        $this->assertSame($removed['auditId'], $this->changes($t, $id)['parties']['auditId']);
        $t['client']->put("/matters/$id", $body + ['parties' => [$ana, ['contactId' => $third->id, 'roleId' => $roles['Réu']]]])->assertOk();
        $swapped = $this->changes($t, $id)['parties'];
        $this->assertSame(['Rita Ré (Réu, polo passivo)', 'Téo Terceiro (Réu, polo passivo)'], [$swapped['beforeText'], $swapped['afterText']]);
    }

    public function test_campos_que_faltavam_e_nomes_no_lugar_dos_codigos(): void
    {
        [$t, $id, $roles, $client] = $this->scenario();
        $court = Court::admin()->firstOrCreate(['code' => 'TJSP'], ['name' => 'Tribunal de Justiça de São Paulo', 'kind' => 'JUSTICA_ESTADUAL']);
        $t['client']->put("/matters/$id", [
            'type' => 'LAWSUIT', 'responsibleId' => $t['user']->id, 'cnjNumber' => self::CNJ, 'instance' => 'FIRST', 'courtId' => $court->id,
            'tribunalUrl' => 'https://tribunal.example/processo', 'convictionValue' => '1500.00', 'judicialSecrecy' => true,
            'parties' => [['contactId' => $client->id, 'roleId' => $roles['Autor'], 'isClient' => true, 'isMainClient' => true]],
        ])->assertOk();
        $changes = $this->changes($t, $id);
        $this->assertSame([null, 'TJSP'], [$changes['courtId']['beforeText'], $changes['courtId']['afterText']]);
        $this->assertSame('R$ 1.500,00', $changes['convictionValue']['afterText'] ?? null);
        $this->assertSame('https://tribunal.example/processo', $changes['tribunalUrl']['afterText'] ?? null);
        $this->assertSame(['Não', 'Sim', false], [$changes['judicialSecrecy']['beforeText'] ?? null, $changes['judicialSecrecy']['afterText'] ?? null, $changes['judicialSecrecy']['restorable'] ?? null]);
    }

    public function test_parte_incluida_pelo_monitoramento(): void
    {
        [$t, $id] = $this->scenario();
        PartyDocuments::syncMatterParties($t['tenant']->id, $id, [['name' => 'Banco do Tribunal', 'role' => 'Réu', 'pole' => 'PASSIVE']], $t['user']->id);
        $change = $this->changes($t, $id)['parties'] ?? null;
        $this->assertNotNull($change, 'A parte incluída pelo tribunal não entrou no histórico');
        $this->assertSame([null, 'Banco do Tribunal (Réu, polo passivo)', 'MONITOR'], [$change['beforeText'], $change['afterText'], $change['source']]);
    }

    public function test_apensar_e_desapensar_com_o_processo_restrito_sem_nome(): void
    {
        [$t, $id] = $this->scenario();
        $parent = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Inventário', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PRIVATE']);
        $t['client']->post("/matters/$id/attach-to", ['parentId' => $parent->id])->assertSuccessful();
        $change = $this->changes($t, $id)['parentMatterId'] ?? null;
        $this->assertNotNull($change, 'O apenso não entrou no histórico');
        $this->assertSame(['Apensado a', null, 'Inventário', false], [$change['label'], $change['beforeText'], $change['afterText'], $change['restorable']]);
        $other = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $this->assertSame('Processo restrito', $this->changes($other, $id)['parentMatterId']['afterText']);

        $t['client']->del("/matters/$id/attach")->assertSuccessful();
        $change = $this->changes($t, $id)['parentMatterId'];
        $this->assertSame(['Inventário', null], [$change['beforeText'], $change['afterText']]);
    }

    public function test_responsavel_que_saiu_do_escritorio(): void
    {
        [$t, $id] = $this->scenario();
        $left = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        Matter::admin()->where('id', $id)->update(['responsibleId' => $left['user']->id]);
        $consultation = Consultation::admin()->create(['tenantId' => $t['tenant']->id, 'subject' => 'Rescisão', 'clientIds' => [], 'responsibleId' => $left['user']->id, 'createdById' => $t['user']->id]);
        $membershipId = Membership::admin()->where('tenantId', $t['tenant']->id)->where('userId', $left['user']->id)->value('id');
        $t['client']->del("/office/members/$membershipId")->assertOk();
        $change = $this->changes($t, $id)['responsibleId'] ?? null;
        $this->assertNotNull($change, 'A troca do responsável que saiu não entrou no histórico');
        $this->assertSame([$left['user']->name, $t['user']->name, $t['user']->id], [$change['beforeText'], $change['afterText'], $change['actorId']]);
        $change = $this->changes($t, $consultation->id, 'CONSULTATION')['responsibleId'] ?? null;
        $this->assertSame([$left['user']->name, $t['user']->name], [$change['beforeText'] ?? null, $change['afterText'] ?? null]);
    }

    public function test_equipe_excluida(): void
    {
        [$t, $id] = $this->scenario();
        $team = $t['client']->post('/office/teams', ['name' => 'Cível', 'memberIds' => [$t['user']->id]])->assertSuccessful()->json('id');
        Matter::admin()->where('id', $id)->update(['status' => 'CLOSED', 'responsibleId' => null, 'responsibleTeamId' => $team, 'visibility' => 'TEAM', 'teamId' => $team]);
        $t['client']->del("/office/teams/$team")->assertStatus(204);
        $changes = $this->changes($t, $id);
        $this->assertSame([null, $t['user']->name], [$changes['responsibleId']['beforeText'] ?? null, $changes['responsibleId']['afterText'] ?? null]);
        foreach (['responsibleTeamId', 'teamId'] as $field) {
            $this->assertSame([$team, null], [$changes[$field]['before'] ?? null, $changes[$field]['after'] ?? null], $field);
        }
    }

    public function test_contatos_mesclados(): void
    {
        [$t, $id, $roles, $client] = $this->scenario();
        $other = $t['client']->post('/matters', ['type' => 'CASE', 'responsibleId' => $t['user']->id, 'parties' => [['contactId' => $client->id, 'roleId' => $roles['Autor'], 'isClient' => true, 'isMainClient' => true]]])->assertStatus(201)->json('id');
        $keep = $this->contact($t, 'Ana Maria Autora');
        $t['client']->post('/contacts/merge', ['keepId' => $keep->id, 'mergeIds' => [$client->id]])->assertOk();
        foreach ([$id, $other] as $matterId) {
            $change = $this->changes($t, $matterId)['parties'] ?? null;
            $this->assertNotNull($change, 'A parte mesclada não entrou no histórico');
            $this->assertSame(
                ['Ana Autora (Autor, polo ativo, cliente principal)', 'Ana Maria Autora (Autor, polo ativo, cliente principal)'],
                [$change['beforeText'], $change['afterText']],
            );
        }
        $this->assertSame('Ana Maria Autora x Rita Ré', $this->changes($t, $id)['title']['afterText']);
    }

    public function test_processo_principal_excluido_e_restaurado(): void
    {
        [$t, $id] = $this->scenario();
        $parent = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Inventário', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
        $t['client']->post("/matters/$id/attach-to", ['parentId' => $parent->id])->assertSuccessful();
        $t['client']->del("/matters/{$parent->id}")->assertSuccessful();
        $change = $this->changes($t, $id)['parentMatterId'];
        $this->assertSame([$parent->id, null], [$change['before'], $change['after']], 'A exclusão do principal não entrou no histórico do apenso');
        $t['client']->post("/trash/MATTER/{$parent->id}/restore")->assertSuccessful();
        $change = $this->changes($t, $id)['parentMatterId'];
        $this->assertSame([null, $parent->id], [$change['before'], $change['after']], 'A restauração do principal não entrou no histórico do apenso');
    }

    public function test_tribunal_trazido_pela_importacao_da_busca(): void
    {
        [$t, $id] = $this->scenario();
        $court = Court::admin()->firstOrCreate(['code' => 'TJSP'], ['name' => 'Tribunal de Justiça de São Paulo', 'kind' => 'JUSTICA_ESTADUAL']);
        $monitor = LawsuitMonitor::admin()->create([
            'tenantId' => $t['tenant']->id, 'mode' => 'CNJ', 'status' => 'FOUND', 'cnjNumber' => self::CNJ, 'createdById' => $t['user']->id,
            'result' => [['cnjNumber' => self::CNJ, 'courtCode' => 'TJSP', 'title' => 'x', 'parties' => [], 'movements' => []]],
        ]);
        $t['client']->post("/lawsuit-monitors/{$monitor->id}/import", ['resultIndex' => 0])->assertOk();
        $change = $this->changes($t, $id)['courtId'] ?? null;
        $this->assertSame([null, $court->code, 'IMPORT'], [$change['beforeText'] ?? null, $change['afterText'] ?? null, $change['source'] ?? null]);
    }

    public function test_escolhas_do_contato_aparecem_pelo_nome(): void
    {
        $t = $this->createTenantWithOwner();
        $contact = $this->contact($t, 'Ana Souza');
        $t['client']->put("/contacts/{$contact->id}", ['name' => 'Ana Souza', 'kind' => 'PERSON', 'gender' => 'F', 'maritalStatus' => 'SINGLE'])->assertOk();
        $text = array_column($t['client']->get("/history/CONTACT/{$contact->id}")->assertOk()->json(), 'afterText', 'field');
        $this->assertSame(['Feminino', 'Solteiro(a)'], [$text['gender'], $text['maritalStatus']]);
    }

    public function test_titulo_nao_oferece_restaurar_porque_vem_das_partes(): void
    {
        [$t, $id] = $this->scenario();
        $this->bulk($t, ['action' => 'CHANGE_CLIENT', 'ids' => [$id], 'params' => ['clientId' => $this->contact($t, 'Nova Cliente')->id]]);
        // Partes mudadas pela edição guardam o título anterior; restaurá-lo responderia sucesso sem mudar nada.
        $this->app->make(AuditService::class)->log(['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $id, 'tenantId' => $t['tenant']->id, 'before' => ['title' => 'Ana Autora x Rita Ré'], 'after' => ['title' => Matter::admin()->find($id)->title]]);
        $change = $this->changes($t, $id)['title'];
        $this->assertFalse($change['restorable']);
        $t['client']->post("/history/MATTER/$id/restore", ['auditId' => $change['auditId'], 'field' => 'title'])->assertStatus(422);
    }
}
