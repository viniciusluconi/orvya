<?php

namespace Tests\Feature;

use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use Tests\TestCase;

/** Lançamento da tarifa do provedor: categoria (02-T1-37) e código interno fora da tela (02-T2-33). */
class TarifaCobrancaTest extends TestCase
{
    use AsaasFixtures;
    use AsaasProvedorFalso;

    /** Recebe uma cobrança de R$ 1.500,00 com tarifa de R$ 2,00 e devolve a tarifa lançada. */
    private function fee(array $t, string $paymentId): FinancialEntry
    {
        $entry = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => '2026-12-10', 'description' => "Parcela $paymentId", 'value' => '1500.00', 'categoryId' => $t['category']->id, 'accountId' => $t['account']->id, 'counterpartId' => $t['contact']->id, 'createdById' => $t['user']->id, 'chargeExternalId' => $paymentId, 'chargeStatus' => 'PENDING']);
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['id' => $paymentId, 'status' => 'RECEIVED', 'value' => 1500, 'netValue' => 1498, 'externalReference' => "entry:{$entry->id}"]);

        return FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('direction', 'OUT')->where('description', 'like', "%Parcela $paymentId")->sole();
    }

    private function ready(): array
    {
        $t = $this->tenantWithCharge();
        $this->credentialAsaas($t, settings: ['registerFees' => true]);

        return $t;
    }

    private function category(array $t, string $name): FinancialCategory
    {
        return FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('name', $name)->sole();
    }

    public function test_categoria_renomeada_continua_recebendo_as_tarifas(): void
    {
        $t = $this->ready();
        $cat = $this->category($t, 'Tarifas Bancárias');
        $this->assertSame($cat->id, $this->fee($t, 'pay_a'.self::uid())->categoryId);
        FinancialCategory::admin()->where('id', $cat->id)->update(['name' => 'Tarifas']);
        $this->assertSame($cat->id, $this->fee($t, 'pay_b'.self::uid())->categoryId);
    }

    public function test_categoria_renomeada_e_seguida_mesmo_depois_da_limpeza_das_tarifas_antigas(): void
    {
        foreach (['Asaas', 'Efí Bank'] as $label) {
            $t = $this->ready();
            $cat = $this->category($t, 'Tarifas Bancárias');
            FinancialCategory::admin()->where('id', $cat->id)->update(['name' => 'Tarifas']);
            FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'OUT', 'kind' => 'STANDALONE', 'dueDate' => '2026-11-10', 'settled' => true, 'description' => "Tarifa $label — Honorários", 'value' => '2.00', 'documentNumber' => 'asaas-fee:pay_antiga', 'categoryId' => $cat->id, 'accountId' => $t['account']->id, 'createdById' => $t['user']->id]);
            $this->artisan('orvya:tarifas-sem-codigo', ['--executar' => true])->assertSuccessful();
            $this->assertSame($cat->id, $this->fee($t, 'pay_n'.self::uid())->categoryId, $label);
        }
    }

    public function test_sem_a_categoria_ela_e_criada_em_vez_de_cair_em_outra_qualquer(): void
    {
        $t = $this->ready();
        FinancialCategory::admin()->where('id', $this->category($t, 'Tarifas Bancárias')->id)->update(['name' => 'Bancos']);
        $fee = $this->fee($t, 'pay_a'.self::uid());
        $this->assertSame($this->category($t, 'Tarifas Bancárias')->id, $fee->categoryId);
        $this->assertSame($fee->categoryId, $this->fee($t, 'pay_b'.self::uid())->categoryId);
    }

    public function test_tarifa_nao_mostra_codigo_e_nao_se_repete(): void
    {
        $t = $this->ready();
        $id = 'pay_'.self::uid();
        $fee = $this->fee($t, $id);
        $this->assertNull($fee->documentNumber);
        $this->assertStringNotContainsString('asaas-fee', $t['client']->get('/financial/entries?from=2026-12-01&to=2027-12-31')->assertStatus(200)->getContent());
        // Baixa desfeita e o mesmo pagamento de novo: a tarifa continua uma só, mesmo excluída ou editada pela pessoa.
        $entry = FinancialEntry::admin()->where('chargeExternalId', $id)->sole();
        FinancialEntry::admin()->where('id', $entry->id)->update(['settled' => false, 'chargeStatus' => 'PENDING']);
        FinancialEntry::admin()->where('id', $fee->id)->update(['description' => 'Tarifa', 'deletedAt' => now()]);
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['id' => $id, 'status' => 'RECEIVED', 'value' => 1500, 'netValue' => 1498, 'externalReference' => "entry:{$entry->id}"]);
        $this->assertSame(1, FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('direction', 'OUT')->count());
    }

    public function test_tarifa_gravada_com_o_codigo_antigo_nao_se_repete(): void
    {
        $t = $this->ready();
        $id = 'pay_'.self::uid();
        $fee = $this->fee($t, $id);
        FinancialEntry::admin()->where('id', $fee->id)->update(['id' => $old = 'c'.self::uid().self::uid(), 'documentNumber' => "asaas-fee:$id"]);
        $entry = FinancialEntry::admin()->where('chargeExternalId', $id)->sole();
        FinancialEntry::admin()->where('id', $entry->id)->update(['settled' => false, 'chargeStatus' => 'PENDING']);
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['id' => $id, 'status' => 'RECEIVED', 'value' => 1500, 'netValue' => 1498, 'externalReference' => "entry:{$entry->id}"]);
        $this->assertSame([$old], FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('direction', 'OUT')->pluck('id')->all());
    }

    public function test_limpeza_das_tarifas_antigas_simula_e_so_grava_com_confirmacao(): void
    {
        $t = $this->ready();
        $fee = $this->fee($t, 'pay_'.self::uid());
        FinancialEntry::admin()->where('id', $fee->id)->update(['documentNumber' => 'asaas-fee:pay_antiga']);
        $this->artisan('orvya:tarifas-sem-codigo')->expectsOutputToContain('Simulação')->assertSuccessful();
        $this->assertSame('asaas-fee:pay_antiga', $fee->fresh()->documentNumber);
        $this->artisan('orvya:tarifas-sem-codigo', ['--executar' => true])->assertSuccessful();
        $this->assertNull($fee->fresh()->documentNumber);
    }
}
