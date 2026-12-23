<?php

namespace Tests\Feature;

use App\Models\Alert;
use App\Models\Bill;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\ProviderCustomerLink;
use App\Modules\Asaas\AsaasService;
use App\Modules\Subscription\ReconcileService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Eventos do provedor nas cobranças do escritório: avisos (260, 02-1a-17, 03-3a-02), cobrança restaurada (02-1a-04),
 * recuperada (02-T1-23), prorrogada (02-1a-19), contestada e com estorno parcial (259.c).
 */
class AsaasEventosTest extends TestCase
{
    use AsaasFixtures;
    use AsaasProvedorFalso;

    /** Lançamento (e fatura, se pedida) com cobrança emitida. @return array{0: array<string, mixed>, 1: ?Bill, 2: array<string, mixed>} */
    private function charged(bool $withBill = false, int $dueIn = 5): array
    {
        $t = $this->tenantWithCharge();
        $this->credentialAsaas($t);
        $id = 'pay_'.self::uid();
        $due = self::addDays(self::todaySP(), $dueIn);
        $charge = ['chargeProvider' => 'ASAAS', 'chargeExternalId' => $id, 'chargeStatus' => 'PENDING', 'dueDate' => $due];
        $bill = null;
        if ($withBill) {
            $bill = Bill::admin()->create($charge + ['tenantId' => $t['tenant']->id, 'number' => random_int(1, 1000000), 'clientId' => $t['contact']->id, 'issueDate' => Carbon::now(), 'grossValue' => '1500.00', 'taxes' => [], 'netValue' => '1500.00', 'status' => 'OPEN', 'entryId' => $t['entry']->id]);
        }
        FinancialEntry::admin()->where('id', $t['entry']->id)->update($charge + ['billId' => $bill?->id]);

        return [$t, $bill, ['id' => $id, 'status' => 'PENDING', 'value' => 1500, 'netValue' => 1498, 'billingType' => 'BOLETO', 'dueDate' => $due, 'externalReference' => $bill ? "bill:{$bill->id}" : "entry:{$t['entry']->id}"]];
    }

    private function entry(array $t): FinancialEntry
    {
        return FinancialEntry::admin()->findOrFail($t['entry']->id);
    }

    private function alerts(array $t): array
    {
        return Alert::admin()->where('tenantId', $t['tenant']->id)->where('category', 'FINANCIAL')->orderBy('createdAt')->get(['title', 'body', 'link'])->all();
    }

    private static function at(int $minutes): string
    {
        return gmdate('Y-m-d H:i:s', time() - 3 * 3600 + $minutes * 60);
    }

    public function test_cobranca_avulsa_paga_avisa_uma_vez_por_pagamento(): void
    {
        $t = $this->tenantWithCharge();
        $this->credentialAsaas($t);
        ProviderCustomerLink::admin()->create(['tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'provider' => 'ASAAS', 'contactId' => $t['contact']->id, 'externalCustomerId' => 'cus_1']);
        $p = ['id' => 'pay_'.self::uid(), 'customer' => 'cus_1', 'status' => 'CONFIRMED', 'value' => 250, 'netValue' => 248, 'externalReference' => 'charge:'.self::uid()];
        $this->assertSame('PROCESSED', $this->asaasEvent($t, 'PAYMENT_CONFIRMED', $p));
        $this->assertSame('PROCESSED', $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p));
        $alerts = $this->alerts($t);
        $this->assertCount(1, $alerts);
        $this->assertSame("Boleto pago: {$t['contact']->name} — R\$ 250,00", str_replace("\u{00a0}", ' ', $alerts[0]->title));
        $this->assertSame('/app/charges?q='.rawurlencode($t['contact']->name), $alerts[0]->link);

        // Na Efí o pagador vem na cobrança.
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['id' => '991', 'customer' => '12345678909', 'payer' => ['name' => 'Ana Pagadora'], 'status' => 'RECEIVED', 'value' => 10, 'externalReference' => 'charge:'.self::uid()]);
        $this->assertStringStartsWith('Boleto pago: Ana Pagadora', $this->alerts($t)[1]->title);
        // Emitida fora do Orvya (assinatura do próprio Asaas, por exemplo): sem aviso.
        $this->assertSame('IGNORED', $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['id' => 'pay_'.self::uid(), 'status' => 'RECEIVED', 'value' => 10, 'externalReference' => null]));
        $this->assertCount(2, $this->alerts($t));
    }

    public function test_cobranca_avulsa_contestada_ou_estornada_avisa_uma_vez_cada(): void
    {
        $t = $this->tenantWithCharge();
        $this->credentialAsaas($t);
        $p = ['id' => 'pay_'.self::uid(), 'payer' => ['name' => 'Ana Pagadora'], 'status' => 'CONFIRMED', 'value' => 900, 'billingType' => 'CREDIT_CARD', 'externalReference' => 'charge:'.self::uid()];
        $partial = ['refunds' => [['status' => 'DONE', 'value' => 100]]] + $p;
        $this->asaasEvent($t, 'PAYMENT_CONFIRMED', $p);
        foreach ([
            ['PAYMENT_PARTIALLY_REFUNDED', $partial], ['PAYMENT_PARTIALLY_REFUNDED', $partial],
            ['PAYMENT_CHARGEBACK_REQUESTED', ['status' => 'CHARGEBACK_REQUESTED'] + $p], ['PAYMENT_CHARGEBACK_DISPUTE', ['status' => 'CHARGEBACK_DISPUTE'] + $p],
            ['PAYMENT_REFUNDED', ['status' => 'REFUNDED'] + $p], ['PAYMENT_REFUNDED', ['status' => 'REFUNDED'] + $p],
        ] as [$event, $payment]) {
            $this->assertSame('PROCESSED', $this->asaasEvent($t, $event, $payment), $event);
        }
        $alerts = $this->alerts($t);
        $this->assertSame([
            'Boleto pago: Ana Pagadora — R$ 900,00', 'Estorno parcial: Ana Pagadora — R$ 100,00', 'Pagamento contestado: Ana Pagadora — R$ 900,00', 'Pagamento estornado: Ana Pagadora — R$ 900,00',
        ], array_map(static fn ($a) => str_replace("\u{00a0}", ' ', $a->title), $alerts));
        foreach ($alerts as $a) {
            $this->assertSame('/app/charges?q=Ana%20Pagadora', $a->link);
            $this->assertStringNotContainsString('baixa', (string) $a->body);
        }
        // Vencida, excluída ou visualizada: continua em silêncio.
        foreach (['PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_BANK_SLIP_VIEWED'] as $event) {
            $this->assertSame('IGNORED', $this->asaasEvent($t, $event, $p), $event);
        }
        $this->assertCount(4, $this->alerts($t));
    }

    public function test_pagamento_de_registro_cancelado_excluido_ou_com_outra_cobranca_avisa_sem_dar_baixa(): void
    {
        [$t, $bill, $p] = $this->charged(true);
        Bill::admin()->where('id', $bill->id)->update(['status' => 'CANCELED', 'chargeStatus' => 'CANCELED']);
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['deletedAt' => Carbon::now(), 'chargeStatus' => 'CANCELED']);
        $this->assertSame('IGNORED', $this->asaasEvent($t, 'PAYMENT_CONFIRMED', ['status' => 'CONFIRMED'] + $p));
        $this->assertSame('IGNORED', $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p));
        $alerts = $this->alerts($t);
        $this->assertCount(1, $alerts);
        $this->assertStringStartsWith("Boleto pago sem baixa: {$t['contact']->name}", $alerts[0]->title);
        $this->assertStringContainsString('foi cancelado, excluído ou tem outra cobrança', $alerts[0]->body);
        $this->assertSame("/app/financial/bills?bill={$bill->id}", $alerts[0]->link);
        $this->assertFalse($this->entry($t)->settled);

        // A resposta da emissão se perdeu: o lançamento não tem a cobrança que foi paga.
        [$t, , $p] = $this->charged();
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeExternalId' => null, 'chargeStatus' => null]);
        $this->assertSame('IGNORED', $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p));
        $this->assertStringStartsWith('Boleto pago sem baixa', $this->alerts($t)[0]->title);
        $this->assertStringContainsString('Emita o boleto de novo no lançamento', $this->alerts($t)[0]->body);
        // Vencimento ou visualização de cobrança morta continua em silêncio.
        $this->asaasEvent($t, 'PAYMENT_OVERDUE', ['status' => 'OVERDUE'] + $p);
        $this->assertCount(1, $this->alerts($t));
    }

    public function test_avisos_abrem_a_fatura_ou_o_mes_do_lancamento(): void
    {
        [$t, $bill, $p] = $this->charged(true);
        $this->asaasEvent($t, 'PAYMENT_BANK_SLIP_VIEWED', $p);
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p);
        $this->assertSame(array_fill(0, 2, "/app/financial/bills?bill={$bill->id}"), array_column($this->alerts($t), 'link'));

        [$t, , $p] = $this->charged();
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['dueDate' => '2026-11-10']);
        $this->asaasEvent($t, 'PAYMENT_BANK_SLIP_VIEWED', $p);
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p);
        $this->assertSame(array_fill(0, 2, '/app/financial/entries?month=2026-11&q=Honor%C3%A1rios%20iniciais'), array_column($this->alerts($t), 'link'));
    }

    public function test_cobranca_restaurada_no_provedor_volta_a_valer_e_nao_gera_a_segunda(): void
    {
        foreach ([false, true] as $withBill) {
            [$t, $bill, $p] = $this->charged($withBill, -3);
            $this->giveDocument($t);
            $this->fakeAsaas();
            $this->assertSame('PROCESSED', $this->asaasEvent($t, 'PAYMENT_DELETED', $p, self::at(1)));
            $this->assertSame('CANCELED', $this->entry($t)->chargeStatus);
            $this->assertSame('PROCESSED', $this->asaasEvent($t, 'PAYMENT_RESTORED', ['status' => 'OVERDUE'] + $p, self::at(2)));
            $this->assertSame('OVERDUE', $this->entry($t)->chargeStatus);
            if ($bill) {
                $this->assertSame(['OVERDUE', 'OVERDUE'], [$bill->fresh()->chargeStatus, $bill->fresh()->status]);
            }
            $path = $bill ? "/financial/bills/{$bill->id}/charge" : "/financial/entries/{$t['entry']->id}/charge";
            $this->assertSame('CHARGE_ALREADY_EXISTS', $t['client']->post($path, ['billingType' => 'BOLETO'])->assertStatus(409)->json('error.code'));
            // Exclusão antiga reentregue não desfaz a restauração.
            $this->assertSame('IGNORED_STALE', $this->asaasEvent($t, 'PAYMENT_DELETED', $p, self::at(1)));
        }
    }

    public function test_restaurada_sem_o_aviso_e_adotada_na_nova_emissao(): void
    {
        [$t, , $p] = $this->charged();
        $this->giveDocument($t);
        $this->fakeAsaas();
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeStatus' => 'CANCELED']);
        $this->asaas['$aact_hmlg_a'] = ['customers' => [], 'payments' => [$p['id'] => $p + ['deleted' => false]], 'webhooks' => []];
        $r = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $this->assertSame($p['id'], $r->json('chargeExternalId'));
        $this->assertCount(1, $this->asaas['$aact_hmlg_a']['payments']);
    }

    public function test_recuperada_por_negativacao_da_baixa(): void
    {
        $this->assertContains('PAYMENT_DUNNING_RECEIVED', AsaasService::TENANT_WEBHOOK_EVENTS);
        foreach (['PAYMENT_DUNNING_RECEIVED', 'PAYMENT_UPDATED'] as $event) {
            [$t, $bill, $p] = $this->charged(true, -30);
            $this->assertSame('PROCESSED', $this->asaasEvent($t, $event, ['status' => 'DUNNING_RECEIVED', 'paymentDate' => '2026-12-15'] + $p));
            $e = $this->entry($t);
            $this->assertSame([true, 'DUNNING_RECEIVED', '2026-12-15'], [$e->settled, $e->chargeStatus, $e->settledAt?->format('Y-m-d')], $event);
            $this->assertSame('PAID', $bill->fresh()->status);
        }
        // Já marcada como recuperada, sem baixa (como ficava antes): o mesmo evento resolve.
        [$t, , $p] = $this->charged();
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeStatus' => 'DUNNING_RECEIVED']);
        $this->asaasEvent($t, 'PAYMENT_UPDATED', ['status' => 'DUNNING_RECEIVED'] + $p);
        $this->assertTrue($this->entry($t)->settled);
    }

    public function test_prorrogada_no_provedor_atualiza_lancamento_e_fatura(): void
    {
        [$t, $bill, $p] = $this->charged(true, -2);
        $this->asaasEvent($t, 'PAYMENT_OVERDUE', ['status' => 'OVERDUE'] + $p, self::at(1));
        $this->assertSame('OVERDUE', $bill->fresh()->status);
        $due = self::addDays(self::todaySP(), 30);
        $this->fakeAsaas();
        foreach ([$bill, $this->entry($t)] as $row) {
            $row->newQueryWithoutScopes()->where('id', $row->id)->update(['identificationField' => 'LINHA ANTIGA', 'pixPayload' => 'PIX ANTIGO']);
        }
        $this->asaasEvent($t, 'PAYMENT_UPDATED', ['dueDate' => $due, 'originalDueDate' => $p['dueDate'], 'invoiceUrl' => 'https://x/i', 'bankSlipUrl' => 'https://x/b'] + $p, self::at(2));
        $b = $bill->fresh();
        $e = $this->entry($t);
        $this->assertSame(['OPEN', 'PENDING', $due, 'https://x/i', 'https://x/b'], [$b->status, $b->chargeStatus, $b->dueDate->format('Y-m-d'), $b->chargeUrl, $b->boletoUrl]);
        $this->assertSame(['PENDING', $due], [$e->chargeStatus, $e->dueDate->format('Y-m-d')]);
        $this->assertSame([], $this->alerts($t));
        // A linha digitável e o PIX levam o vencimento: vêm os atuais, e o que o provedor não entrega fica vazio.
        $line = str_repeat('1', 47);
        $this->assertSame([[$line, null], [$line, null]], [[$b->identificationField, $b->pixPayload], [$e->identificationField, $e->pixPayload]]);
        // Sem outra mudança de vencimento ou de valor, não consulta de novo.
        $calls = count($this->asaasCalls);
        $this->asaasEvent($t, 'PAYMENT_UPDATED', ['dueDate' => $due, 'originalDueDate' => $p['dueDate'], 'description' => 'x'] + $p, self::at(3));
        $this->assertCount($calls, $this->asaasCalls);
    }

    public function test_boleto_de_vencido_emitido_para_hoje_nao_muda_o_vencimento_do_registro(): void
    {
        [$t, , $p] = $this->charged(false, -20);
        $today = self::todaySP();
        $this->asaasEvent($t, 'PAYMENT_UPDATED', ['dueDate' => $today, 'originalDueDate' => $today, 'description' => 'x'] + $p);
        $this->assertSame($p['dueDate'], $this->entry($t)->dueDate->format('Y-m-d'));
    }

    public function test_valor_alterado_no_provedor_avisa_uma_vez(): void
    {
        [$t, $bill, $p] = $this->charged(true);
        $this->asaasEvent($t, 'PAYMENT_UPDATED', ['value' => 1200] + $p, self::at(1));
        $this->asaasEvent($t, 'PAYMENT_UPDATED', ['value' => 1200, 'description' => 'x'] + $p, self::at(2));
        $alerts = $this->alerts($t);
        $this->assertCount(1, $alerts);
        $this->assertStringContainsString('Valor da cobrança alterado', $alerts[0]->title);
        $this->assertStringContainsString('1.200,00', $alerts[0]->title);
        $this->assertStringContainsString('1.500,00', $alerts[0]->body);
        $this->assertEquals(1500, (float) (string) $bill->fresh()->netValue);
    }

    public function test_estorno_parcial_e_contestacao_avisam_o_financeiro(): void
    {
        [$t, $bill, $p] = $this->charged(true);
        $paid = ['status' => 'RECEIVED'] + $p;
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', $paid, self::at(1));
        $n = count($this->alerts($t));
        $partial = ['refunds' => [['status' => 'DONE', 'value' => 300], ['status' => 'CANCELLED', 'value' => 50]]] + $paid;
        $this->assertSame('PROCESSED', $this->asaasEvent($t, 'PAYMENT_PARTIALLY_REFUNDED', $partial, self::at(2)));
        $this->asaasEvent($t, 'PAYMENT_PARTIALLY_REFUNDED', $partial, self::at(3));
        $alerts = array_slice($this->alerts($t), $n);
        $this->assertCount(1, $alerts);
        $this->assertStringStartsWith("Estorno parcial: {$t['contact']->name}", $alerts[0]->title);
        $this->assertStringContainsString('300,00', $alerts[0]->title);
        $this->assertTrue($this->entry($t)->settled);

        $this->assertSame('PROCESSED', $this->asaasEvent($t, 'PAYMENT_CHARGEBACK_REQUESTED', ['status' => 'CHARGEBACK_REQUESTED'] + $p, self::at(4)));
        $this->assertSame('PROCESSED', $this->asaasEvent($t, 'PAYMENT_CHARGEBACK_DISPUTE', ['status' => 'CHARGEBACK_DISPUTE'] + $p, self::at(5)));
        $e = $this->entry($t);
        $this->assertSame([true, 'CHARGEBACK_DISPUTE', 'PAID', 'CHARGEBACK_DISPUTE'], [$e->settled, $e->chargeStatus, $bill->fresh()->status, $bill->fresh()->chargeStatus]);
        $alerts = array_slice($this->alerts($t), $n + 1);
        $this->assertCount(1, $alerts);
        $this->assertStringStartsWith("Pagamento contestado: {$t['contact']->name}", $alerts[0]->title);
        $this->assertSame('CHARGE_ALREADY_PAID', $t['client']->del("/financial/bills/{$bill->id}/charge")->assertStatus(409)->json('error.code'));

        // Contestação resolvida a favor do escritório: volta a Recebida, sem novo aviso de pagamento nem segunda baixa.
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', $paid, self::at(6));
        $this->assertSame('RECEIVED', $this->entry($t)->chargeStatus);
        $this->assertCount($n + 2, $this->alerts($t));
        // Contestação perdida: o estorno reabre, como antes.
        $this->asaasEvent($t, 'PAYMENT_REFUNDED', ['status' => 'REFUNDED'] + $p, self::at(7));
        $this->assertFalse($this->entry($t)->settled);
    }

    public function test_estorno_total_avisa_o_financeiro_que_o_registro_voltou_a_ficar_em_aberto(): void
    {
        foreach ([[true, 'A fatura voltou'], [false, 'O lançamento voltou']] as [$withBill, $text]) {
            [$t, $bill, $p] = $this->charged($withBill);
            $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p, self::at(1));
            $this->asaasEvent($t, 'PAYMENT_REFUNDED', ['status' => 'REFUNDED'] + $p, self::at(2));
            $this->asaasEvent($t, 'PAYMENT_REFUNDED', ['status' => 'REFUNDED'] + $p, self::at(3));
            $this->assertSame([false, 'REFUNDED', $bill ? 'OPEN' : null], [$this->entry($t)->settled, $this->entry($t)->chargeStatus, $bill?->fresh()->status]);
            $alerts = $this->alerts($t);
            $this->assertCount(2, $alerts);
            $this->assertSame("Pagamento estornado: {$t['contact']->name} — R\$ 1.500,00", str_replace("\u{00a0}", ' ', $alerts[1]->title));
            $this->assertStringContainsString("$text a ficar em aberto", (string) $alerts[1]->body);
            $this->assertStringStartsWith($bill ? "/app/financial/bills?bill={$bill->id}" : '/app/financial/entries?month=', (string) $alerts[1]->link);
        }
    }

    public function test_vencida_excluida_ou_alterada_nao_passa_por_cima_da_contestacao(): void
    {
        [$t, $bill, $p] = $this->charged(true);
        $this->asaasEvent($t, 'PAYMENT_CONFIRMED', ['status' => 'CONFIRMED'] + $p, self::at(1));
        $this->asaasEvent($t, 'PAYMENT_CHARGEBACK_REQUESTED', ['status' => 'CHARGEBACK_REQUESTED'] + $p, self::at(2));
        $n = count($this->alerts($t));
        $situation = fn () => [$this->entry($t)->settled, $this->entry($t)->chargeStatus, $bill->fresh()->status, $bill->fresh()->chargeStatus];
        foreach (['PAYMENT_OVERDUE' => 'IGNORED_STALE', 'PAYMENT_DELETED' => 'IGNORED_STALE', 'PAYMENT_UPDATED' => 'PROCESSED', 'PAYMENT_BANK_SLIP_VIEWED' => 'IGNORED_STALE'] as $event => $result) {
            $this->assertSame($result, $this->asaasEvent($t, $event, ['status' => 'OVERDUE'] + $p, self::at(3)), $event);
            $this->assertSame([true, 'CHARGEBACK_REQUESTED', 'PAID', 'CHARGEBACK_REQUESTED'], $situation(), $event);
        }
        // A disputa ganha pode chegar só como atualização.
        $this->asaasEvent($t, 'PAYMENT_UPDATED', ['status' => 'RECEIVED'] + $p, self::at(4));
        $this->assertSame([true, 'RECEIVED', 'PAID', 'RECEIVED'], $situation());
        $this->assertCount($n, $this->alerts($t));
    }

    public function test_pago_sem_a_emissao_gravada_e_reconhecido_ao_emitir_de_novo_como_o_aviso_diz(): void
    {
        foreach ([false, true] as $withBill) {
            [$t, $bill, $p] = $this->charged($withBill);
            $this->giveDocument($t);
            $this->fakeAsaas();
            FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeExternalId' => null, 'chargeStatus' => null]);
            Bill::admin()->where('id', $bill?->id)->update(['chargeExternalId' => null, 'chargeStatus' => null]);
            $paid = ['status' => 'RECEIVED'] + $p;
            $this->asaas['$aact_hmlg_a'] = ['customers' => [], 'payments' => [$p['id'] => $paid + ['deleted' => false]], 'webhooks' => []];
            $this->asaasEvent($t, 'PAYMENT_RECEIVED', $paid);
            $this->assertStringContainsString('Emita o boleto de novo '.($bill ? 'na fatura' : 'no lançamento'), $this->alerts($t)[0]->body);
            $t['client']->post($bill ? "/financial/bills/{$bill->id}/charge" : "/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
            $this->assertTrue($this->entry($t)->settled);
            $this->assertCount(1, $this->asaas['$aact_hmlg_a']['payments']);
        }
    }

    public function test_pagamento_que_chega_por_outra_conta_financeira_explica_e_a_conferencia_da_a_baixa(): void
    {
        [$t, , $p] = $this->charged();
        $other = FinancialAccount::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Custas', 'kind' => 'CHECKING', 'isActive' => true]);
        $this->fakeAsaas();
        $paid = ['status' => 'CONFIRMED'] + $p;
        $this->asaas['$aact_hmlg_a'] = ['customers' => [], 'payments' => [$p['id'] => $paid + ['deleted' => false]], 'webhooks' => []];
        $this->assertSame('IGNORED', $this->asaasEvent($t, 'PAYMENT_CONFIRMED', $paid, null, $other->id));
        $this->assertStringContainsString('conferência automática da madrugada', $this->alerts($t)[0]->body);
        app(ReconcileService::class)->run('TENANTS');
        $this->assertTrue($this->entry($t)->settled);
        // O mesmo pagamento, já com a baixa dada: nada a avisar.
        Alert::admin()->where('tenantId', $t['tenant']->id)->delete();
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p, null, $other->id);
        $this->assertSame([], $this->alerts($t));

        // Vencida há mais tempo do que a conferência alcança: prometer a baixa automática deixaria o lançamento em aberto.
        [$t, , $p] = $this->charged(false, -70);
        $other = FinancialAccount::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Custas', 'kind' => 'CHECKING', 'isActive' => true]);
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p, null, $other->id);
        $this->assertStringContainsString('dê a baixa no Financeiro', $this->alerts($t)[0]->body);

        // A conta do registro não é mais credenciada: a conferência não passa por ela.
        [$t, , $p] = $this->charged();
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnabled' => false]);
        $other = FinancialAccount::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Custas', 'kind' => 'CHECKING', 'isActive' => true]);
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p, null, $other->id);
        $this->assertStringContainsString('dê a baixa no Financeiro', $this->alerts($t)[0]->body);
    }

    public function test_boleto_pago_de_lancamento_ja_recebido_pede_para_conferir_o_pagamento_em_dobro(): void
    {
        [$t, , $p] = $this->charged();
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['chargeExternalId' => null, 'chargeStatus' => null, 'settled' => true, 'settledAt' => Carbon::now()]);
        $this->asaasEvent($t, 'PAYMENT_RECEIVED', ['status' => 'RECEIVED'] + $p);
        $this->assertStringContainsString('pagou duas vezes', $this->alerts($t)[0]->body);
    }
}
