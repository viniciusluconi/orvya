<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Models\Alert;
use App\Models\Bill;
use App\Modules\Billing\BillingUtil;
use App\Modules\Financial\BillsService;
use Illuminate\Support\Carbon;
use RuntimeException;
use Tests\TestCase;

/** Aviso "Fatura vencida": sai uma vez por fatura, venha o vencimento da rotina das 8h ou do provedor. */
class FaturasVencidasTest extends TestCase
{
    use FaturasFixtures;

    private static function yesterday(): string
    {
        return Carbon::parse(self::today())->subDay()->format('Y-m-d');
    }

    private function notices(array $s): int
    {
        return Alert::admin()->where('tenantId', $s['tenant']->id)->where('title', "Fatura nº {$s['bill']['number']} vencida")->count();
    }

    public function test_fatura_vencida_pelo_provedor_tambem_avisa_uma_vez(): void
    {
        $s = $this->officeWithBill();
        $pay = $this->issueCharge($s);
        $this->billOf($s)->update(['dueDate' => self::yesterday()]);
        $this->providerEvent($s, 'PAYMENT_OVERDUE', $pay);
        $this->assertSame(['OVERDUE', 0], [$this->billOf($s)->status, $this->notices($s)]);
        app(BillsService::class)->markOverdue();
        $this->assertSame(1, $this->notices($s));
        app(BillsService::class)->markOverdue();
        $this->assertSame(1, $this->notices($s));
    }

    public function test_quem_ja_foi_avisado_nao_recebe_de_novo_nem_o_atraso_antigo_vira_aviso(): void
    {
        $s = $this->officeWithBill(self::yesterday());
        // Aviso gravado antes de existir a chave que impede a repetição.
        Bill::admin()->where('id', $s['bill']['id'])->update(['status' => 'OVERDUE']);
        Alert::admin()->create(['tenantId' => $s['tenant']->id, 'userId' => $s['user']->id, 'category' => 'FINANCIAL', 'title' => "Fatura nº {$s['bill']['number']} vencida", 'link' => "/app/financial/bills?bill={$s['bill']['id']}"]);
        app(BillsService::class)->markOverdue();
        $this->assertSame(1, $this->notices($s));

        $old = $this->officeWithBill(BillingUtil::addMonthsIso(self::today(), -2));
        Bill::admin()->where('id', $old['bill']['id'])->update(['status' => 'OVERDUE']);
        app(BillsService::class)->markOverdue();
        $this->assertSame(0, $this->notices($old));
    }

    public function test_falha_ao_gravar_o_aviso_nao_marca_a_fatura_e_a_proxima_rodada_avisa(): void
    {
        $s = $this->officeWithBill(self::yesterday());
        $armed = true;
        Db::app()->beforeExecuting(static function (string $query) use (&$armed) {
            if ($armed && str_starts_with($query, 'insert into "Alert"')) {
                $armed = false;
                throw new RuntimeException('falha injetada');
            }
        });
        $this->assertSame(1, app(BillsService::class)->markOverdue()['failed']);
        $this->assertSame(['OPEN', 0], [$this->billOf($s)->status, $this->notices($s)]);
        $this->assertSame(0, app(BillsService::class)->markOverdue()['failed']);
        $this->assertSame(['OVERDUE', 1], [$this->billOf($s)->status, $this->notices($s)]);
    }
}
