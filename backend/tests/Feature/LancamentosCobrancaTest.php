<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Modules\Billing\BillingUtil;
use Tests\TestCase;

/** Baixa, edição e exclusão do lançamento com cobrança paga pelo provedor ou emitida por um provedor já removido. */
class LancamentosCobrancaTest extends TestCase
{
    use AsaasFixtures;

    private function emitida(): array
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t);
        $t['path'] = "/financial/entries/{$t['entry']->id}";
        $t['client']->post("{$t['path']}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);

        return $t;
    }

    public function test_baixa_feita_pelo_provedor_nao_se_desfaz_a_mao(): void
    {
        $t = $this->emitida();
        $c = $t['client'];
        $c->post("{$t['path']}/charge/simulate-payment", ['event' => 'PAYMENT_RECEIVED'])->assertSuccessful();
        $c->get($t['path'])->assertJsonPath('settled', true)->assertJsonPath('chargeStatus', 'RECEIVED');

        $r = $c->post("{$t['path']}/unsettle");
        $r->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_PAID_CHARGE');
        $this->assertStringContainsString('estorn', $r->json('error.message'));
        foreach ([['settled' => false], ['value' => '10.00'], ['dueDate' => self::addDays(self::todaySP(), 40)]] as $change) {
            $r = $c->put($t['path'], $change);
            $r->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_PAID_CHARGE');
            $this->assertStringNotContainsString('Cancele a cobrança', $r->json('error.message'));
        }
        $c->get($t['path'])->assertJsonPath('settled', true);
    }

    public function test_cobranca_recuperada_ou_contestada_tambem_nao_se_desfaz_a_mao(): void
    {
        $t = $this->emitida();
        $entry = static fn (array $data) => FinancialEntry::admin()->where('id', $t['entry']->id)->update($data);
        foreach (['DUNNING_RECEIVED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'] as $status) {
            $entry(['chargeStatus' => $status, 'settled' => true, 'settledAt' => BillingUtil::dateOf(self::todaySP())]);
            $t['client']->post("{$t['path']}/unsettle")->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_PAID_CHARGE');
            $t['client']->del($t['path'])->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_PAID_CHARGE');
            // Quem já tinha desfeito a baixa consegue dá-la de novo.
            $entry(['settled' => false, 'settledAt' => null]);
            $t['client']->post("{$t['path']}/settle", ['date' => self::todaySP()])->assertOk()->assertJsonPath('settled', true);
        }
    }

    public function test_lancamento_ja_travado_aceita_a_baixa_de_novo(): void
    {
        foreach (['settle', 'edicao'] as $via) {
            $t = $this->emitida();
            // Como ficava quem desfez a baixa antes: cobrança recebida, lançamento em aberto e nenhuma ação aceita.
            FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeStatus' => 'RECEIVED', 'settled' => false, 'settledAt' => null]);
            $r = $via === 'settle'
                ? $t['client']->post("{$t['path']}/settle", ['date' => self::todaySP()])
                : $t['client']->put($t['path'], ['settled' => true, 'settledAt' => self::todaySP()]);
            $r->assertOk()->assertJsonPath('settled', true);
        }
    }

    public function test_conta_sem_o_provedor_da_cobranca_nao_trava_o_lancamento(): void
    {
        $t = $this->emitida();
        $c = $t['client'];
        $c->get($t['path'])->assertJsonPath('chargeDetached', false);
        $c->post("{$t['path']}/settle", ['date' => self::todaySP()])->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_CHARGE');
        $c->del("/financial/accounts/{$t['account']->id}/asaas")->assertSuccessful();

        // O boleto antigo pode seguir pagável no provedor: a resposta avisa em vez de recusar.
        $c->get($t['path'])->assertJsonPath('chargeDetached', true);
        $c->put($t['path'], ['value' => '900.00'])->assertOk()->assertJsonPath('value', '900')->assertJsonPath('chargeDetached', true);
        $c->post("{$t['path']}/settle", ['date' => self::todaySP()])->assertOk()->assertJsonPath('settled', true);
        $c->post("{$t['path']}/unsettle")->assertOk()->assertJsonPath('settled', false);

        // Com outro provedor na mesma conta, a cobrança do anterior continua sem travar.
        $c->post("/financial/accounts/{$t['account']->id}/asaas/connect", ['provider' => 'EFI', 'environment' => 'SIMULATED'])->assertOk();
        $c->get($t['path'])->assertJsonPath('chargeDetached', true);
        $c->del($t['path'])->assertStatus(204);
    }

    public function test_serie_com_cobranca_de_provedor_removido_pode_ser_alterada_e_excluida(): void
    {
        $t = $this->office();
        $c = $t['client'];
        $cat = collect($c->get('/financial/categories')->json('items'))->firstWhere('name', 'Honorários')['id'];
        $contact = $c->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente da série', 'isClient' => true])->assertStatus(201)->json('id');
        $first = $c->post('/financial/entries', ['direction' => 'IN', 'dueDate' => self::todaySP(), 'counterpartId' => $contact, 'description' => 'Mensalidade', 'value' => '100', 'categoryId' => $cat, 'accountId' => $t['account']->id, 'recurringMonthly' => true])->json();
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnabled' => true, 'chargeProvider' => 'EFI', 'chargeEnvironment' => 'SIMULATED']);
        $second = FinancialEntry::admin()->where('recurrenceGroupId', $first['recurrenceGroupId'])->where('dueDate', BillingUtil::dateOf(BillingUtil::addMonthsIso(self::todaySP(), 1)));
        $second->update(['chargeExternalId' => 'pay_x', 'chargeStatus' => 'PENDING', 'chargeProvider' => 'EFI']);
        $path = "/financial/entries/{$first['id']}";
        $c->put($path, ['value' => '120', 'scope' => 'following'])->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_CHARGE');
        $c->del("$path?scope=following")->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_CHARGE');

        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeProvider' => 'ASAAS']);
        $c->put($path, ['value' => '120', 'scope' => 'following'])->assertOk();
        $c->del("$path?scope=following")->assertStatus(204);
    }
}
