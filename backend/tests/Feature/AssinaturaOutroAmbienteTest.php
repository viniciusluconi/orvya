<?php

namespace Tests\Feature;

use App\Models\PlatformInvoice;
use App\Modules\Asaas\AsaasClient;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

require_once __DIR__.'/AsaasFixtures.php';
require_once __DIR__.'/PlanosFixtures.php';

/** Assinatura criada no modo simulado depois de conectar a chave real: o provedor não a conhece. */
class AssinaturaOutroAmbienteTest extends TestCase
{
    use AsaasFixtures, PlanosFixtures;

    private function conectarChaveReal(): void
    {
        Http::fake(static fn (HttpRequest $q) => Http::response([], 404));
        config(['orvya.asaas.api_key' => '$aact_hmlg_chave-do-servidor-5432', 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['SANDBOX']]);
    }

    public function test_cancelamento_aceito_so_no_orvya_tambem_e_desfeito_so_no_orvya(): void
    {
        $t = $this->ativo();
        $this->conectarChaveReal();
        $t['client']->post('/subscription/cancel', ['reason' => 'x'])->assertOk();
        $t['client']->post('/subscription/reactivate')->assertOk();
        $this->assertSame(['ACTIVE', null], [$this->sub($t)->status, $this->sub($t)->cancelAt]);
        Http::assertNothingSent();
    }

    public function test_mudanca_agendada_e_desfeita_e_a_troca_explica_o_que_fazer(): void
    {
        $t = $this->ativo('BUSINESS');
        $t['client']->post('/subscription/change-plan', ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY'])->assertOk();
        $this->conectarChaveReal();
        $t['client']->del('/subscription/scheduled-change')->assertOk();
        $this->assertNull($this->sub($t)->pendingPlanId);

        foreach (['ESSENCIAL', 'ENTERPRISE'] as $plano) {
            $r = $t['client']->post('/subscription/change-plan', ['planCode' => $plano, 'cycle' => 'MONTHLY'])->assertStatus(409);
            $this->assertSame('BILLING_ENVIRONMENT_MISMATCH', $r->json('error.code'));
            $this->assertStringContainsString('suporte', $r->json('error.message'));
        }
        $this->assertSame(0, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'PRORATION')->count());
        Http::assertNothingSent();
    }
}
