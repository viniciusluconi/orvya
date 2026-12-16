<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\StakeholderRole;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Linha que se expande nas listas de Processos e Contatos: resumo leve, carregado sob demanda, com as permissões da lista. */
class RecordPeekTest extends TestCase
{
    use AsaasFixtures;

    public function test_processo_traz_prazos_e_audiencias_cobrancas_em_aberto_e_partes(): void
    {
        $t = $this->office();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $client = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Ana Cliente', 'isClient' => true, 'createdById' => $u]);
        $other = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'COMPANY', 'name' => 'Banco Réu', 'isClient' => false, 'createdById' => $u]);
        $role = StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Réu']);
        $m = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Ação '.self::uid(), 'status' => 'ACTIVE', 'visibility' => 'PUBLIC', 'responsibleId' => $u, 'createdById' => $u]);
        MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'contactId' => $other->id, 'isClient' => false, 'roleId' => $role->id]);
        MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'contactId' => $client->id, 'isClient' => true, 'isMainClient' => true]);
        $act = static fn (string $type, string $title, array $extra) => Activity::admin()->create($extra + ['tenantId' => $tenantId, 'type' => $type, 'title' => $title, 'responsibleId' => $u, 'createdById' => $u, 'matterId' => $m->id]);
        $act('DEADLINE', 'Contestação', ['dueDate' => Carbon::parse('2026-01-10')]);
        $act('HEARING', 'Audiência de conciliação', ['startAt' => Carbon::now()->addDays(10)]);
        $act('DEADLINE', 'Prazo cumprido', ['dueDate' => Carbon::parse('2026-01-05'), 'status' => 'DONE']);
        $act('TASK', 'Tarefa comum', ['dueDate' => Carbon::parse('2026-01-01')]);
        $category = FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->where('name', 'Honorários')->firstOrFail();
        $entry = static fn (string $description, array $extra = []) => FinancialEntry::admin()->create($extra + ['tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse('2026-12-01'), 'description' => $description, 'value' => '200.00', 'categoryId' => $category->id, 'accountId' => $t['account']->id, 'matterId' => $m->id, 'counterpartId' => $client->id, 'createdById' => $u]);
        $entry('Parcela 1');
        $entry('Parcela 2', ['value' => '300.50', 'dueDate' => Carbon::parse('2027-01-01')]);
        $entry('Paga', ['settled' => true]);
        $entry('Cancelada', ['chargeStatus' => 'CANCELED']);
        $entry('Despesa', ['direction' => 'OUT']);

        $res = $t['client']->get("/matters/{$m->id}/peek")->assertStatus(200);
        $this->assertSame(2, $res->json('deadlines.total'));
        $this->assertSame(['Contestação', 'Audiência de conciliação'], array_column($res->json('deadlines.items'), 'title'));
        $this->assertTrue($res->json('deadlines.items.0.overdue'));
        $this->assertSame(2, $res->json('charges.total'));
        $this->assertSame('500.50', $res->json('charges.value'));
        // 2026-12-01 já passou: a parcela 1 está vencida; a parcela 2 (2027) não.
        $this->assertSame(['total' => 1, 'value' => '200.00'], $res->json('charges.overdue'));
        $this->assertSame(['Parcela 1', 'Parcela 2'], array_column($res->json('charges.items'), 'description'));
        $this->assertSame(['Ana Cliente', 'Banco Réu'], array_column($res->json('parties.items'), 'name'));
        $this->assertSame('Réu', $res->json('parties.items.1.roleName'));

        // Sem acesso ao financeiro: o bloco de cobranças não vem.
        $member = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $this->assertNull($member['client']->get("/matters/{$m->id}/peek")->assertStatus(200)->json('charges'));
        // Processo privado de outro: 404, como a ficha.
        $private = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Privado', 'visibility' => 'PRIVATE', 'responsibleId' => $u, 'createdById' => $u]);
        $member['client']->get("/matters/{$private->id}/peek")->assertStatus(404);

        $contact = $t['client']->get("/contacts/{$client->id}/peek")->assertStatus(200);
        $this->assertSame([$m->id], array_column($contact->json('matters.items'), 'id'));
        $this->assertSame(2, $contact->json('charges.total'));
        $other = $this->createTenantWithOwner();
        $other['client']->get("/contacts/{$client->id}/peek")->assertStatus(404);
        $other['client']->get("/matters/{$m->id}/peek")->assertStatus(404);
    }

    public function test_contato_so_lista_os_processos_que_o_usuario_ve(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $c = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true, 'createdById' => $u]);
        $mk = static function (string $title, string $visibility, string $status = 'ACTIVE') use ($tenantId, $u, $c) {
            $m = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => $title, 'status' => $status, 'visibility' => $visibility, 'responsibleId' => $u, 'createdById' => $u]);
            MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'contactId' => $c->id, 'isClient' => true]);

            return $m;
        };
        $closed = $mk('Encerrado', 'PUBLIC', 'CLOSED');
        $active = $mk('Ativo', 'PUBLIC');
        $mk('Privado', 'PRIVATE');
        $member = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $res = $member['client']->get("/contacts/{$c->id}/peek")->assertStatus(200);
        $this->assertSame(2, $res->json('matters.total'));
        $this->assertSame(1, $res->json('matters.active'));
        $this->assertSame([$active->id, $closed->id], array_column($res->json('matters.items'), 'id'));
        $this->assertNull($res->json('charges'));
        $this->assertSame(3, $t['client']->get("/contacts/{$c->id}/peek")->json('matters.total'));

        // Atendimentos ativos do contato: quem espera o escritório primeiro; o encerrado não entra.
        $mkc = static fn (string $subject, ?string $waiting, string $status = 'ACTIVE') => Consultation::admin()->create([
            'tenantId' => $tenantId, 'subject' => $subject, 'clientIds' => [$c->id], 'responsibleId' => $u, 'createdById' => $u,
            'status' => $status, 'waitingOn' => $waiting, 'waitingSince' => $waiting ? Carbon::now() : null, 'lastNoteAt' => Carbon::now(),
        ]);
        $mkc('Sem espera', null);
        $mkc('Aguardando o cliente', 'CLIENT');
        $mkc('Aguardando o escritório', 'OFFICE');
        $mkc('Encerrado', null, 'CLOSED');
        $peek = $t['client']->get("/contacts/{$c->id}/peek")->assertStatus(200);
        $this->assertSame(3, $peek->json('consultations.total'));
        $this->assertSame(['Aguardando o escritório', 'Aguardando o cliente', 'Sem espera'], array_column($peek->json('consultations.items'), 'subject'));
        $this->assertSame('OFFICE', $peek->json('consultations.items.0.waitingOn'));
    }
}
