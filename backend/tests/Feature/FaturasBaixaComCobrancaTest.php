<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use Tests\TestCase;

/** Baixa manual e reabertura de fatura com boleto/PIX emitido no provedor. */
class FaturasBaixaComCobrancaTest extends TestCase
{
    use FaturasFixtures;

    public function test_marcar_paga_com_boleto_em_aberto_exige_decidir_e_cancela_a_cobranca_junto(): void
    {
        $s = $this->officeWithBill();
        $this->issueCharge($s);
        $url = "/financial/bills/{$s['bill']['id']}/mark-paid";
        $refused = $s['client']->post($url, ['date' => self::today()]);
        $refused->assertStatus(409)->assertJsonPath('error.code', 'BILL_HAS_CHARGE');
        $this->assertSame(['OPEN', 'PENDING'], [$this->billOf($s)->status, $this->billOf($s)->chargeStatus]);

        $s['client']->post($url, ['date' => self::today(), 'cancelCharge' => true])->assertOk()->assertJsonPath('status', 'PAID')->assertJsonPath('chargeStatus', 'CANCELED');
        $this->assertSame('CANCELED', FinancialEntry::admin()->find($s['bill']['entryId'])->chargeStatus);
        // Cancelada a cobrança, a fatura reaberta aceita outra.
        $s['client']->post("/financial/bills/{$s['bill']['id']}/reopen")->assertOk()->assertJsonPath('status', 'OPEN');
        $this->issueCharge($s);
        $this->assertSame('PENDING', $this->billOf($s)->chargeStatus);
    }

    public function test_falha_ao_cancelar_a_cobranca_nao_da_a_baixa_e_a_pessoa_pode_marcar_mesmo_assim(): void
    {
        $s = $this->officeWithBill();
        $this->issueCharge($s);
        FinancialAccount::admin()->where('id', $s['defaultAccount']['id'])->update(['chargeEnabled' => false]);
        $url = "/financial/bills/{$s['bill']['id']}/mark-paid";
        $failed = $s['client']->post($url, ['date' => self::today(), 'cancelCharge' => true]);
        $failed->assertStatus(409)->assertJsonPath('error.code', 'BILL_CHARGE_CANCEL_FAILED');
        $this->assertStringContainsString('Credencie esta conta', $failed->json('error.message'));
        $this->assertSame('OPEN', $this->billOf($s)->status);
        $s['client']->post($url, ['date' => self::today(), 'cancelCharge' => false])->assertOk()->assertJsonPath('status', 'PAID')->assertJsonPath('chargeStatus', 'PENDING');
    }

    public function test_conta_invalida_e_recusada_antes_de_cancelar_a_cobranca(): void
    {
        $s = $this->officeWithBill();
        $this->issueCharge($s);
        $s['client']->post("/financial/bills/{$s['bill']['id']}/mark-paid", ['date' => self::today(), 'accountId' => 'inexistente', 'cancelCharge' => true])->assertStatus(422);
        $this->assertSame('PENDING', $this->billOf($s)->chargeStatus);
    }
}
