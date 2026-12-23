<?php

namespace Tests\Feature;

use App\Models\OutboundMessage;
use App\Models\PlatformInvoice;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\InvoicesAdminService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Avulsa que nunca foi emitida, ou cuja resposta se perdeu. */
class FaturaPlataformaEmissaoTest extends TestCase
{
    use FaturaPlataformaFixtures;

    public function test_avulsa_que_nunca_chegou_ao_provedor_pode_ser_cancelada_depois_do_prazo(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        ProvedorFatura::$antes['createPayment'] = true;
        $id = $this->avulsa($t)->json('id');
        $this->assertNull($this->fatura($id)->asaasPaymentId);
        $cedo = $sa->post("/superadmin/invoices/$id/cancel", ['reason' => 'Não saiu']);
        $cedo->assertStatus(409);
        $this->assertSame('ISSUANCE_VERIFYING', $cedo->json('error.code'));

        PlatformInvoice::admin()->where('id', $id)->update(['createdAt' => Carbon::now()->subMinutes(InvoicesAdminService::ISSUANCE_WINDOW_MINUTES + 1)]);
        $sync = $sa->post("/superadmin/invoices/$id/sync");
        $sync->assertOk();
        $this->assertStringContainsString('não encontrou', (string) $sync->json('failureReason'));
        $r = $sa->post("/superadmin/invoices/$id/cancel", ['reason' => 'Não saiu']);
        $r->assertOk();
        $this->assertSame(['CANCELED', 'FAILED'], [$r->json('status'), $r->json('issuanceStatus')]);
        // Sem a emissão fantasma, o escritório consegue encerrar a assinatura.
        $sa->post("/superadmin/subscriptions/{$this->sub($t)->id}/cancel", ['when' => 'NOW', 'reason' => 'Encerrando'])->assertOk();
    }

    public function test_avulsa_emitida_com_resposta_perdida_e_cancelada_tambem_no_provedor(): void
    {
        $t = $this->ativo();
        ProvedorFatura::$depois['createPayment'] = true;
        $id = $this->avulsa($t)->json('id');
        $this->assertNull($this->fatura($id)->asaasPaymentId);
        $this->assertSame('CANCELED', $t['sa']['client']->post("/superadmin/invoices/$id/cancel", ['reason' => 'Desistência'])->json('status'));
        $this->assertTrue($this->gateway()->getPayment($this->fatura($id)->asaasPaymentId)['deleted']);
    }

    public function test_emissao_que_aparece_depois_de_cancelada_volta_a_ficar_em_aberto(): void
    {
        $t = $this->ativo();
        ProvedorFatura::$antes['createPayment'] = true;
        $id = $this->avulsa($t)->json('id');
        PlatformInvoice::admin()->where('id', $id)->update(['createdAt' => Carbon::now()->subHour()]);
        $t['sa']['client']->post("/superadmin/invoices/$id/cancel", ['reason' => 'Não saiu'])->assertOk();
        $pay = $this->gateway()->createPayment(['customer' => $this->sub($t)->asaasCustomerId, 'billingType' => 'PIX', 'value' => 500, 'dueDate' => self::emDias(3), 'externalReference' => "inv:$id"]);
        $this->evento(['deleted' => true] + $pay, 'PAYMENT_CREATED');
        $this->assertSame('CANCELED', $this->fatura($id)->status);
        PlatformInvoice::admin()->where('id', $id)->update(['asaasPaymentId' => null]);
        $this->evento($pay, 'PAYMENT_CREATED');
        $this->assertSame('PENDING', $this->fatura($id)->status);
    }

    public function test_proporcional_encerrada_sem_emissao_e_refeita_volta_a_ser_cobrada(): void
    {
        $t = $this->ativo();
        $troca = ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'];
        ProvedorFatura::$antes['createPayment'] = true;
        $t['client']->post('/subscription/change-plan', $troca)->assertStatus(502);
        // A troca que falhou já deixa o ajuste encerrado: não há o que o Super Admin cancelar.
        $id = PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'PRORATION')->firstOrFail()->id;
        $this->assertSame('CANCELED', $this->fatura($id)->status);
        $t['sa']['client']->post("/superadmin/invoices/$id/cancel", ['reason' => 'Não saiu'])->assertStatus(409);

        $r = $t['client']->post('/subscription/change-plan', $troca);
        $r->assertOk();
        $this->assertSame(['BUSINESS', 'PENDING'], [$this->sub($t)->plan->code, $r->json('prorationInvoice.status')]);
        $inv = $this->fatura($r->json('prorationInvoice.id'));
        $this->assertSame([null, null], [$inv->canceledAt, $inv->failureReason]);
        $this->vencer($inv->id, 2);
        $this->assertSame(['PAST_DUE', 'PAST_DUE', 0], $this->situacao($t));
    }

    /** Cobrança repetida da mesma fatura (a resposta da primeira emissão se perdeu): o que acontece com ela não muda a que vale. */
    public function test_aviso_de_outra_cobranca_da_mesma_fatura_nao_muda_a_que_esta_valendo(): void
    {
        $t = $this->ativo();
        $id = $this->avulsa($t)->json('id');
        $atual = $this->fatura($id)->asaasPaymentId;
        $gw = $this->gateway();
        $outra = $gw->createPayment(['customer' => $this->sub($t)->asaasCustomerId, 'billingType' => 'PIX', 'value' => 700, 'dueDate' => self::emDias(-2)])['id'];
        $gw->mutateSilently($outra, ['externalReference' => "inv:$id"]);
        $aviso = fn (string $evento, array $x = []) => $this->evento($x + $gw->getPayment($outra), $evento);
        foreach ([['PAYMENT_CREATED', []], ['PAYMENT_UPDATED', []], ['PAYMENT_OVERDUE', ['status' => 'OVERDUE']], ['PAYMENT_DELETED', ['status' => 'DELETED', 'deleted' => true]]] as [$evento, $x]) {
            $this->assertSame('IGNORED', $aviso($evento, $x), $evento);
            $f = $this->fatura($id);
            $this->assertSame([$atual, 'PENDING', '500.00'], [$f->asaasPaymentId, $f->status, B::fixed2($f->value)], $evento);
        }
        $this->assertSame('ACTIVE', $this->sub($t)->status);

        // Cancelada pelo Super Admin, também não volta.
        $t['sa']['client']->post("/superadmin/invoices/$id/cancel", ['reason' => 'Desistência'])->assertOk();
        $aviso('PAYMENT_RESTORED');
        $this->assertSame('CANCELED', $this->fatura($id)->status);
        // O dinheiro que entrou por ela conta: o escritório pagou esta fatura, e ela passa a ser a cobrança que vale.
        $gw->mutateSilently($outra, ['status' => 'RECEIVED', 'paymentDate' => B::todaySP()]);
        $this->assertSame('PROCESSED', $aviso('PAYMENT_RECEIVED'));
        $this->assertSame([$outra, 'RECEIVED'], [$this->fatura($id)->asaasPaymentId, $this->fatura($id)->status]);
    }

    /** Avulsa com duas cobranças no provedor. @return array{0: array<string, mixed>, 1: string, 2: string, 3: string} escritório, fatura, cobrança que vale e a repetida */
    private function comRepetida(): array
    {
        $t = $this->ativo();
        $id = $this->avulsa($t)->json('id');
        $outra = $this->gateway()->createPayment(['customer' => $this->sub($t)->asaasCustomerId, 'billingType' => 'PIX', 'value' => 500, 'dueDate' => self::emDias(3)])['id'];
        $this->gateway()->mutateSilently($outra, ['externalReference' => "inv:$id"]);

        return [$t, $id, (string) $this->fatura($id)->asaasPaymentId, $outra];
    }

    /** Muda a cobrança no provedor e entrega o aviso. */
    private function mudar(string $cobranca, string $evento, array $x = []): string
    {
        $this->gateway()->mutateSilently($cobranca, $x + ['status' => substr($evento, 8)]);

        return $this->evento($this->gateway()->getPayment($cobranca), $evento);
    }

    /** Avisos diferentes sobre a fatura enviados aos Super Admins. */
    private function alertas(string $id): int
    {
        return OutboundMessage::admin()->whereIn('template', ['invoice-alert', 'invoice-refund'])->whereRaw('payload::text LIKE ?', ["%$id%"])->distinct()->count(DB::raw("payload->>'html'"));
    }

    public function test_estorno_e_contestacao_da_cobranca_repetida_que_pagou_a_fatura_valem(): void
    {
        foreach ([
            ['PAYMENT_REFUNDED', ['refundedValue' => 500], 'REFUNDED', '500.00'],
            ['PAYMENT_CHARGEBACK_REQUESTED', [], 'CHARGEBACK_REQUESTED', '0.00'],
            ['PAYMENT_PARTIALLY_REFUNDED', ['status' => 'RECEIVED', 'refundedValue' => 200], 'RECEIVED', '200.00'],
        ] as [$evento, $x, $status, $estornado]) {
            [, $id, $atual, $outra] = $this->comRepetida();
            $this->assertSame('PROCESSED', $this->mudar($outra, 'PAYMENT_RECEIVED'));
            // A que não pagou continua sem efeito.
            $this->assertSame('IGNORED', $this->mudar($atual, 'PAYMENT_OVERDUE'));
            $this->assertSame('PROCESSED', $this->mudar($outra, $evento, $x), $evento);
            $f = $this->fatura($id);
            $this->assertSame([$outra, $status, $estornado], [$f->asaasPaymentId, $f->status, B::fixed2($f->refundedValue)], $evento);
            $this->assertSame(1, $this->alertas($id), $evento);
        }
    }

    public function test_pagas_as_duas_cobrancas_a_fatura_segue_paga_quando_so_uma_e_estornada(): void
    {
        foreach ([[0, 1], [1, 0]] as [$primeira, $estornada]) {
            [, $id, $atual, $outra] = $this->comRepetida();
            $par = [$atual, $outra];
            foreach ([$primeira, 1 - $primeira] as $i) {
                $this->assertSame('PROCESSED', $this->mudar($par[$i], 'PAYMENT_RECEIVED'));
            }
            $this->assertSame($par[$primeira], $this->fatura($id)->asaasPaymentId);
            foreach ([$estornada, $primeira] as $n => $i) {
                $this->assertSame('PROCESSED', $this->mudar($par[$i], 'PAYMENT_REFUNDED', ['refundedValue' => 500]));
                $f = $this->fatura($id);
                $this->assertSame($n ? ['REFUNDED', '500.00'] : ['RECEIVED', '0.00'], [$f->status, B::fixed2($f->refundedValue)]);
                $this->assertSame($n + 1, $this->alertas($id));
            }
        }
        // Estornada a que vale, a fatura passa para a outra, que continua paga.
        [, $id, $atual, $outra] = $this->comRepetida();
        $this->mudar($atual, 'PAYMENT_RECEIVED');
        $this->mudar($outra, 'PAYMENT_RECEIVED');
        $this->assertSame('PROCESSED', $this->mudar($atual, 'PAYMENT_CHARGEBACK_REQUESTED'));
        $this->assertSame([$outra, 'RECEIVED'], [$this->fatura($id)->asaasPaymentId, $this->fatura($id)->status]);
        $this->assertSame(1, $this->alertas($id));
        $this->assertSame('PROCESSED', $this->mudar($outra, 'PAYMENT_REFUNDED', ['refundedValue' => 500]));
        $this->assertSame('REFUNDED', $this->fatura($id)->status);
    }

    public function test_recebimento_antigo_da_cobranca_repetida_ja_estornada_nao_paga_a_fatura(): void
    {
        [, $id, $atual, $outra] = $this->comRepetida();
        $recebida = ['status' => 'RECEIVED'] + $this->gateway()->getPayment($outra);
        $this->mudar($outra, 'PAYMENT_REFUNDED', ['refundedValue' => 500]);
        $this->assertSame('IGNORED_STALE', $this->evento($recebida, 'PAYMENT_RECEIVED'));
        $this->assertSame([$atual, 'PENDING'], [$this->fatura($id)->asaasPaymentId, $this->fatura($id)->status]);
    }
}
