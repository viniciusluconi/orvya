<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\StakeholderRole;
use Tests\TestCase;

/** Cartões do Assistente que mexem em processos, contatos e atividades: o cartão mostra o que é gravado, e só isso. */
class CaptainEscritasTest extends TestCase
{
    use CaptainCartoes;

    protected function setUp(): void
    {
        parent::setUp();
        $this->startCaptain();
    }

    protected function tearDown(): void
    {
        $this->stopCaptain();
        parent::tearDown();
    }

    /** @param array<string, mixed> $t @param array<string, mixed> $data */
    private static function matter(array $t, array $data = []): Matter
    {
        return Matter::admin()->create($data + ['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Souza x Banco', 'instance' => 'FIRST', 'visibility' => 'PUBLIC', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
    }

    /** @param array<string, mixed> $data */
    private static function contact(array $t, string $name, array $data = []): Contact
    {
        return Contact::admin()->create($data + ['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $t['user']->id]);
    }

    /** @param array<string, mixed> $data */
    private static function party(array $t, Matter $m, Contact $c, array $data = []): MatterParty
    {
        return MatterParty::admin()->create($data + ['tenantId' => $t['tenant']->id, 'matterId' => $m->id, 'contactId' => $c->id]);
    }

    public function test_editar_processo_mostra_e_grava_o_mesmo(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, ['subject' => 'Cobrança', 'notes' => 'Primeira nota']);
        self::party($t, $m, self::contact($t, 'Maria Souza'), ['isClient' => true, 'isMainClient' => true, 'roleId' => StakeholderRole::admin()->whereNull('tenantId')->where('name', 'Autor')->firstOrFail()->id]);
        $long = trim(str_repeat('Texto longo da anotação. ', 60));

        $p = $this->card($t['client'], 'editar_processo', ['id' => $m->id, 'assunto' => 'Indenização', 'juizo' => '3ª vara civel', 'valorCausa' => 'R$ 15.000,50', 'acrescentarObservacao' => $long, 'situacao' => 'encerrado']);
        $lines = self::lines($p['card']);
        $this->assertSame('Cobrança -> Indenização', $lines['Assunto']);
        $this->assertSame('— -> R$ 15.000,50', $lines['Valor da causa']);
        $this->assertSame('Ativo -> Encerrado', $lines['Situação']);
        // O texto vai inteiro ao cartão, e não só o começo.
        $this->assertSame($long, $lines['Acrescentar às observações']);

        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $m = Matter::admin()->findOrFail($m->id);
        $this->assertSame(['Indenização', '15000.5', 'CLOSED', "Primeira nota\n$long"], [$m->subject, (string) $m->claimValue, $m->status, $m->notes]);
        // O juízo é gravado no formato do Orvya: o cartão já mostrava esse nome.
        $this->assertSame('— -> '.$m->courtDivision, $lines['Juízo']);
        $this->assertNotSame('3ª vara civel', $m->courtDivision);
    }

    public function test_recusado_o_cartao_nada_e_gravado(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, ['subject' => 'Cobrança']);
        $end = $this->answer($t['client'], $this->card($t['client'], 'editar_processo', ['id' => $m->id, 'assunto' => 'Outro']), false);
        $this->assertSame('denied', $end[0]['state']);
        $this->assertSame('Cobrança', Matter::admin()->findOrFail($m->id)->subject);
    }

    public function test_marca_o_cliente_do_processo_importado(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t);
        self::party($t, $m, $bank = self::contact($t, 'Banco Alfa'), ['pole' => 'PASSIVE']);
        self::party($t, $m, $maria = self::contact($t, 'Maria Beta'), ['pole' => 'ACTIVE']);

        $this->assertStringContainsString('qualificação', $this->refusal($t['client'], 'editar_processo', ['id' => $m->id, 'marcarCliente' => 'maria beta']));
        $this->assertStringContainsString('Banco Alfa, Maria Beta', $this->refusal($t['client'], 'editar_processo', ['id' => $m->id, 'marcarCliente' => 'João']));

        $p = $this->card($t['client'], 'editar_processo', ['id' => $m->id, 'marcarCliente' => 'maria beta', 'qualificacaoCliente' => 'Autor', 'assunto' => 'Cobrança']);
        $this->assertSame(['Assunto' => '— -> Cobrança', 'Cliente' => '— -> Maria Beta (Autor)'], self::lines($p['card']));
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $rows = MatterParty::admin()->where('matterId', $m->id)->get()->keyBy('contactId');
        $this->assertSame([true, true, 'Autor', 'ACTIVE'], [$rows[$maria->id]->isClient, $rows[$maria->id]->isMainClient, StakeholderRole::admin()->find($rows[$maria->id]->roleId)?->name, $rows[$maria->id]->pole]);
        $this->assertSame([false, 'PASSIVE'], [$rows[$bank->id]->isClient, $rows[$bank->id]->pole]);
    }

    public function test_caso_nao_promete_campo_que_so_processo_judicial_tem(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, ['type' => 'CASE', 'instance' => null]);
        $error = $this->refusal($t['client'], 'editar_processo', ['id' => $m->id, 'valorCausa' => '80000', 'juizo' => '2º Tabelionato', 'assunto' => 'Inventário']);
        $this->assertSame('Caso não tem estes campos, que são de processo judicial: juízo, valor da causa. Se for importante, registre nas observações.', $error);
        $error = $this->refusal($t['client'], 'criar_processo', ['tipo' => 'caso', 'clientes' => [['nome' => 'Maria', 'qualificacao' => 'Requerente']], 'acao' => 'Inventário']);
        $this->assertStringContainsString('ação', $error);
    }

    public function test_responsavel_e_situacao_no_mesmo_pedido(): void
    {
        $t = $this->createTenantWithOwner();
        $lawyer = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $bruno = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $m = self::matter($t, ['responsibleId' => $lawyer['user']->id]);
        $p = $this->card($lawyer['client'], 'editar_processo', ['id' => $m->id, 'responsavel' => $bruno['user']->name, 'situacao' => 'encerrado']);
        $this->assertSame('done', $this->answer($lawyer['client'], $p)[0]['state']);
        $m = Matter::admin()->findOrFail($m->id);
        $this->assertSame([$bruno['user']->id, 'CLOSED'], [$m->responsibleId, $m->status]);
    }

    public function test_dois_cartoes_do_mesmo_registro_na_mesma_resposta(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t);
        $c = self::contact($t, 'Maria');
        $p = $this->propose($t['client'], [
            ['editar_processo', ['id' => $m->id, 'assunto' => 'Cobrança']], ['editar_processo', ['id' => $m->id, 'acao' => 'Monitória']],
            ['editar_contato', ['id' => $c->id, 'profissao' => 'Médica']], ['editar_contato', ['id' => $c->id, 'apelido' => 'Mari']],
        ]);
        $this->assertSame(['done', 'done', 'done', 'done'], array_column($this->answer($t['client'], $p), 'state'));
        $m = Matter::admin()->findOrFail($m->id);
        $c = Contact::admin()->findOrFail($c->id);
        $this->assertSame(['Cobrança', 'Monitória', 'Médica', 'Mari'], [$m->subject, $m->actionType, $c->profession, $c->nickname]);

        // Outra pessoa mexeu no intervalo: continua recusando.
        $p = $this->card($t['client'], 'editar_processo', ['id' => $m->id, 'assunto' => 'Outro']);
        Matter::admin()->where('id', $m->id)->update(['subject' => 'Da colega', 'version' => $m->version + 1]);
        $end = $this->answer($t['client'], $p)[0];
        $this->assertSame('failed', $end['state']);
        $this->assertStringContainsString('alterado por outra pessoa', $end['error']);
    }

    public function test_mudar_a_situacao_nao_encobre_a_alteracao_da_colega(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, ['notes' => 'Base']);
        $tools = [['editar_processo', ['id' => $m->id, 'situacao' => 'encerrado']], ['editar_processo', ['id' => $m->id, 'acrescentarObservacao' => 'Do Assistente']]];
        $p = $this->propose($t['client'], $tools);
        // Entre o cartão e o OK, uma colega anota no processo.
        Matter::admin()->where('id', $m->id)->update(['notes' => "Base\nDa colega", 'version' => $m->fresh()->version + 1]);
        $end = $this->answer($t['client'], $p);
        $this->assertSame(['done', 'failed'], array_column($end, 'state'));
        $this->assertStringContainsString('alterado por outra pessoa', $end[1]['error']);
        $this->assertSame(['CLOSED', "Base\nDa colega"], [$m->fresh()->status, $m->fresh()->notes]);

        // Sem ninguém no meio, os dois valem.
        $tools[0][1]['situacao'] = 'ativo';
        $this->assertSame(['done', 'done'], array_column($this->answer($t['client'], $this->propose($t['client'], $tools)), 'state'));
        $this->assertSame(['ACTIVE', "Base\nDa colega\nDo Assistente"], [$m->fresh()->status, $m->fresh()->notes]);
    }

    public function test_concluir_e_editar_a_mesma_atividade_na_mesma_resposta(): void
    {
        $t = $this->createTenantWithOwner();
        $task = static fn () => Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'TASK', 'title' => 'Ligar', 'dueDate' => '2027-02-11', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $tools = static fn (Activity $a) => [['mudar_situacao_atividade', ['id' => $a->id, 'situacao' => 'concluida', 'resultado' => 'Atendeu']], ['editar_atividade', ['id' => $a->id, 'descricao' => 'Falei com o cliente']]];
        foreach ([false, true] as $reverse) {
            $a = $task();
            $end = $this->answer($t['client'], $this->propose($t['client'], $reverse ? array_reverse($tools($a)) : $tools($a)));
            $this->assertSame(['done', 'done'], array_column($end, 'state'), (string) json_encode($end, JSON_UNESCAPED_UNICODE));
            $a = $a->fresh();
            $this->assertSame(['DONE', 'Atendeu'], [$a->status, $a->completionResult]);
            $this->assertStringContainsString('Falei com o cliente', (string) $a->description);
        }

        // Com a alteração de uma colega entre o cartão e o OK, a edição continua recusada.
        $a = $task();
        $p = $this->propose($t['client'], $tools($a));
        Activity::admin()->where('id', $a->id)->update(['description' => 'Da colega', 'version' => $a->fresh()->version + 1]);
        $end = $this->answer($t['client'], $p);
        $this->assertSame(['done', 'failed'], array_column($end, 'state'));
        $this->assertStringContainsString('alterada por outra pessoa', $end[1]['error']);
        $this->assertSame('Da colega', $a->fresh()->description);
    }

    /** @return list<Activity> */
    private static function tasks(array $t, int $n): array
    {
        return array_map(static fn (int $i) => Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'TASK', 'title' => "Tarefa $i", 'dueDate' => '2027-02-11', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]), range(1, $n));
    }

    public function test_lote_tem_um_cartao_por_item_e_uma_autorizacao_so(): void
    {
        $t = $this->createTenantWithOwner();
        $bruno = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        // Mais que os 20 que a decisão aceitava antes do lote.
        $ids = array_map(static fn (Activity $a) => $a->id, self::tasks($t, 25));
        $p = $this->propose($t['client'], [['fazer_em_lote', ['ferramenta' => 'editar_atividade', 'ids' => [...$ids, $ids[0], 'nao-existe'], 'dados' => ['responsavel' => $bruno['user']->name]]]]);
        $this->assertCount(25, $p['cards']);
        $this->assertCount(1, array_unique(array_column($p['cards'], 'group')));
        $this->assertCount(25, array_unique(array_column($p['cards'], 'callId')));

        $this->assertSame(['done'], array_values(array_unique(array_column($this->answer($t['client'], $p), 'state'))));
        $this->assertSame(25, Activity::admin()->whereIn('id', $ids)->where('responsibleId', $bruno['user']->id)->count());

        // O modelo fez um pedido só e recebe um resultado só, com o que ficou de fora.
        $messages = end($this->llm->calls)['messages'];
        $results = array_values(array_filter(end($messages)['content'], static fn ($b) => $b['type'] === 'tool_result'));
        $this->assertCount(1, $results);
        $this->assertStringNotContainsString('#', $results[0]['tool_use_id']);
        $this->assertStringContainsString('Feitas: 25.', $results[0]['content']);
        $this->assertStringContainsString('nao-existe', $results[0]['content']);
    }

    public function test_lote_grava_so_o_que_a_pessoa_deixou_marcado(): void
    {
        $t = $this->createTenantWithOwner();
        [$a, $b, $c] = self::tasks($t, 3);
        $p = $this->propose($t['client'], [
            ['fazer_em_lote', ['ferramenta' => 'mudar_situacao_atividade', 'ids' => [$a->id, $b->id], 'dados' => ['situacao' => 'concluida']]],
            ['fazer_em_lote', ['ferramenta' => 'editar_atividade', 'dados' => ['prioridade' => 1], 'itens' => [['id' => $c->id, 'prioridade' => 3]]]],
        ]);
        // Os dois lotes da mesma resposta são autorizados juntos.
        $this->assertCount(1, array_unique(array_column($p['cards'], 'group')));
        $this->llm->script = [['text' => 'Pronto.']];
        $decisions = array_map(static fn ($card) => ['callId' => $card['callId'], 'approved' => $card['item'] !== 'Tarefa 2'], $p['cards']);
        $t['client']->post("/captain/chat/messages/{$p['messageId']}/decide", ['decisions' => $decisions])->assertOk()->streamedContent();
        $this->assertSame(['DONE', 'OPEN'], [$a->fresh()->status, $b->fresh()->status]);
        // O argumento do item vale sobre o que é comum a todos.
        $this->assertSame(3, (int) $c->fresh()->priority);
    }

    public function test_lote_sem_nenhum_item_possivel_volta_ao_assistente_sem_cartao(): void
    {
        $t = $this->createTenantWithOwner();
        [$a] = self::tasks($t, 1);
        $this->assertStringContainsString('já está aberta', $this->refusal($t['client'], 'fazer_em_lote', ['ferramenta' => 'mudar_situacao_atividade', 'ids' => [$a->id], 'dados' => ['situacao' => 'aberta']]));
        $this->assertStringContainsString('inválida', $this->refusal($t['client'], 'fazer_em_lote', ['ferramenta' => 'fazer_em_lote', 'ids' => [$a->id]]));
        $this->assertStringContainsString('até 100', $this->refusal($t['client'], 'fazer_em_lote', ['ferramenta' => 'criar_atividade', 'itens' => array_map(static fn ($i) => ['titulo' => "T $i"], range(1, 101))]));
    }

    public function test_todas_as_partes_do_pedido_entram_no_processo(): void
    {
        $t = $this->createTenantWithOwner();
        $p = $this->card($t['client'], 'criar_processo', ['clientes' => array_map(static fn ($i) => ['nome' => "Autor $i", 'qualificacao' => 'Reclamante'], range(1, 25)), 'envolvidos' => [['nome' => 'Fábrica', 'qualificacao' => 'Reclamado']]]);
        $this->assertStringContainsString('Autor 25', (string) self::lines($p['card'])['Clientes']);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $this->assertSame(26, MatterParty::admin()->where('tenantId', $t['tenant']->id)->count());
    }

    public function test_processo_com_parte_na_lixeira_continua_editavel(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, ['status' => 'CLOSED']);
        self::party($t, $m, $c = self::contact($t, 'Maria Souza'), ['isClient' => true, 'isMainClient' => true, 'roleId' => StakeholderRole::admin()->whereNull('tenantId')->where('name', 'Autor')->firstOrFail()->id]);
        $t['client']->del("/contacts/{$c->id}")->assertStatus(204);
        $p = $this->card($t['client'], 'editar_processo', ['id' => $m->id, 'observacoes' => 'Autos arquivados na caixa 12']);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $this->assertSame([$c->id], MatterParty::admin()->where('matterId', $m->id)->pluck('contactId')->all());

        // Pôr um contato excluído como parte nova continua recusado.
        $gone = self::contact($t, 'Outro', ['deletedAt' => now()]);
        $role = StakeholderRole::admin()->whereNull('tenantId')->where('name', 'Autor')->firstOrFail()->id;
        $t['client']->put("/matters/{$m->id}", ['type' => 'LAWSUIT', 'instance' => 'FIRST', 'responsibleId' => $t['user']->id, 'parties' => [['contactId' => $gone->id, 'roleId' => $role, 'isClient' => true]]])->assertStatus(422);
    }

    public function test_o_que_ja_se_sabe_que_nao_da_e_recusado_antes_do_cartao(): void
    {
        $t = $this->createTenantWithOwner();
        $monitored = self::matter($t, ['cnjNumber' => '10001236420268260100', 'isMonitored' => true, 'monitorStatus' => 'LINKED']);
        $this->assertSame('Dados inválidos: número CNJ: Desvincule o processo do tribunal antes de alterar o número CNJ ou o tribunal.', $this->refusal($t['client'], 'editar_processo', ['id' => $monitored->id, 'cnj' => '10001253420268260100']));

        $full = self::contact($t, 'Maria', ['comments' => str_repeat('a', 4990)]);
        $this->assertStringContainsString('5.000 caracteres', $this->refusal($t['client'], 'editar_contato', ['id' => $full->id, 'acrescentarObservacao' => 'O cliente pediu para NÃO ligar no celular']));
    }

    /** O responsável que saiu do escritório não impede corrigir o resto do processo, como na ficha. */
    public function test_processo_de_quem_saiu_do_escritorio_aceita_a_edicao_dos_outros_dados(): void
    {
        $t = $this->createTenantWithOwner();
        $gone = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $orphan = self::matter($t, ['responsibleId' => $gone['user']->id]);
        Membership::admin()->where('tenantId', $t['tenant']->id)->where('userId', $gone['user']->id)->update(['status' => 'INACTIVE']);
        $p = $this->card($t['client'], 'editar_processo', ['id' => $orphan->id, 'assunto' => 'Novo']);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $saved = Matter::admin()->findOrFail($orphan->id);
        $this->assertSame(['Novo', $gone['user']->id], [$saved->subject, $saved->responsibleId]);
    }

    public function test_exclusoes_pelo_cartao(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t);
        $c = self::contact($t, 'Maria Souza');
        self::party($t, $m, $c, ['isClient' => true, 'isMainClient' => true]);
        $deadline = Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'DEADLINE', 'title' => 'Contestação', 'dueDate' => '2027-02-10', 'matterId' => $m->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $task = Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'TASK', 'title' => 'Ligar', 'dueDate' => '2027-02-11', 'matterId' => $m->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);

        // Contato de processo ativo não sai, e o motivo vem antes do cartão.
        $this->assertStringContainsString('parte de 1 processo ativo', $this->refusal($t['client'], 'excluir_contato', ['id' => $c->id]));

        $p = $this->card($t['client'], 'excluir_atividade', ['id' => $task->id]);
        $this->assertSame(['Ligar', true, ['Data' => '11/02/2027', 'Processo' => 'Maria Souza']], [$p['card']['item'], $p['card']['danger'], self::lines($p['card'])]);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $this->assertNotNull(Activity::admin()->findOrFail($task->id)->deletedAt);

        $account = FinancialAccount::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Conta', 'kind' => 'BANK', 'isDefault' => true]);
        $category = FinancialCategory::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Honorários', 'color' => '#2781F6', 'allowsEntries' => true]);
        $entry = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => '2027-01-10', 'description' => 'Honorários', 'value' => '900.00', 'categoryId' => $category->id, 'accountId' => $account->id, 'matterId' => $m->id, 'createdById' => $t['user']->id]);
        $this->assertSame('Não é possível excluir processos com lançamentos financeiros vinculados.', $this->refusal($t['client'], 'excluir_processo', ['id' => $m->id]));
        FinancialEntry::admin()->where('id', $entry->id)->update(['deletedAt' => now()]);

        $p = $this->card($t['client'], 'excluir_processo', ['id' => $m->id]);
        $this->assertSame(['Maria Souza', true, ['Prazos e audiências em aberto' => '1']], [$p['card']['item'], $p['card']['danger'], self::lines($p['card'])]);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $this->assertNotNull(Matter::admin()->findOrFail($m->id)->deletedAt);
        $this->assertNotNull(Activity::admin()->findOrFail($deadline->id)->deletedAt);

        $p = $this->card($t['client'], 'excluir_contato', ['id' => $c->id]);
        $this->assertSame('Maria Souza', $p['card']['item']);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $this->assertNotNull(Contact::admin()->findOrFail($c->id)->deletedAt);
    }

    public function test_mudar_a_data_de_evento_de_varios_dias_mantem_a_duracao(): void
    {
        $t = $this->createTenantWithOwner();
        $e = Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'EVENT', 'title' => 'Congresso', 'startAt' => '2027-01-11T03:00:00Z', 'endAt' => '2027-01-15T03:00:00Z', 'allDay' => true, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $p = $this->card($t['client'], 'editar_atividade', ['id' => $e->id, 'data' => '2027-02-01']);
        $this->assertSame('11/01/2027 a 15/01/2027 (dia inteiro) -> 01/02/2027 a 05/02/2027 (dia inteiro)', self::lines($p['card'])['Data']);
        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $e = Activity::admin()->findOrFail($e->id);
        $this->assertSame(['2027-02-01T03:00', '2027-02-05T03:00'], [$e->startAt->utc()->format('Y-m-d\TH:i'), $e->endAt->utc()->format('Y-m-d\TH:i')]);

        // O modelo também lê o evento inteiro.
        $this->propose($t['client'], [['ver_atividade', ['id' => $e->id]]]);
        $this->assertStringContainsString('01\/02\/2027 a 05\/02\/2027', (string) json_encode(end($this->llm->toolResults)['result']));
    }

    public function test_editar_ocorrencia_de_serie_avisa_que_so_ela_muda(): void
    {
        $t = $this->createTenantWithOwner();
        $a = Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'TASK', 'title' => 'Relatório', 'dueDate' => '2027-02-11', 'recurrenceRule' => 'FREQ=WEEKLY', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->assertSame('Da série, só esta ocorrência muda.', $this->card($t['client'], 'editar_atividade', ['id' => $a->id, 'data' => '2027-02-12'])['card']['warning'] ?? null);
    }
}
