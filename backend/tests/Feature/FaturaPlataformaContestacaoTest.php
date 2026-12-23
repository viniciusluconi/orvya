<?php

namespace Tests\Feature;

use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Contestação e estorno negado: a fatura volta a paga quando o provedor confirma, sem repetir o aviso. */
class FaturaPlataformaContestacaoTest extends TestCase
{
    use FaturaPlataformaFixtures;

    public function test_contestacao_ganha_volta_a_paga_quando_o_provedor_confirma(): void
    {
        foreach (['PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'] as $disputa) {
            $t = $this->ativo();
            $pid = $this->fatura($t['first'])->asaasPaymentId;
            $status = substr($disputa, 8);
            $pago = $this->gateway()->getPayment($pid);
            $this->gateway()->mutateSilently($pid, ['status' => $status]);
            $this->assertSame('PROCESSED', $this->evento($this->gateway()->getPayment($pid), $disputa));

            // Aviso de recebimento atrasado, com a cobrança ainda em disputa no provedor: nada muda.
            $this->assertSame('IGNORED_STALE', $this->evento($pago, 'PAYMENT_RECEIVED'));
            $this->assertSame($status, $this->fatura($t['first'])->status);

            $this->gateway()->mutateSilently($pid, ['status' => 'RECEIVED']);
            if ($status === 'CHARGEBACK_REQUESTED') {
                $this->assertSame('PROCESSED', $this->evento($pago, 'PAYMENT_RECEIVED'));
            } else {
                $t['sa']['client']->post("/superadmin/invoices/{$t['first']}/sync")->assertOk();
            }
            $this->assertSame('RECEIVED', $this->fatura($t['first'])->status);
            $this->assertCount(1, $this->emails($t, 'invoice-paid'));
        }
    }

    public function test_sincronizar_reconhece_cada_etapa_da_contestacao(): void
    {
        $t = $this->ativo();
        $pid = $this->fatura($t['first'])->asaasPaymentId;
        foreach (['CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'] as $status) {
            $this->gateway()->mutateSilently($pid, ['status' => $status]);
            $this->assertSame($status, $t['sa']['client']->post("/superadmin/invoices/{$t['first']}/sync")->json('status'));
        }
    }

    public function test_estorno_negado_nao_repete_o_aviso_de_pagamento(): void
    {
        $t = $this->ativo();
        $pay = $this->gateway()->getPayment($this->fatura($t['first'])->asaasPaymentId);
        $this->assertCount(1, $this->emails($t, 'invoice-paid'));
        $this->evento(['status' => 'REFUND_IN_PROGRESS'] + $pay, 'PAYMENT_REFUND_IN_PROGRESS');
        $this->evento($pay, 'PAYMENT_REFUND_DENIED');
        $this->assertSame('RECEIVED', $this->fatura($t['first'])->status);
        $this->assertCount(1, $this->emails($t, 'invoice-paid'));
    }
}
