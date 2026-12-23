<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Services\SettingsService;
use App\Models\Activity;
use App\Models\Bill;
use App\Models\CaptainContactInsight;
use App\Models\CaptainUsage;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\StakeholderRole;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficePolicy;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Tests\TestCase;

/**
 * Insights do cliente pelo Assistente (motor falso): tópicos com fontes clicáveis, guardados por pessoa, crédito por
 * pedido, pendências e cobranças vencidas lidas na hora, e o que cada um vê (processo restrito, segredo, financeiro).
 */
class CaptainContactInsightsTest extends TestCase
{
    private FakeOfficeLlm $llm;

    protected function setUp(): void
    {
        parent::setUp();
        $this->llm = new FakeOfficeLlm;
        $this->app->instance(OfficeLlm::class, $this->llm);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', ['enabled' => true])->assertOk();
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->remove(OfficePolicy::KEY);
        app(SettingsService::class)->remove(CaptainSettings::KEY);
        parent::tearDown();
    }

    /** @return array{0: array<string, mixed>, 1: Contact, 2: array<string, Matter>, 3: Consultation, 4: Activity, 5: Bill} */
    private function scenario(): array
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $u = $t['user']->id;
        $client = Contact::admin()->create(['tenantId' => $tid, 'kind' => 'PERSON', 'name' => 'Maria Cliente', 'isClient' => true, 'createdById' => $u]);
        $role = StakeholderRole::admin()->create(['tenantId' => $tid, 'name' => 'Autor']);
        $matters = [];
        foreach (['open' => ['Maria x Banco', 'PUBLIC', false], 'private' => ['Maria x Empresa sigilosa', 'PRIVATE', false], 'secret' => ['Maria x Segredo', 'PUBLIC', true]] as $key => [$title, $visibility, $secret]) {
            $matters[$key] = Matter::admin()->create(['tenantId' => $tid, 'type' => 'CASE', 'title' => $title, 'status' => 'ACTIVE', 'visibility' => $visibility, 'judicialSecrecy' => $secret, 'responsibleId' => $u, 'createdById' => $u]);
            MatterParty::admin()->create(['tenantId' => $tid, 'matterId' => $matters[$key]->id, 'contactId' => $client->id, 'roleId' => $role->id, 'isClient' => true]);
        }
        // O processo mexido por último vem primeiro ([P1]).
        Matter::admin()->where('id', $matters['open']->id)->update(['updatedAt' => Carbon::now()->addMinute()]);
        $consultation = Consultation::admin()->create(['tenantId' => $tid, 'subject' => 'Revisão do contrato', 'clientIds' => [$client->id], 'responsibleId' => $u, 'createdById' => $u, 'waitingOn' => 'CLIENT', 'waitingSince' => Carbon::now()->subDays(5)]);
        $deadline = Activity::admin()->create(['tenantId' => $tid, 'type' => 'DEADLINE', 'title' => 'Réplica', 'status' => 'OPEN', 'dueDate' => Carbon::now()->subDays(2)->toDateString(), 'matterId' => $matters['open']->id, 'responsibleId' => $u, 'createdById' => $u]);
        $bill = Bill::admin()->create(['tenantId' => $tid, 'clientId' => $client->id, 'number' => 7, 'issueDate' => Carbon::now()->subDays(40)->toDateString(), 'dueDate' => Carbon::now()->subDays(10)->toDateString(), 'grossValue' => '350', 'taxes' => [], 'netValue' => '350', 'status' => 'OPEN']);

        return [$t, $client, $matters, $consultation, $deadline, $bill];
    }

    private function answer(): void
    {
        $this->llm->script = [['text' => "```json\n".json_encode(['topicos' => [
            ['titulo' => 'Prazo de réplica vencido', 'detalhe' => 'A réplica venceu.', 'acao' => 'Conferir se a réplica foi protocolada', 'fontes' => ['T1', 'P1', 'X9']],
            ['titulo' => 'Atendimento parado', 'detalhe' => 'Aguardando a cliente.', 'acao' => 'Ligar para a cliente', 'fontes' => ['[A1]']],
            ['titulo' => '', 'detalhe' => 'sem título sai'],
        ]])."\n```"]];
    }

    public function test_gera_topicos_com_fontes_guarda_por_pessoa_e_le_pendencias_e_cobrancas(): void
    {
        [$t, $client, $matters, $consultation, $deadline, $bill] = $this->scenario();
        $this->answer();
        $r = $t['client']->post("/captain/tasks/contacts/{$client->id}")->assertOk();
        $this->assertSame(['Prazo de réplica vencido', 'Atendimento parado'], array_column($r->json('insight.topics'), 'title'));
        $this->assertSame([['type' => 'ACTIVITY', 'id' => $deadline->id], ['type' => 'MATTER', 'id' => $matters['open']->id]], array_map(static fn ($s) => ['type' => $s['type'], 'id' => $s['id']], $r->json('insight.topics.0.sources')));
        $this->assertSame("/app/consultations/{$consultation->id}", $r->json('insight.topics.1.sources.0.link'));
        $this->assertSame(['1 processo em segredo de justiça ficou de fora.'], $r->json('insight.notes'));
        $this->assertSame([[$deadline->id, true]], array_map(static fn ($p) => [$p['id'], $p['overdue']], $r->json('pending')));
        $this->assertSame([$bill->id], array_column($r->json('overdueCharges'), 'id'));
        $prompt = $this->llm->calls[0]['messages'][0]['content'];
        // Os dois processos visíveis entram; o de segredo de justiça, não.
        $this->assertSame(2, preg_match_all('/^\[P\d+\] /m', $prompt));
        $this->assertStringContainsString('aguardando o cliente', $prompt);
        $this->assertStringNotContainsString('350', $prompt, 'O financeiro não vai para o modelo');
        $this->assertSame(1, CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->where('status', 'OK')->count());

        // Ler de novo não gasta resposta.
        $calls = count($this->llm->calls);
        $stored = $t['client']->get("/captain/contacts/{$client->id}/insights")->assertOk();
        $this->assertSame(['Prazo de réplica vencido', 'Atendimento parado'], array_column($stored->json('insight.topics'), 'title'));
        $this->assertNotNull($stored->json('insight.at'));
        $this->assertCount($calls, $this->llm->calls);

        $this->assertFalse($stored->json('stale'));
        $this->assertSame("/app/financial/bills?bill={$bill->id}", $stored->json('overdueCharges.0.link'));

        // Registro que deixou de ser visível (aqui, a atividade excluída): o insight inteiro sai e a tela pede para gerar.
        Activity::admin()->where('id', $deadline->id)->update(['deletedAt' => Carbon::now()]);
        $after = $t['client']->get("/captain/contacts/{$client->id}/insights")->assertOk();
        $this->assertNull($after->json('insight'));
        $this->assertTrue($after->json('stale'));
    }

    public function test_atendimento_e_atividade_de_processo_em_segredo_nao_vao_para_o_modelo(): void
    {
        [$t, $client, $matters] = $this->scenario();
        $tid = $t['tenant']->id;
        $u = $t['user']->id;
        Consultation::admin()->create(['tenantId' => $tid, 'subject' => 'Conversa do segredo', 'clientIds' => [$client->id], 'matterId' => $matters['secret']->id, 'responsibleId' => $u, 'createdById' => $u]);
        Activity::admin()->create(['tenantId' => $tid, 'type' => 'TASK', 'title' => 'Tarefa do segredo', 'status' => 'OPEN', 'dueDate' => Carbon::now()->addDay()->toDateString(), 'matterId' => $matters['secret']->id, 'responsibleId' => $u, 'createdById' => $u]);
        $this->answer();
        $r = $t['client']->post("/captain/tasks/contacts/{$client->id}")->assertOk();
        $prompt = end($this->llm->calls)['messages'][0]['content'];
        $this->assertStringNotContainsString('Conversa do segredo', $prompt);
        $this->assertStringNotContainsString('Tarefa do segredo', $prompt);
        $this->assertNotContains('Tarefa do segredo', array_column($r->json('pending'), 'title'));
    }

    public function test_cliente_com_muitos_processos_diz_quantos_ficaram_de_fora(): void
    {
        [$t, $client, $matters] = $this->scenario();
        $u = $t['user']->id;
        $role = StakeholderRole::admin()->where('tenantId', $t['tenant']->id)->firstOrFail();
        for ($i = 1; $i <= 20; $i++) {
            $m = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => "Execução $i", 'responsibleId' => $u, 'createdById' => $u]);
            MatterParty::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $m->id, 'contactId' => $client->id, 'roleId' => $role->id, 'isClient' => true]);
            Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'TASK', 'title' => "Providência $i", 'status' => 'OPEN', 'matterId' => $matters['open']->id, 'responsibleId' => $u, 'createdById' => $u]);
        }
        $this->answer();
        $r = $t['client']->post("/captain/tasks/contacts/{$client->id}")->assertOk();
        // 22 visíveis fora do segredo (dois do cenário e estes 20): o modelo e a pessoa sabem que dois ficaram de fora.
        $this->assertStringContainsString('<processos total="22" enviados="20">', end($this->llm->calls)['messages'][0]['content']);
        $this->assertContains('O cliente tem 22 processos: o Assistente considerou 20, os ativos e os atualizados mais recentemente primeiro.', $r->json('insight.notes'));
        $this->assertStringContainsString('<atividades_em_aberto total="21" enviadas="21">', end($this->llm->calls)['messages'][0]['content']);
    }

    public function test_evento_de_dia_inteiro_vai_ao_modelo_sem_hora(): void
    {
        [$t, $client, $matters] = $this->scenario();
        Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'EVENT', 'title' => 'Reunião anual', 'status' => 'OPEN', 'allDay' => true, 'startAt' => Carbon::parse('2027-01-20 03:00:00'), 'dueDate' => '2027-01-20', 'matterId' => $matters['open']->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->answer();
        $t['client']->post("/captain/tasks/contacts/{$client->id}")->assertOk();
        $prompt = end($this->llm->calls)['messages'][0]['content'];
        $this->assertMatchesRegularExpression('/Reunião anual; 20\/01\/2027 \(dia inteiro\)/u', $prompt);
    }

    public function test_cada_um_ve_o_seu_sem_processo_restrito_nem_financeiro_e_isolamento(): void
    {
        [$t, $client, $matters] = $this->scenario();
        $this->answer();
        $t['client']->post("/captain/tasks/contacts/{$client->id}")->assertOk();

        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $read = $member['client']->get("/captain/contacts/{$client->id}/insights")->assertOk();
        $this->assertNull($read->json('insight'), 'O insight é de quem gerou');
        $this->assertNull($read->json('overdueCharges'), 'Sem acesso ao financeiro, sem cobranças');
        $this->answer();
        $member['client']->post("/captain/tasks/contacts/{$client->id}")->assertOk();
        $prompt = end($this->llm->calls)['messages'][0]['content'];
        $this->assertSame(1, preg_match_all('/^\[P\d+\] /m', $prompt), 'O processo privado de outra pessoa fica de fora');
        $this->assertSame(2, CaptainContactInsight::admin()->where('contactId', $client->id)->count());

        $other = $this->createTenantWithOwner();
        $other['client']->get("/captain/contacts/{$client->id}/insights")->assertStatus(404);
        $seen = Ctx::runAsTenant($other['tenant']->id, static fn () => Db::tx(static fn () => Database::connection('pgsql')->table('CaptainContactInsight')->where('contactId', $client->id)->count()));
        $this->assertSame(0, $seen);
    }
}
