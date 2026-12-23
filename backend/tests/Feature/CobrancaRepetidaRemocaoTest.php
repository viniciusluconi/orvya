<?php

namespace Tests\Feature;

use App\Models\FinancialEntry;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\SimulatedAsaasGateway;
use Tests\TestCase;

/** Remover em Cobranças cancela a cobrança escolhida, mesmo quando o lançamento tem outra em vigor. */
class CobrancaRepetidaRemocaoTest extends TestCase
{
    use AsaasFixtures;

    /** Lançamento com a cobrança em vigor (`current`) e sobras (`extra`) com a mesma referência no provedor. */
    private function repeated(int $extras = 1): array
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t);
        $t['current'] = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        $t['gw'] = $this->gateway($t);
        $t['extra'] = [];
        for ($i = 0; $i < $extras; $i++) {
            $p = $t['gw']->createPayment(['customer' => 'sim_cus_a', 'billingType' => 'BOLETO', 'value' => 1500, 'dueDate' => self::addDays(self::todaySP(), 3)]);
            $t['gw']->mutateSilently($p['id'], ['externalReference' => "entry:{$t['entry']->id}"]);
            $t['extra'][] = $p['id'];
        }

        return $t;
    }

    private function gateway(array $t): SimulatedAsaasGateway
    {
        return app(AsaasService::class)->simulatedForAccount($t['account']->id);
    }

    private static function deleted(array $t, string $id): bool
    {
        return ! empty($t['gw']->getPayment($id)['deleted']);
    }

    public function test_remover_a_repetida_nao_toca_na_cobranca_em_vigor(): void
    {
        $t = $this->repeated();
        $t['client']->del("/financial/charges/{$t['extra'][0]}?accountId={$t['account']->id}")->assertStatus(204);
        $this->assertSame(['repetida' => true, 'em vigor' => false], ['repetida' => self::deleted($t, $t['extra'][0]), 'em vigor' => self::deleted($t, $t['current'])]);
        $this->assertSame('PENDING', FinancialEntry::admin()->find($t['entry']->id)->chargeStatus);

        $t['client']->del("/financial/charges/{$t['current']}?accountId={$t['account']->id}")->assertStatus(204);
        $this->assertTrue(self::deleted($t, $t['current']));
        $this->assertSame('CANCELED', FinancialEntry::admin()->find($t['entry']->id)->chargeStatus);
    }

    public function test_remocao_em_lote_remove_so_as_repetidas_escolhidas(): void
    {
        $t = $this->repeated(2);
        $t['client']->post('/financial/charges/bulk-delete', ['accountId' => $t['account']->id, 'ids' => $t['extra']])->assertStatus(200)->assertJsonPath('removed', 2);
        $this->assertSame([true, true, false], [self::deleted($t, $t['extra'][0]), self::deleted($t, $t['extra'][1]), self::deleted($t, $t['current'])]);
    }

    public function test_com_a_cobranca_em_vigor_ja_paga_a_repetida_ainda_pode_ser_removida(): void
    {
        $t = $this->repeated();
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeStatus' => 'RECEIVED']);
        $t['client']->del("/financial/charges/{$t['extra'][0]}?accountId={$t['account']->id}")->assertStatus(204);
        $this->assertTrue(self::deleted($t, $t['extra'][0]));
        $this->assertSame('RECEIVED', FinancialEntry::admin()->find($t['entry']->id)->chargeStatus);
    }

    public function test_cobranca_de_lancamento_excluido_e_removida_no_provedor(): void
    {
        $t = $this->repeated();
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['deletedAt' => now()]);
        $t['client']->del("/financial/charges/{$t['extra'][0]}?accountId={$t['account']->id}")->assertStatus(204);
        $this->assertTrue(self::deleted($t, $t['extra'][0]));
    }
}
