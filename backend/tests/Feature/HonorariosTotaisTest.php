<?php

namespace Tests\Feature;

use App\Core\Shared\Money;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Billing\BillingUtil;
use Tests\TestCase;

/** Totais de Honorários: os valores líquidos seguem as retenções que cada fatura terá ou teve. */
class HonorariosTotaisTest extends TestCase
{
    use FinancialFixtures;

    /** @param list<string> $values @return list<array<string, mixed>> */
    private function honoraries(array $o, string $clientId, array $values): array
    {
        return $o['client']->post('/honoraries', [
            'items' => array_map(static fn (string $value) => ['dueDate' => self::today(), 'value' => $value, 'description' => 'Honorário'], $values),
            'matterId' => $o['matter']->id, 'clientId' => $clientId, 'responsibleId' => $o['user']->id,
        ])->assertStatus(201)->json();
    }

    private function contact(array $o, bool $simples = false): Contact
    {
        return Contact::admin()->create(['tenantId' => $o['tenant']->id, 'kind' => 'COMPANY', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'simplesNacional' => $simples, 'createdById' => $o['user']->id]);
    }

    public function test_total_a_faturar_liquido_nao_desconta_imposto_de_cliente_do_simples(): void
    {
        $o = $this->office();
        $simples = $this->contact($o, true);
        $hons = $this->honoraries($o, $simples->id, ['1000', '500']);
        $preview = $o['client']->post('/financial/bills/preview', ['clientId' => $simples->id, 'honoraryIds' => array_column($hons, 'id')])->assertOk();
        $this->assertSame('1500.00', $preview->json('net'));
        $this->assertSame('1500.00', $o['client']->get("/billing/summary?clientId={$simples->id}")->json('honoraries.toBillNet'));

        // Com um cliente comum junto, só ele tem retenção.
        $this->honoraries($o, $o['contact']->id, ['1500']);
        $s = $o['client']->get('/billing/summary')->json('honoraries');
        $this->assertSame(['2907.75', '3000.00'], [$s['toBillNet'], $s['toBillGross']]);
    }

    public function test_total_a_faturar_liquido_aplica_o_minimo_da_retencao_por_cliente(): void
    {
        $o = $this->office();
        for ($i = 0; $i < 10; $i++) {
            $this->honoraries($o, $this->contact($o)->id, ['150']);
        }
        $this->assertSame('1500.00', $o['client']->get('/billing/summary')->json('honoraries.toBillNet'));
    }

    public function test_total_faturado_liquido_nao_cai_quando_a_fatura_e_paga(): void
    {
        $o = $this->office();
        $hons = $this->honoraries($o, $o['contact']->id, ['1000', '500']);
        $bill = $o['client']->post('/financial/bills', ['clientId' => $o['contact']->id, 'honoraryIds' => array_column($hons, 'id'), 'dueDate' => self::today()])->assertStatus(201)->json();
        $total = fn () => $o['client']->get('/billing/summary')->json('honoraries.billedReceivedNet');
        $this->assertSame('1407.75', $total());
        $o['client']->post("/financial/bills/{$bill['id']}/mark-paid", ['date' => self::today()])->assertSuccessful();
        $this->assertSame('1407.75', $total());
    }

    public function test_total_faturado_soma_o_liquido_da_fatura_sem_sobra_de_centavo(): void
    {
        $o = $this->office();
        $hons = $this->honoraries($o, $o['contact']->id, ['500.04', '500.04', '500.04']);
        $bill = $o['client']->post('/financial/bills', ['clientId' => $o['contact']->id, 'honoraryIds' => array_column($hons, 'id'), 'dueDate' => self::today()])->assertStatus(201)->json();
        $this->assertSame('1407.86', $bill['netValue']);
        $this->assertSame('1407.86', $o['client']->get('/billing/summary')->json('honoraries.billedReceivedNet'));
        $o['client']->post("/financial/bills/{$bill['id']}/mark-paid", ['date' => self::today()])->assertSuccessful();
        $this->assertSame('1407.86', $o['client']->get('/billing/summary')->json('honoraries.billedReceivedNet'));
    }

    public function test_liquido_da_fatura_e_dividido_entre_os_honorarios_pelo_maior_resto(): void
    {
        $taxes = ['taxableBase' => '1500.12', 'totalRetained' => '92.26'];
        $shares = BillingUtil::netShares(['a' => 50004, 'b' => 50004, 'c' => 50004], $taxes);
        $this->assertSame([46929, 46929, 46928], array_values($shares));
        $this->assertSame(['x' => 100], BillingUtil::netShares(['x' => 100], null));
        $this->assertSame([], BillingUtil::netShares([], $taxes));
        $this->assertSame(['z' => 0], BillingUtil::netShares(['z' => 0], ['taxableBase' => '0', 'totalRetained' => '0']));
    }

    public function test_recebidos_da_fatura_paga_somam_o_liquido_na_baixa_manual_e_na_do_provedor(): void
    {
        foreach (['manual', 'provedor'] as $baixa) {
            $o = $this->office();
            $hons = $this->honoraries($o, $o['contact']->id, ['500.04', '500.04', '500.04']);
            $bill = $o['client']->post('/financial/bills', ['clientId' => $o['contact']->id, 'honoraryIds' => array_column($hons, 'id'), 'dueDate' => self::today()])->assertStatus(201)->json();
            if ($baixa === 'manual') {
                $o['client']->post("/financial/bills/{$bill['id']}/mark-paid", ['date' => self::today()])->assertSuccessful();
            } else {
                Bill::admin()->where('id', $bill['id'])->update(['chargeProvider' => 'ASAAS', 'chargeExternalId' => 'pay_1', 'chargeStatus' => 'PENDING']);
                FinancialEntry::admin()->where('id', $bill['entryId'])->update(['chargeProvider' => 'ASAAS', 'chargeExternalId' => 'pay_1', 'chargeStatus' => 'PENDING']);
                app(WebhooksService::class)->ingest(['scope' => 'TENANT', 'provider' => 'ASAAS', 'tenantId' => $o['tenant']->id, 'accountId' => FinancialEntry::admin()->findOrFail($bill['entryId'])->accountId,
                    'payload' => TenantAsaasService::simulatedPayload('PAYMENT_RECEIVED', ['id' => 'pay_1', 'status' => 'RECEIVED', 'value' => 1407.86, 'externalReference' => "bill:{$bill['id']}"])], ['inline' => 'await']);
            }
            $this->assertSame('PAID', Bill::admin()->findOrFail($bill['id'])->status, $baixa);
            $cents = Honorary::admin()->where('billId', $bill['id'])->pluck('receivedValue')->map(static fn ($v) => Money::toCents($v))->sum();
            $this->assertSame(Money::toCents($bill['netValue']), $cents, $baixa);
        }
    }

    public function test_ficha_do_contato_mostra_os_liquidos_de_honorarios(): void
    {
        $o = $this->office();
        $hons = $this->honoraries($o, $o['contact']->id, ['1000', '500', '1500']);
        $ficha = fn () => array_values($o['client']->get("/contacts/{$o['contact']->id}/summary")->assertOk()->json('honoraries'));
        $this->assertSame(['3000.00', '0.00', '2815.50'], $ficha());
        $bills = array_map(fn (array $ids) => $o['client']->post('/financial/bills', ['clientId' => $o['contact']->id, 'honoraryIds' => $ids, 'dueDate' => self::today()])->assertStatus(201)->json(), [[$hons[0]['id'], $hons[1]['id']], [$hons[2]['id']]]);
        $this->assertSame(['3000.00', '2815.50', '0.00'], $ficha());
        // O primeiro pagamento não derruba o total: as faturas em aberto continuam contando.
        $o['client']->post("/financial/bills/{$bills[0]['id']}/mark-paid", ['date' => self::today()])->assertSuccessful();
        $this->assertSame(['3000.00', '2815.50', '0.00'], $ficha());
    }
}
