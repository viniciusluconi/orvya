<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\PlatformInvoice;
use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\DunningService;
use App\Modules\Subscription\ReconcileService;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Conferência das assinaturas do Orvya: só diz que corrigiu o que mudou, e cada caso aparece uma vez. */
class ReguaConferenciaTest extends TestCase
{
    use FaturaPlataformaFixtures;

    private function conferir(): ReconciliationRun
    {
        ReconciliationRun::admin()->where('status', 'RUNNING')->update(['status' => 'FAILED', 'finishedAt' => Carbon::now()]);
        app(SettingsService::class)->remove('billing.reconcile');
        $run = app(ReconcileService::class)->start('PLATFORM');
        $this->assertSame('DONE', $run->status, (string) $run->error);

        return $run;
    }

    /** @return Collection<int, ReconciliationItem> */
    private function itens(array $t): Collection
    {
        return ReconciliationItem::admin()->where('tenantId', $t['tenant']->id)->orderBy('createdAt')->orderBy('type')->get();
    }

    /** @return list<string> tipo e situação de cada divergência do escritório */
    private function casos(array $t): array
    {
        return $this->itens($t)->map(static fn ($i) => "{$i->type} {$i->status}")->all();
    }

    private function resolver(array $t, ReconciliationItem $i, string $acao): TestResponse
    {
        return $t['sa']['client']->post("/superadmin/billing/reconciliation/items/{$i->id}/resolve", ['action' => $acao, 'note' => 'Conferido']);
    }

    public function test_o_que_o_aviso_nao_muda_fica_aberto_e_nao_como_corrigido(): void
    {
        $t = $this->ativo();
        $pago = $this->fatura($t['first']);
        $this->gateway()->mutateSilently($pago->asaasPaymentId, ['status' => 'REFUND_REQUESTED']);
        $primeira = $this->conferir();
        $this->assertSame(['STATUS_MISMATCH OPEN'], $this->casos($t));
        $this->assertSame('RECEIVED', $this->fatura($pago->id)->status);

        // A mesma divergência na noite seguinte é o mesmo caso, na conferência mais recente.
        $segunda = $this->conferir();
        $this->assertSame(['STATUS_MISMATCH OPEN'], $this->casos($t));
        $item = $this->itens($t)[0];
        $this->assertSame($segunda->id, $item->runId);
        $this->assertSame(ReconciliationItem::admin()->where('runId', $primeira->id)->where('status', 'OPEN')->count(), $primeira->fresh()->totals['open']);

        $r = $this->resolver($t, $item, 'APPLY_REMOTE')->assertStatus(409);
        $this->assertSame('STILL_DIVERGENT', $r->json('error.code'));
        $this->assertSame('OPEN', $item->fresh()->status);

        // Ignorada com motivo, não volta enquanto nada mudar; se mudar, volta.
        $this->resolver($t, $item, 'IGNORE')->assertOk();
        $this->conferir();
        $this->assertSame(['STATUS_MISMATCH IGNORED'], $this->casos($t));
        $this->gateway()->mutateSilently($pago->asaasPaymentId, ['value' => 300]);
        $this->conferir();
        $this->assertSame(['STATUS_MISMATCH IGNORED', 'STATUS_MISMATCH OPEN', 'VALUE_MISMATCH OPEN'], $this->casos($t));
        // A diferença que some se encerra sozinha.
        $this->gateway()->mutateSilently($pago->asaasPaymentId, ['value' => 219, 'status' => 'RECEIVED']);
        $this->conferir();
        $this->assertSame(['STATUS_MISMATCH IGNORED', 'STATUS_MISMATCH AUTO_FIXED', 'VALUE_MISMATCH AUTO_FIXED'], $this->casos($t));
    }

    public function test_aplicar_corrige_e_encerra_as_repeticoes_do_mesmo_caso(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $this->vencer($inv->id, 3);
        $novo = self::emDias(10);
        $this->gateway()->mutateSilently($inv->asaasPaymentId, ['dueDate' => $novo, 'status' => 'PENDING']);
        foreach (['STATUS_MISMATCH', 'STATUS_MISMATCH', 'DUE_DATE_MISMATCH'] as $tipo) {
            $run = ReconciliationRun::admin()->create(['scope' => 'PLATFORM', 'status' => 'DONE', 'finishedAt' => Carbon::now(), 'totals' => ['open' => 1]]);
            $item = ReconciliationItem::admin()->create(['runId' => $run->id, 'tenantId' => $t['tenant']->id, 'type' => $tipo, 'asaasPaymentId' => $inv->asaasPaymentId, 'localRef' => $inv->id, 'status' => 'OPEN']);
        }
        $this->resolver($t, $this->itens($t)->firstWhere('type', 'STATUS_MISMATCH'), 'APPLY_REMOTE')->assertOk()->assertJsonPath('status', 'APPLIED');
        $this->assertSame(['PENDING', $novo], [$this->fatura($inv->id)->status, B::isoOf($this->fatura($inv->id)->dueDate)]);
        $this->assertSame(1, $this->itens($t)->where('status', 'OPEN')->count());
        $this->assertSame(0, $this->itens($t)->where('status', 'OPEN')->where('type', 'STATUS_MISMATCH')->count());
        $this->conferir();
        $this->assertSame(0, $this->itens($t)->where('status', 'OPEN')->count());
    }

    public function test_prorrogada_no_provedor_com_o_aviso_perdido_nao_e_suspensa(): void
    {
        $regua = app(DunningService::class);
        $regua->savePolicy(['enabled' => true, 'overdueNoticeDays' => [1, 5, 10], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60]);
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $this->vencer($inv->id, 15);
        $novo = self::emDias(10);
        $this->gateway()->mutateSilently($inv->asaasPaymentId, ['dueDate' => $novo, 'status' => 'PENDING']);
        $this->conferir();
        $this->assertSame(['PENDING', $novo], [$this->fatura($inv->id)->status, B::isoOf($this->fatura($inv->id)->dueDate)]);
        $this->assertEqualsCanonicalizing(['DUE_DATE_MISMATCH AUTO_FIXED', 'STATUS_MISMATCH AUTO_FIXED'], $this->casos($t));
        $regua->run();
        $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t));
        $this->assertSame([], $this->emails($t, 'dunning%'));
    }

    public function test_valor_novo_de_fatura_aberta_e_corrigido_sem_mexer_na_situacao_que_nao_avanca(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $inv->update(['status' => 'AWAITING_RISK_ANALYSIS']);
        $this->gateway()->mutateSilently($inv->asaasPaymentId, ['value' => 200, 'status' => 'OVERDUE']);
        $this->conferir();
        $this->assertSame(['AWAITING_RISK_ANALYSIS', 200.0], [$this->fatura($inv->id)->status, (float) (string) $this->fatura($inv->id)->value]);
        $this->assertEqualsCanonicalizing(['STATUS_MISMATCH OPEN', 'VALUE_MISMATCH AUTO_FIXED'], $this->casos($t));
    }

    public function test_contestacao_ganha_volta_a_paga_sozinha(): void
    {
        $t = $this->ativo();
        $inv = $this->fatura($t['first']);
        $inv->update(['status' => 'CHARGEBACK_DISPUTE']);
        $this->conferir();
        $this->assertSame('RECEIVED', $this->fatura($inv->id)->status);
        $this->assertSame(['STATUS_MISMATCH AUTO_FIXED'], $this->casos($t));
    }

    public function test_pago_com_juros_nao_e_divergencia(): void
    {
        $t = $this->ativo();
        $id = $this->fatura($t['first'])->asaasPaymentId;
        $this->gateway()->mutateSilently($id, ['value' => 225.57, 'originalValue' => 219]);
        $this->conferir();
        $this->assertSame([], $this->casos($t));
        $this->gateway()->mutateSilently($id, ['originalValue' => null]);
        $this->conferir();
        $this->conferir();
        $this->assertSame(['VALUE_MISMATCH OPEN'], $this->casos($t));
    }

    public function test_paga_com_juros_e_o_aviso_perdido_mantem_o_valor_da_fatura(): void
    {
        $pago = ['status' => 'RECEIVED', 'paymentDate' => B::todaySP(), 'clientPaymentDate' => B::todaySP(), 'value' => 225.57, 'originalValue' => 219];
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $this->vencer($inv->id, 5);
        $this->gateway()->mutateSilently($inv->asaasPaymentId, $pago);
        $this->conferir();
        $this->assertSame(['RECEIVED', 219.0], [$this->fatura($inv->id)->status, (float) (string) $this->fatura($inv->id)->value]);
        $this->assertSame(['STATUS_MISMATCH AUTO_FIXED'], $this->casos($t));
        $this->conferir();
        $this->assertSame(['STATUS_MISMATCH AUTO_FIXED'], $this->casos($t));

        // O mesmo ao sincronizar a assinatura, e quando a fatura nem tinha chegado aqui.
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $this->vencer($inv->id, 5);
        $this->gateway()->mutateSilently($inv->asaasPaymentId, $pago);
        $t['sa']['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/sync")->assertSuccessful();
        $this->assertSame(['RECEIVED', 219.0], [$this->fatura($inv->id)->status, (float) (string) $this->fatura($inv->id)->value]);
        $id = $inv->asaasPaymentId;
        $inv->delete();
        $this->conferir();
        $nova = PlatformInvoice::admin()->where('asaasPaymentId', $id)->firstOrFail();
        $this->assertSame(['RECEIVED', 219.0], [$nova->status, (float) (string) $nova->value]);
        $this->assertSame(0, ReconciliationItem::admin()->where('asaasPaymentId', $id)->where('status', 'OPEN')->count());

        // Estornada depois, a fatura também continua com o valor dela.
        $nova->update(['status' => 'REFUNDED', 'refundedValue' => '225.57']);
        $this->gateway()->mutateSilently($id, ['status' => 'REFUNDED']);
        $this->conferir();
        $this->assertSame(0, ReconciliationItem::admin()->where('asaasPaymentId', $id)->where('status', 'OPEN')->count());
        $this->assertSame(219.0, (float) (string) $nova->fresh()->value);
    }

    public function test_ignorada_que_se_resolveu_volta_a_avisar_se_acontecer_de_novo(): void
    {
        $t = $this->ativo();
        $id = $this->sub($t)->asaasSubscriptionId;
        $this->gateway()->updateSubscription($id, ['status' => 'INACTIVE']);
        $this->conferir();
        $this->resolver($t, $this->itens($t)[0], 'IGNORE')->assertOk();
        $this->conferir();
        $this->assertSame(['SUBSCRIPTION_MISMATCH IGNORED'], $this->casos($t));

        $this->gateway()->updateSubscription($id, ['status' => 'ACTIVE']);
        $this->conferir();
        $this->conferir();
        $this->assertSame(['SUBSCRIPTION_MISMATCH IGNORED'], $this->casos($t));
        $this->assertSame('Conferido', $this->itens($t)[0]->note);

        $this->gateway()->updateSubscription($id, ['status' => 'INACTIVE']);
        $this->conferir();
        $this->assertSame(['SUBSCRIPTION_MISMATCH IGNORED', 'SUBSCRIPTION_MISMATCH OPEN'], $this->casos($t));
        // Ignorada outra vez, volta a ficar calada enquanto nada mudar.
        $this->resolver($t, $this->itens($t)->firstWhere('status', 'OPEN'), 'IGNORE')->assertOk();
        $this->conferir();
        $this->assertSame(['SUBSCRIPTION_MISMATCH IGNORED', 'SUBSCRIPTION_MISMATCH IGNORED'], $this->casos($t));
    }

    public function test_recorrencia_com_valor_ou_ciclo_de_outra_contratacao_aparece(): void
    {
        foreach ([['value' => 419], ['cycle' => 'YEARLY']] as $errado) {
            $t = $this->ativo();
            $id = $this->sub($t)->asaasSubscriptionId;
            $this->conferir();
            $this->assertSame([], $this->casos($t));
            $this->gateway()->updateSubscription($id, $errado + ['updatePendingPayments' => false]);
            $this->conferir();
            $this->conferir();
            $this->assertSame(['SUBSCRIPTION_MISMATCH OPEN'], $this->casos($t), json_encode($errado));
        }
        // Mudança agendada: o provedor já tem o valor da próxima renovação.
        $t = $this->ativo('BUSINESS');
        $t['client']->post('/subscription/change-plan', ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY'])->assertOk();
        $this->assertNotNull($this->sub($t)->pendingChangeAt);
        $this->conferir();
        $this->assertSame([], $this->casos($t));
    }
}
