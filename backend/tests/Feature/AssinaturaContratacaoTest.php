<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Models\OutboundMessage;
use App\Models\Plan;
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

    public function test_plano_fora_da_vitrine_pode_ser_retomado_mas_nao_contratado(): void
    {
        $plano = $this->planoFixture('VITRINE', '300.00');
        $plano->update(['isPublic' => true]);
        $t = $this->trial();
        ProvedorRoteiro::$antes['createSubscription'][] = static fn () => throw new AppError(422, 'ASAAS_invalid_object', 'Recusada', ['status' => 400]);
        $t['client']->post('/subscription/checkout', $this->corpo($plano->code))->assertStatus(422);
        Plan::admin()->where('id', $plano->id)->update(['isPublic' => false, 'isActive' => false]);

        $t['client']->post('/subscription/checkout/preview', ['planCode' => $plano->code, 'cycle' => 'MONTHLY'])->assertOk();
        $r = $t['client']->post('/subscription/checkout', $this->corpo($plano->code))->assertOk();
        $this->assertNotEmpty($r->json('invoice.invoiceUrl'));

        $outro = $this->trial();
        $outro['client']->post('/subscription/checkout', $this->corpo($plano->code))->assertStatus(422);
        $outro['client']->post('/subscription/checkout/preview', ['planCode' => $plano->code, 'cycle' => 'MONTHLY'])->assertStatus(422);
    }

    /** A API só diz que o aviso foi para a fila quando ele foi. */
    public function test_enviar_a_contratacao_de_novo_manda_o_email_e_verificar_a_emissao_nao(): void
    {
        $t = $this->trial();
        $sa = $this->createSuperAdmin()['client'];
        $id = $this->sub($t)->id;
        $avisos = fn () => OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'admin-checkout');
        $this->assertTrue($sa->post("/superadmin/subscriptions/$id/checkout", $this->corpo())->assertOk()->json('emailQueued'));
        $n = $avisos()->count();
        $this->assertGreaterThan(0, $n);
        $avisos()->update(['status' => 'SENT']);

        $this->assertFalse($sa->post("/superadmin/subscriptions/$id/retry-checkout")->assertOk()->json('emailQueued'));
        $this->assertSame($n, $avisos()->count());

        $this->assertTrue($sa->post("/superadmin/subscriptions/$id/checkout", $this->corpo())->assertOk()->json('emailQueued'));
        $this->assertSame(2 * $n, $avisos()->count());
        $this->assertSame($n, $avisos()->where('status', 'QUEUED')->count());
    }
}
