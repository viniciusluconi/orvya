<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Models\FinancialEntry;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Captain\Office\OfficeCopilot;
use ReflectionMethod;
use Tests\TestCase;

/** Cobrança paga com juros, multa ou desconto: contas e fluxo de caixa somam o que entrou, e o previsto do lançamento não muda. */
class ValorPagoNoCaixaTest extends TestCase
{
    use AsaasFixtures;

    /** @param array<string, mixed> $t */
    private function webhook(array $t, string $event, string $status, string $value, string $net): void
    {
        app(WebhooksService::class)->ingest(['scope' => 'TENANT', 'provider' => 'ASAAS', 'tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'payload' => [
            'id' => 'evt_'.self::uid(), 'event' => $event, 'dateCreated' => gmdate('Y-m-d H:i:s', time() - 3 * 3600 + 60),
            'payment' => ['id' => $t['entry']->chargeExternalId, 'status' => $status, 'value' => (float) $value, 'netValue' => (float) $net, 'clientPaymentDate' => self::todaySP(), 'externalReference' => "entry:{$t['entry']->id}"],
        ]], ['inline' => 'await']);
    }

    public function test_contas_e_fluxo_somam_o_valor_que_entrou(): void
    {
        $t = $this->tenantWithCharge();
        $this->connectSimulated($t);
        $c = $t['client'];
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['dueDate' => self::todaySP(), 'chargeExternalId' => 'pay_'.self::uid(), 'chargeProvider' => 'ASAAS', 'chargeStatus' => 'OVERDUE']);
        $t['entry']->refresh();
        $month = (int) substr(self::todaySP(), 5, 2) - 1;
        $flow = static fn () => $c->get('/financial/cash-flow')->assertOk()->json();
        $account = static fn () => $c->get('/financial/accounts')->json('0');
        $this->assertSame(['0.00', '1500.00'], [$account()['balance'], $account()['forecastBalance']]);

        // Pago em atraso: 1.500,00 viraram 1.535,00, com 5,00 de tarifa lançada à parte.
        $this->webhook($t, 'PAYMENT_RECEIVED', 'RECEIVED', '1535.00', '1530.00');
        $this->assertSame('1535', $c->get("/financial/entries/{$t['entry']->id}")->json('chargePaidValue'));
        $this->assertSame(['1530.00', '1530.00'], [$account()['balance'], $account()['forecastBalance']]);
        $this->assertSame(['realized' => '1535.00', 'forecast' => '1535.00'], $flow()['inflowTotal'][$month]);
        $this->assertSame(['realized' => '1530.00', 'forecast' => '1530.00'], $flow()['closingBalance'][$month]);
        $next = $c->get('/financial/cash-flow?year='.(substr(self::todaySP(), 0, 4) + 1))->json('openingBalance.0');
        $this->assertSame(['realized' => '1530.00', 'forecast' => '1530.00'], $next, 'o ano seguinte abre com o mesmo valor');

        $summary = Ctx::runAsTenant($t['tenant']->id, static fn () => (new ReflectionMethod(OfficeCopilot::class, 'finance'))->invoke(app(OfficeCopilot::class), substr(self::todaySP(), 0, 7)));
        $this->assertSame(1535.0, $summary['aReceber']['recebido'], 'o resumo do Assistente soma o mesmo valor');

        // Contestação em análise: o dinheiro segue na conta.
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeStatus' => 'CHARGEBACK_REQUESTED']);
        $this->assertSame('1530.00', $account()['balance']);

        // Estornado: volta a contar pelo valor do lançamento, mesmo que depois seja recebido por fora.
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeStatus' => 'REFUNDED', 'settled' => false, 'settledAt' => null]);
        $this->assertSame(['-5.00', '1495.00'], [$account()['balance'], $account()['forecastBalance']]);
        $c->post("/financial/entries/{$t['entry']->id}/settle", ['date' => self::todaySP()])->assertOk();
        $this->assertSame('1495.00', $account()['balance']);
        $this->assertSame('1500.00', $flow()['inflowTotal'][$month]['realized']);
    }

    /** Na mesma tela, Realizado (lista) e Saldo (contas) falam do mesmo dinheiro. */
    public function test_totais_da_lista_somam_o_valor_que_entrou(): void
    {
        $t = $this->tenantWithCharge();
        $this->connectSimulated($t);
        $c = $t['client'];
        $charge = ['dueDate' => self::todaySP(), 'chargeExternalId' => 'pay_'.self::uid(), 'chargeProvider' => 'ASAAS'];
        FinancialEntry::admin()->where('id', $t['entry']->id)->update($charge + ['settled' => true, 'settledAt' => self::todaySP(), 'chargeStatus' => 'RECEIVED', 'chargePaidValue' => '1535.00']);
        $totals = static fn () => $c->get('/financial/entries')->assertOk()->json('totals');
        $this->assertSame(['1535.00', '1535.00', '1535.00', '0.00'], [$totals()['in'], $totals()['inSettled'], $totals()['settledBalance'], $totals()['inPending']]);
        $this->assertSame($c->get('/financial/accounts')->json('0.balance'), $totals()['settledBalance']);
        $this->assertSame(['count' => 1, 'value' => '1535.00'], $c->get('/financial/entries/summary')->assertOk()->json('groups.settled'));

        // Em aberto de novo: vale o valor do lançamento.
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['settled' => false, 'settledAt' => null, 'chargeStatus' => 'REFUNDED']);
        $this->assertSame(['0.00', '1500.00'], [$totals()['settledBalance'], $totals()['inPending']]);
    }
}
