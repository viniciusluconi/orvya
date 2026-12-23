<?php

namespace Tests\Feature;

use App\Models\PlatformInvoice;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Str;
use Tests\ApiClient;
use Tests\TestCase;

require_once __DIR__.'/AssinaturaFixtures.php';

/** Contratação em andamento: retomar, desistir e cancelar mexem só no que é dela. */
class AssinaturaContratacaoTest extends TestCase
{
    use AssinaturaFixtures;

    /** Escritório cancelado que ficou devendo a mensalidade do contrato anterior. */
    private function comDivida(): array
    {
        $t = $this->ativo();
        $divida = $this->aberta($t);
        $this->vencer($t, $divida, 20);
        $t['client']->post('/subscription/cancel', ['reason' => 'x'])->assertOk();
        $this->assertSame(['CANCELED', 'OVERDUE'], [$this->sub($t)->status, $divida->fresh()->status]);

        return $t + ['divida' => $divida];
    }

    private function avulsa(array $t, ApiClient $sa): PlatformInvoice
    {
        $this->tenantRow($t)->update(['document' => $this->cliente['cpfCnpj']]);
        $r = $sa->post('/superadmin/invoices', ['operationId' => (string) Str::uuid(), 'tenantId' => $t['tenant']->id, 'value' => '500.00', 'dueDate' => B::addDaysIso(B::todaySP(), 3), 'description' => 'Implantação', 'billingType' => 'PIX']);

        return PlatformInvoice::admin()->findOrFail($r->assertSuccessful()->json('id'));
    }

    private function vivaNoProvedor(PlatformInvoice $inv): bool
    {
        return empty($this->gateway()->getPayment($inv->asaasPaymentId)['deleted']);
    }

    public function test_desistir_mantem_a_divida_do_contrato_anterior_e_a_cobranca_avulsa(): void
    {
        $t = $this->comDivida();
        $avulsa = $this->avulsa($t, $t['sa']['client']);
        $co = $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $t['client']->del('/subscription/checkout')->assertOk();

        $this->assertSame(['OVERDUE', 'PENDING'], [$t['divida']->fresh()->status, $avulsa->fresh()->status]);
        $this->assertTrue($this->vivaNoProvedor($t['divida']) && $this->vivaNoProvedor($avulsa));
        $nova = PlatformInvoice::admin()->findOrFail($co->json('invoice.id'));
        $this->assertSame('CANCELED', $nova->status);
        $this->assertFalse($this->vivaNoProvedor($nova));
        $this->assertSame('CANCELED', $this->sub($t)->status);
    }

    public function test_retomar_mostra_a_fatura_da_contratacao_atual_e_nao_a_divida_antiga(): void
    {
        $t = $this->comDivida();
        $primeira = $t['client']->post('/subscription/checkout', $this->corpo())->assertOk()->json('invoice.id');
        $this->assertNotSame($t['divida']->id, $primeira);
        $this->assertSame($primeira, $t['client']->post('/subscription/checkout', $this->corpo())->assertOk()->json('invoice.id'));
    }
}
