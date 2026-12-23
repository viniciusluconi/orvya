<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Models\Bill;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Modules\Billing\BillingUtil;
use App\Modules\Financial\BillsService;
use Tests\TestCase;

/** Editar o lançamento de uma fatura: situação e datas andam juntas com a fatura. */
class LancamentosFaturaTest extends TestCase
{
    use FinancialFixtures;

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private function fatura(string $due): array
    {
        $s = $this->billable();
        $bill = $s['client']->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$s['hons'][0]['id']], 'dueDate' => $due])->assertStatus(201)->json();

        return [$s, $bill];
    }

    public function test_marcar_como_recebida_na_edicao_paga_a_fatura(): void
    {
        $today = self::today();
        [$s, $bill] = $this->fatura($today);
        $path = "/financial/entries/{$bill['entryId']}";
        $s['client']->put($path, ['settled' => true, 'settledAt' => $today, 'description' => 'Paga em mãos'])->assertOk()
            ->assertJsonPath('settled', true)->assertJsonPath('bill.status', 'PAID')->assertJsonPath('description', 'Paga em mãos');
        $this->assertSame($today, Bill::admin()->find($bill['id'])->paidAt->format('Y-m-d'));
        $this->assertSame('RECEIVED', Honorary::admin()->find($s['hons'][0]['id'])->status);

        // A data do recebimento corrigida no lançamento vale para a fatura.
        $yesterday = now()->parse($today)->subDay()->format('Y-m-d');
        $s['client']->put($path, ['settledAt' => $yesterday])->assertOk();
        $this->assertSame($yesterday, Bill::admin()->find($bill['id'])->paidAt->format('Y-m-d'));

        // Voltar a "A receber" pela edição não é ignorado em silêncio: a resposta diz por onde desfazer.
        $r = $s['client']->put($path, ['settled' => false, 'description' => 'Outro texto']);
        $r->assertStatus(422)->assertJsonPath('error.code', 'ENTRY_FROM_BILL');
        $this->assertStringContainsString('Desfazer baixa', $r->json('error.message'));
        $this->assertSame('Paga em mãos', FinancialEntry::admin()->find($bill['entryId'])->description);
        $s['client']->post("$path/unsettle")->assertOk()->assertJsonPath('settled', false)->assertJsonPath('bill.status', 'OPEN');
    }

    public function test_adiar_fatura_vencida_tira_a_situacao_vencida(): void
    {
        [$s, $bill] = $this->fatura(BillingUtil::addMonthsIso(self::today(), -1));
        $overdue = fn () => Ctx::runAsTenant($s['tenant']->id, fn () => app(BillsService::class)->markOverdue());
        $overdue();
        $this->assertSame('OVERDUE', Bill::admin()->find($bill['id'])->status);
        $path = "/financial/entries/{$bill['entryId']}";
        $next = BillingUtil::addMonthsIso(self::today(), 1);
        $s['client']->put($path, ['dueDate' => $next])->assertOk()->assertJsonPath('bill.status', 'OPEN');
        $this->assertSame($next, Bill::admin()->find($bill['id'])->dueDate->format('Y-m-d'));
        $this->assertSame(0, $s['client']->get('/financial/bills?status=OVERDUE')->json('count'));
        $overdue();
        $this->assertSame('OPEN', Bill::admin()->find($bill['id'])->status);
    }

    public function test_vencimento_de_fatura_paga_nao_se_separa_do_lancamento(): void
    {
        $today = self::today();
        [$s, $bill] = $this->fatura($today);
        $s['client']->post("/financial/bills/{$bill['id']}/mark-paid", ['date' => $today])->assertOk();
        $next = BillingUtil::addMonthsIso($today, 1);
        $s['client']->put("/financial/entries/{$bill['entryId']}", ['dueDate' => $next])->assertOk()->assertJsonPath('bill.status', 'PAID');
        $this->assertSame($next, Bill::admin()->find($bill['id'])->dueDate->format('Y-m-d'));
    }
}
