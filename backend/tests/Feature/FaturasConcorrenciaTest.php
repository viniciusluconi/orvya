<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Modules\Financial\BillsService;
use Closure;
use Illuminate\Database\Events\TransactionBeginning;
use Illuminate\Support\Facades\Event;
use Tests\TestCase;

/** Duas ações na mesma fatura: a segunda reconfere a situação sob a trava, e as travas seguem a ordem do evento do provedor. */
class FaturasConcorrenciaTest extends TestCase
{
    use FaturasFixtures;

    /**
     * Executa `$act` uma vez, entre a leitura da fatura e a gravação da próxima ação. No teste tudo corre numa conexão só:
     * a recusa da segunda ação desfaz também `$act`, e o que se confere é a recusa.
     */
    private function antesDaTransacao(Closure $act): void
    {
        $armed = true;
        Event::listen(TransactionBeginning::class, static function (TransactionBeginning $e) use (&$armed, $act) {
            if ($armed && $e->connectionName === 'pgsql') {
                $armed = false;
                $act();
            }
        });
    }

    public function test_cancelar_fatura_paga_no_mesmo_instante_e_recusado(): void
    {
        $s = $this->officeWithBill();
        $id = $s['bill']['id'];
        $this->antesDaTransacao(static fn () => app(BillsService::class)->markPaid($id, self::today()));
        $s['client']->post("/financial/bills/$id/cancel")->assertStatus(409)->assertJsonPath('error.code', 'BILL_PAID');
        $this->assertNotSame('CANCELED', $this->billOf($s)->status);
        $this->assertSame($id, Honorary::admin()->find($s['hons'][0]['id'])->billId);
        $this->assertNull(FinancialEntry::admin()->find($s['bill']['entryId'])->deletedAt);
    }

    public function test_reabrir_nao_ressuscita_fatura_cancelada_no_mesmo_instante(): void
    {
        $s = $this->officeWithBill();
        $id = $s['bill']['id'];
        $s['client']->post("/financial/bills/$id/mark-paid", ['date' => self::today()])->assertOk();
        $this->antesDaTransacao(static function () use ($id) {
            app(BillsService::class)->reopen($id);
            app(BillsService::class)->cancel($id);
        });
        $s['client']->post("/financial/bills/$id/reopen")->assertStatus(409)->assertJsonPath('error.code', 'BILL_NOT_PAID');
    }

    public function test_marcar_paga_fatura_cancelada_no_mesmo_instante_avisa(): void
    {
        $s = $this->officeWithBill();
        $id = $s['bill']['id'];
        $this->antesDaTransacao(static fn () => app(BillsService::class)->cancel($id));
        $s['client']->post("/financial/bills/$id/mark-paid", ['date' => self::today()])->assertStatus(409)->assertJsonPath('error.code', 'BILL_CANCELED');
        $this->assertNotSame('PAID', $this->billOf($s)->status);
    }

    public function test_marcar_paga_com_boleto_emitido_no_mesmo_instante_nao_da_a_baixa(): void
    {
        $s = $this->officeWithBill();
        $id = $s['bill']['id'];
        $this->antesDaTransacao(fn () => $this->billOf($s)->update(['chargeExternalId' => 'pay_1', 'chargeStatus' => 'PENDING']));
        $s['client']->post("/financial/bills/$id/mark-paid", ['date' => self::today()])->assertStatus(409)->assertJsonPath('error.code', 'BILL_HAS_CHARGE');
        $this->assertSame('OPEN', $this->billOf($s)->status);
    }

    public function test_baixa_reabertura_e_cancelamento_travam_o_lancamento_antes_da_fatura(): void
    {
        $s = $this->officeWithBill();
        $id = $s['bill']['id'];
        $log = [];
        Db::app()->beforeExecuting(static function (string $query) use (&$log) {
            if (preg_match('/for update|^update/i', $query) && preg_match('/"(FinancialEntry|Bill)"/', $query, $m)) {
                $log[] = $m[1];
            }
        });
        foreach (['mark-paid', 'reopen', 'cancel'] as $action) {
            $log = [];
            $s['client']->post("/financial/bills/$id/$action", $action === 'mark-paid' ? ['date' => self::today()] : [])->assertOk();
            $this->assertSame('FinancialEntry', $log[0] ?? null, $action);
            $this->assertContains('Bill', $log, $action);
        }
    }
}
