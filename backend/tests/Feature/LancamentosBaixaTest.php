<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use Tests\TestCase;

/** Baixa repetida: a segunda não troca a data nem a conta da primeira. */
class LancamentosBaixaTest extends TestCase
{
    use FinancialFixtures;

    public function test_segunda_baixa_e_recusada_e_a_repeticao_igual_nao_grava_de_novo(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $id = $c->post('/financial/entries', ['direction' => 'IN', 'dueDate' => '2026-12-01', 'counterpartId' => $o['contact']->id, 'description' => 'E', 'value' => '100', 'categoryId' => self::cat($o, 'Honorários')['id'], 'accountId' => $o['defaultAccount']['id']])->json('id');
        $other = $c->post('/financial/accounts', ['name' => 'Outra', 'kind' => 'OTHER'])->json('id');
        $path = "/financial/entries/$id";
        $c->post("$path/settle", ['date' => '2026-12-01'])->assertOk();
        $c->post("$path/settle", ['date' => '2026-12-20', 'accountId' => $other])->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_ALREADY_SETTLED');
        // O mesmo pedido em dobro (clique ou rede) responde como o primeiro.
        $c->post("$path/settle", ['date' => '2026-12-01'])->assertOk();
        $e = $c->get($path)->json();
        $this->assertSame(['2026-12-01', $o['defaultAccount']['id']], [substr($e['settledAt'], 0, 10), $e['accountId']]);
        $this->assertSame(1, AuditLog::admin()->where('entityId', $id)->where('action', 'financial.entry.settle')->count());

        $c->post("$path/unsettle")->assertOk();
        $c->post("$path/unsettle")->assertOk()->assertJsonPath('settled', false);
        $this->assertSame(1, AuditLog::admin()->where('entityId', $id)->where('action', 'financial.entry.unsettle')->count());
    }

    public function test_segunda_baixa_de_lancamento_de_fatura_e_recusada(): void
    {
        $s = $this->billable();
        $c = $s['client'];
        $today = self::today();
        $entry = $c->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$s['hons'][0]['id']], 'dueDate' => $today])->json('entryId');
        $c->post("/financial/entries/$entry/settle", ['date' => $today])->assertOk();
        $c->post("/financial/entries/$entry/settle", ['date' => '2026-12-01'])->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_ALREADY_SETTLED');
    }
}
