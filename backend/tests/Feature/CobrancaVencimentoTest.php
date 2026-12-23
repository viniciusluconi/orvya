<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Bill;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** Novo vencimento pela lista de Cobranças (pista 252): resposta certa e a mesma data no lançamento e na fatura. */
class CobrancaVencimentoTest extends TestCase
{
    use CobrancaListaFixtures;

    private function entry(array $t, array $extra = []): FinancialEntry
    {
        $category = FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->where('name', 'Honorários')->firstOrFail();

        return FinancialEntry::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse(self::day(5).'T00:00:00Z'), 'description' => 'Honorários', 'value' => '1500.00', 'categoryId' => $category->id, 'accountId' => $t['id'], 'counterpartId' => $t['contact']->id, 'createdById' => $t['user']->id]);
    }

    private function moveTo(array $t, string $id, string $due): TestResponse
    {
        return $t['client']->post("/financial/charges/$id/due-date", ['accountId' => $t['id'], 'dueDate' => $due]);
    }

    public function test_conta_sem_painel_de_detalhe_muda_o_vencimento_e_responde_com_a_cobranca(): void
    {
        $t = $this->office('ASAAS', 'SIMULATED');
        $id = $this->charge($t)['id'];
        $r = $this->moveTo($t, $id, self::day(40));
        $this->assertSame([200, $id, self::day(40)], [$r->status(), $r->json('charge.id'), $r->json('charge.dueDate')], $r->getContent());
        $this->assertSame($t['contact']->name, $r->json('charge.customerName'));
        $this->assertSame(self::day(40), $this->list($t)['items'][0]['dueDate']);
    }

    public function test_o_novo_vencimento_vale_para_o_lancamento_de_origem(): void
    {
        foreach ([['ASAAS', 'SIMULATED'], ['EFI', 'SANDBOX']] as [$provider, $environment]) {
            $t = $this->office($provider, $environment);
            $entry = $this->entry($t);
            $id = $t['client']->post("/financial/entries/{$entry->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
            FinancialEntry::admin()->where('id', $entry->id)->update(['chargeStatus' => 'OVERDUE']);
            $this->moveTo($t, $id, self::day(40))->assertStatus(200);
            $after = FinancialEntry::admin()->findOrFail($entry->id);
            $this->assertSame([self::day(40), 'PENDING'], [$after->dueDate->format('Y-m-d'), $after->chargeStatus], $provider);
            $this->assertSame(1, AuditLog::admin()->where('action', 'financial.entry.update')->where('entityId', $entry->id)->count());
        }
    }

    public function test_fatura_vencida_volta_a_ficar_em_aberto_com_o_novo_vencimento(): void
    {
        $t = $this->office('ASAAS', 'SIMULATED');
        $entry = $this->entry($t, ['dueDate' => Carbon::parse(self::day(-3).'T00:00:00Z')]);
        $bill = Bill::admin()->create(['tenantId' => $t['tenant']->id, 'number' => 1, 'clientId' => $t['contact']->id, 'issueDate' => Carbon::parse(self::day(-10).'T00:00:00Z'), 'dueDate' => $entry->dueDate, 'grossValue' => '1500.00', 'netValue' => '1500.00', 'taxes' => [], 'status' => 'OVERDUE', 'entryId' => $entry->id]);
        FinancialEntry::admin()->where('id', $entry->id)->update(['billId' => $bill->id]);
        $id = $t['client']->post("/financial/bills/{$bill->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        $this->moveTo($t, $id, self::day(20))->assertStatus(200);
        $after = $bill->fresh();
        $this->assertSame([self::day(20), 'OPEN'], [$after->dueDate->format('Y-m-d'), $after->status]);
        $this->assertSame(self::day(20), $entry->fresh()->dueDate->format('Y-m-d'));
    }

    /** Uma cobrança antiga com a referência do lançamento não muda a data da que está em vigor, nem a de um já recebido. */
    public function test_so_a_cobranca_em_vigor_muda_o_lancamento(): void
    {
        $t = $this->office();
        $entry = $this->entry($t);
        $id = $t['client']->post("/financial/entries/{$entry->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        FinancialEntry::admin()->where('id', $entry->id)->update(['chargeExternalId' => 'outra']);
        $this->moveTo($t, $id, self::day(40))->assertStatus(200);
        FinancialEntry::admin()->where('id', $entry->id)->update(['chargeExternalId' => $id, 'settled' => true, 'settledAt' => Carbon::now()]);
        $this->moveTo($t, $id, self::day(41))->assertStatus(200);
        $this->assertSame(self::day(5), $entry->fresh()->dueDate->format('Y-m-d'));
    }

    /** Na série mensal a data do lançamento é a âncora dos meses seguintes: fica a combinada, como na prorrogação feita no provedor. */
    public function test_a_serie_mensal_continua_no_dia_combinado(): void
    {
        $t = $this->office();
        $entry = $this->entry($t, ['recurringMonthly' => true]);
        $id = $t['client']->post("/financial/entries/{$entry->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        $this->moveTo($t, $id, self::day(40))->assertStatus(200)->assertJsonPath('charge.dueDate', self::day(40));
        $this->assertSame(self::day(5), $entry->fresh()->dueDate->format('Y-m-d'));
    }
}
