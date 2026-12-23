<?php

namespace Tests\Feature;

use App\Models\CaptainToolCall;
use App\Models\Contact;
use App\Models\FinancialAccount;
use Tests\TestCase;

/** Cartões de cobrança do Assistente: o que a pessoa lê antes de autorizar é o que vai ao provedor. */
class CaptainCobrancasTest extends TestCase
{
    use AsaasFixtures {
        setUp as private setUpAsaas;
        tearDown as private tearDownAsaas;
    }
    use CaptainCartoes;

    protected function setUp(): void
    {
        $this->setUpAsaas();
        $this->startCaptain();
    }

    protected function tearDown(): void
    {
        $this->stopCaptain();
        $this->tearDownAsaas();
    }

    /** Escritório com a Maria e a conta credenciada (simulada). @param array<string, mixed> $settings */
    private function charging(string $provider = 'ASAAS', array $settings = []): array
    {
        $t = $this->office();
        $t['contact'] = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Maria Souza', 'documents' => ['cpf' => self::cpf()], 'emails' => [['type' => 'PERSONAL', 'address' => 'maria-'.self::uid().'@teste.local']], 'createdById' => $t['user']->id]);
        $t['client']->post("/financial/accounts/{$t['account']->id}/charge-provider/connect", ['provider' => $provider, 'environment' => 'SIMULATED'])->assertStatus(200);
        if ($settings !== []) {
            FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeSettings' => json_encode($settings)]);
        }
        $t['due'] = self::addDays(self::todaySP(), 10);
        $t['br'] = implode('/', array_reverse(explode('-', $t['due'])));

        return $t;
    }

    /** @param array<string, mixed> $extra @return array<string, mixed> */
    private function charge(array $t, array $extra = []): array
    {
        return $t['client']->post('/financial/charges', $extra + ['accountId' => $t['account']->id, 'contactId' => $t['contact']->id, 'billingType' => 'BOLETO', 'value' => '500.00', 'dueDate' => $t['due'], 'description' => 'Honorários'])->assertStatus(201)->json();
    }

    /** @return array<string, mixed> */
    private function current(array $t, string $id): array
    {
        $rows = $t['client']->get('/financial/charges?'.http_build_query(['accountId' => $t['account']->id, 'pageSize' => 100, 'fresh' => 'true']))->assertOk()->json('items');

        return array_values(array_filter($rows, static fn ($r) => $r['id'] === $id))[0] ?? [];
    }

    public function test_cartao_de_alteracao_mostra_multa_e_desconto_fixos_dias_e_correios(): void
    {
        $t = $this->charging();
        $id = $this->charge($t, ['fine' => ['type' => 'PERCENTAGE', 'value' => 2]])['id'];
        $p = $this->card($t['client'], 'editar_cobranca', ['id' => $id, 'multa' => 10, 'multaTipo' => 'fixo', 'desconto' => 25.5, 'descontoTipo' => 'fixo', 'descontoDiasAntes' => 5, 'correios' => true]);
        $this->assertSame([
            'Multa' => '2% -> R$ 10,00', 'Desconto' => 'Nenhum -> R$ 25,50 até 5 dias antes do vencimento', 'Correios' => 'Não -> Sim',
        ], self::lines($p['card']));

        $this->assertSame('done', $this->answer($t['client'], $p)[0]['state']);
        $now = $this->current($t, $id);
        $this->assertEquals(['value' => 10, 'type' => 'FIXED'], $now['fine']);
        $this->assertEquals(['value' => 25.5, 'type' => 'FIXED', 'dueDateLimitDays' => 5], $now['discount']);
        $this->assertTrue($now['postalService']);

        // Só os dias do desconto mudam: o cartão mostra, em vez de dizer que nada muda.
        $p = $this->card($t['client'], 'editar_cobranca', ['id' => $id, 'descontoDiasAntes' => 1]);
        $this->assertSame(['Desconto' => 'R$ 25,50 até 5 dias antes do vencimento -> R$ 25,50 até 1 dia antes do vencimento'], self::lines($p['card']));
    }

    public function test_cartao_de_emissao_mostra_a_descricao_com_as_instrucoes_da_conta(): void
    {
        $t = $this->charging(settings: ['instructions' => 'Não receber após 30 dias.', 'finePct' => 2, 'interestPct' => 1]);
        $p = $this->card($t['client'], 'criar_cobranca', ['contatoId' => $t['contact']->id, 'forma' => 'boleto', 'valor' => 300, 'vencimento' => $t['due'], 'descricao' => 'Consulta']);
        $lines = self::lines($p['card']);
        $this->assertSame('Consulta — Não receber após 30 dias.', $lines['Descrição']);
        $this->answer($t['client'], $p);
        $row = $t['client']->get('/financial/charges?accountId='.$t['account']->id)->json('items.0');
        $this->assertSame($lines['Descrição'], $row['description']);
    }

    public function test_link_de_cartao_da_efi_nao_promete_juros_nem_multa(): void
    {
        $t = $this->charging('EFI');
        $p = $this->card($t['client'], 'criar_cobranca', ['contatoId' => $t['contact']->id, 'forma' => 'cartao', 'valor' => 300, 'vencimento' => $t['due']]);
        $lines = self::lines($p['card']);
        $this->assertArrayNotHasKey('Multa', $lines);
        $this->assertArrayNotHasKey('Juros ao mês', $lines);
    }

    public function test_emissao_pelo_assistente_leva_chave_de_repeticao(): void
    {
        $t = $this->charging();
        $p = $this->card($t['client'], 'criar_cobranca', ['contatoId' => $t['contact']->id, 'forma' => 'boleto', 'valor' => 300, 'vencimento' => $t['due']]);
        $input = CaptainToolCall::admin()->where('tenantId', $t['tenant']->id)->sole()->arguments;
        $this->assertMatchesRegularExpression('/^[0-9a-f-]{36}$/', (string) ($input['chave'] ?? ''));
        $this->answer($t['client'], $p);

        // A mesma solicitação pela tela, com a chave do cartão, devolve a cobrança já emitida.
        $body = array_diff_key($input, ['chave' => 1]);
        $again = $t['client']->post('/financial/charges', $body, ['Idempotency-Key' => $input['chave']])->assertStatus(201)->json('id');
        $list = $t['client']->get('/financial/charges?accountId='.$t['account']->id)->json();
        $this->assertSame([1, $again], [$list['total'], $list['items'][0]['id']]);
    }

    public function test_pedir_de_novo_a_emissao_que_falhou_reaproveita_a_chave(): void
    {
        $t = $this->charging();
        $in = ['contatoId' => $t['contact']->id, 'forma' => 'boleto', 'valor' => 300, 'vencimento' => $t['due'], 'descricao' => 'Consulta'];
        $key = static fn () => CaptainToolCall::admin()->where('tenantId', $t['tenant']->id)->orderByDesc('createdAt')->orderByDesc('id')->firstOrFail()->arguments['chave'];
        $this->answer($t['client'], $this->card($t['client'], 'criar_cobranca', $in));
        $first = $key();
        // A cobrança saiu, mas a resposta do provedor se perdeu: para o Orvya, a emissão falhou.
        CaptainToolCall::admin()->where('tenantId', $t['tenant']->id)->update(['status' => 'FAILED', 'createdAt' => now()->subMinutes(5)]);

        $again = $this->card($t['client'], 'criar_cobranca', $in);
        $this->assertSame($first, $key());
        $this->assertSame('done', $this->answer($t['client'], $again)[0]['state']);
        $this->assertSame(1, $t['client']->get('/financial/charges?accountId='.$t['account']->id)->json('total'));

        CaptainToolCall::admin()->where('tenantId', $t['tenant']->id)->update(['status' => 'FAILED', 'createdAt' => now()->subMinutes(5)]);
        $other = $this->card($t['client'], 'criar_cobranca', ['descricao' => 'Consulta de dezembro'] + $in);
        $this->assertNotSame($first, $key());
        $this->assertStringContainsString('confira em Cobranças antes de emitir de novo', (string) $other['card']['warning']);
    }

    public function test_segunda_cobranca_igual_depois_de_falha_e_sucesso_e_emitida(): void
    {
        $t = $this->charging();
        $in = ['contatoId' => $t['contact']->id, 'forma' => 'boleto', 'valor' => 300, 'vencimento' => $t['due'], 'descricao' => 'Consulta'];
        $active = static fn (bool $on) => FinancialAccount::admin()->where('id', $t['account']->id)->update(['isActive' => $on]);
        $total = static fn () => $t['client']->get('/financial/charges?fresh=true&accountId='.$t['account']->id)->json('total');
        $fail = function (array $p) use ($t, $active): void {
            $active(false);
            $this->assertSame('failed', $this->answer($t['client'], $p)[0]['state']);
            $active(true);
        };
        $fail($this->card($t['client'], 'criar_cobranca', $in));
        $this->assertSame('done', $this->answer($t['client'], $this->card($t['client'], 'criar_cobranca', $in))[0]['state']);
        $this->assertSame(1, $total());

        // A falha já se resolveu: a segunda, igual e pedida de propósito, é outra cobrança, e o cartão não fala da falha.
        $p = $this->card($t['client'], 'criar_cobranca', $in);
        $this->assertStringNotContainsString('não foi confirmada', (string) $p['card']['warning']);
        $this->assertSame(['done', 2], [$this->answer($t['client'], $p)[0]['state'], $total()]);

        // Dois cartões iguais na mesma resposta, depois de outra falha: o segundo não diz que emitiu o que não emitiu.
        $in['descricao'] = 'Retorno';
        $fail($this->card($t['client'], 'criar_cobranca', $in));
        $end = $this->answer($t['client'], $this->propose($t['client'], [['criar_cobranca', $in], ['criar_cobranca', $in]]));
        $this->assertSame([['done', 'failed'], 3], [array_column($end, 'state'), $total()]);
        $this->assertStringContainsString('já foi emitida', $end[1]['error']);
        $this->assertSame(['done', 4], [$this->answer($t['client'], $this->card($t['client'], 'criar_cobranca', $in))[0]['state'], $total()]);
    }

    public function test_cartoes_dizem_de_quem_e_a_cobranca(): void
    {
        $t = $this->charging();
        $id = $this->charge($t)['id'];
        $item = 'Maria Souza — R$ 500,00 — vence '.$t['br'];
        $this->assertSame($item, $this->card($t['client'], 'editar_cobranca', ['id' => $id, 'valor' => 400])['card']['item']);
        $this->assertSame($item, $this->card($t['client'], 'emitir_nota_fiscal', ['id' => $id, 'descricaoServico' => 'Honorários', 'servicoMunicipal' => 'Advocacia'])['card']['item']);
        $other = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Outra Pessoa', 'createdById' => $t['user']->id]);
        $this->assertSame($item, $this->card($t['client'], 'vincular_contato_cobranca', ['id' => $id, 'contatoId' => $other->id])['card']['item']);
        $this->assertSame($item.' — Honorários', self::lines($this->card($t['client'], 'excluir_cobranca', ['ids' => [$id]])['card'])['Cobrança']);

        // A consulta também diz de quem é.
        $this->propose($t['client'], [['ver_cobranca', ['id' => $id]]]);
        $this->assertSame('Maria Souza', end($this->llm->toolResults)['result']['cliente']);

        $e = $this->charging('EFI');
        $id = $this->charge($e)['id'];
        $carnet = 'carnet:'.$this->charge($e, ['billingType' => 'CARNET', 'value' => '90.00', 'installmentCount' => 3])['installment'];
        $this->assertSame('Maria Souza — R$ 500,00 — vence '.$e['br'], $this->card($e['client'], 'marcar_cobranca_paga', ['id' => $id])['card']['item']);
        $this->assertSame('Carnê de Maria Souza — 3 parcelas — R$ 90,00', $this->card($e['client'], 'reenviar_cobranca', ['id' => $carnet])['card']['item']);
        $this->assertSame('Carnê de Maria Souza — 3 parcelas — R$ 90,00', $this->card($e['client'], 'anotar_cobranca', ['id' => $carnet, 'texto' => 'Ligou'])['card']['item']);
        $this->assertSame('Maria Souza — 3 parcelas em aberto de 3', self::lines($this->card($e['client'], 'excluir_cobranca', ['ids' => [$carnet]])['card'])['Carnê']);
    }

    public function test_confirmar_depois_de_a_cobranca_mudar_nao_desfaz_a_mudanca(): void
    {
        $t = $this->charging();
        $id = $this->charge($t)['id'];
        $p = $this->card($t['client'], 'editar_cobranca', ['id' => $id, 'vencimento' => self::addDays($t['due'], 5)]);
        $t['client']->put('/financial/charges/'.$id, ['accountId' => $t['account']->id, 'billingType' => 'BOLETO', 'value' => '300.00', 'dueDate' => $t['due'], 'description' => 'Honorários'])->assertOk();

        $end = $this->answer($t['client'], $p)[0];
        $this->assertSame('failed', $end['state']);
        $this->assertStringContainsString('mudou depois do pedido', $end['error']);
        $this->assertSame(['300.00', $t['due']], [$this->current($t, $id)['value'], $this->current($t, $id)['dueDate']]);
    }

    public function test_remocao_em_parte_aparece_no_cartao(): void
    {
        $t = $this->charging();
        [$a, $b] = [$this->charge($t)['id'], $this->charge($t, ['value' => '200.00'])['id']];
        $p = $this->card($t['client'], 'excluir_cobranca', ['ids' => [$a, $b]]);
        $t['client']->del("/financial/charges/{$b}?accountId={$t['account']->id}")->assertStatus(204);

        $end = $this->answer($t['client'], $p)[0];
        $this->assertSame('done', $end['state']);
        $this->assertStringStartsWith('1 cobrança não foi removida: Maria Souza — R$ 200,00 — vence '.$t['br'].': ', (string) ($end['result']['notice'] ?? ''));

        // Nada saiu: o cartão não diz que foi feito.
        $c = $this->charge($t, ['value' => '100.00', 'installmentCount' => 2]);
        $p = $this->card($t['client'], 'excluir_cobranca', ['ids' => ['carnet:'.$c['installment']]]);
        foreach ($t['client']->get('/financial/charges?accountId='.$t['account']->id)->json('items') as $row) {
            $t['client']->del("/financial/charges/{$row['id']}?accountId={$t['account']->id}")->assertStatus(204);
        }
        $this->assertSame('failed', $this->answer($t['client'], $p)[0]['state']);
    }

    public function test_textos_dos_cartoes(): void
    {
        $t = $this->charging();
        $p = $this->card($t['client'], 'criar_cobranca', ['contatoId' => $t['contact']->id, 'forma' => 'cartao', 'valor' => 1200, 'vencimento' => $t['due'], 'parcelas' => 6]);
        $this->assertSame(['Emitir cobrança parcelada', 'Cartão de crédito (parcelado)'], [$p['card']['title'], self::lines($p['card'])['Forma']]);
        $this->assertSame('6× de R$ 200,00', self::lines($p['card'])['Parcelas']);
        $this->answer($t['client'], $p);
        $this->assertStringNotContainsString('baixar_boletos', (string) json_encode(end($this->llm->calls)['messages']));

        $id = $this->charge($t)['id'];
        $p = $this->card($t['client'], 'emitir_nota_fiscal', ['id' => $id, 'descricaoServico' => 'Honorários', 'servicoMunicipal' => 'Advocacia', 'servicoMunicipalId' => '1']);
        // O link do cartão pronto é "Abrir <rótulo>".
        $this->assertSame('Cobranças', $this->answer($t['client'], $p)[0]['result']['label']);

        $error = $this->refusal($t['client'], 'criar_cobranca', ['contatoId' => $t['contact']->id, 'forma' => 'boleto', 'valor' => 1, 'vencimento' => $t['due']]);
        $this->assertSame('Dados inválidos: valor: Valor mínimo de R$ 5,00.', $error);

        $carnet = self::lines($this->card($t['client'], 'criar_cobranca', ['contatoId' => $t['contact']->id, 'forma' => 'boleto', 'valor' => 200, 'vencimento' => $t['due'], 'parcelas' => 3])['card']);
        $this->assertSame(['3× de R$ 66,66, com a diferença de centavos numa delas', 'Carnê (Boleto Bancário parcelado)'], [$carnet['Parcelas'], $carnet['Forma']]);

        // Conta inativa: recusa antes do cartão, não depois do OK.
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['isActive' => false]);
        $this->assertSame('A conta '.$t['account']->name.' está inativa: use outra conta ou ative esta em Financeiro › Configurações › Contas.', $this->refusal($t['client'], 'criar_cobranca', ['conta' => $t['account']->id, 'contatoId' => $t['contact']->id, 'forma' => 'boleto', 'valor' => 100, 'vencimento' => $t['due']]));
    }
}
