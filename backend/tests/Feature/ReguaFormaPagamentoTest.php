<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Asaas\AsaasService;
use App\Modules\Subscription\SubscriptionAdminOps;
use App\Modules\Subscription\SubscriptionReads;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Forma de pagamento, sincronia e mudança agendada da assinatura. */
class ReguaFormaPagamentoTest extends TestCase
{
    use FaturaPlataformaFixtures;

    public function test_trocar_a_forma_de_pagamento_descarta_o_pix_guardado(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $chaves = static fn () => Redis::connection()->keys("*asaas:pix:{$inv->asaasPaymentId}*");
        app(SubscriptionReads::class)->invoicePix($inv->id);
        $this->assertCount(1, $chaves());
        $t['sa']['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/billing-type", ['billingType' => 'BOLETO'])->assertOk();
        $this->assertSame([], $chaves());
    }

    public function test_assinatura_de_outro_ambiente_guarda_so_a_preferencia(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $antes = $inv->billingType;
        // Volta ao serviço de verdade, que escolhe o provedor pela chave.
        $this->app->forgetInstance(AsaasService::class);
        Http::fake(static fn (HttpRequest $q) => Http::response([], 404));
        config(['orvya.asaas.api_key' => '$aact_hmlg_chave-do-servidor-5432', 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['SANDBOX']]);
        $t['sa']['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/billing-type", ['billingType' => 'BOLETO'])->assertOk();
        $this->assertSame('BOLETO', $this->sub($t)->billingType);
        $this->assertSame($antes, $this->fatura($inv->id)->billingType);
        Http::assertNothingSent();
    }

    public function test_sincronizar_acha_a_contratacao_avisada_antes_da_resposta(): void
    {
        $t = $this->trial();
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $id = $this->sub($t)->asaasSubscriptionId;
        // O aviso de criação gravou ACTIVE e a resposta, com o id, se perdeu.
        $this->sub($t)->update(['asaasSubscriptionId' => null, 'asaasStatus' => 'ACTIVE']);
        app(SubscriptionAdminOps::class)->sync($t['tenant']->id, recoverCheckout: false);
        $this->assertSame($id, $this->sub($t)->asaasSubscriptionId);
    }

    public function test_mudanca_agendada_de_quem_nao_paga_nao_conta_como_receita(): void
    {
        $delta = function (array $campos): float {
            $t = $this->ativo();
            $t['sa']['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/change-plan", ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY', 'when' => 'NEXT_RENEWAL'])->assertOk();
            $this->sub($t)->update($campos + ['pendingChangeAt' => Carbon::now()->subSecond()]);
            app(SubscriptionService::class)->applyScheduled();

            return (float) AuditLog::admin()->where('entityId', $this->sub($t)->id)->where('action', 'subscription.plan.change')->firstOrFail()->after['deltaMrr'];
        };
        $this->assertSame([0.0, 0.0, 200.0], [$delta(['isComplimentary' => true]), $delta(['status' => 'SUSPENDED']), $delta([])]);
    }
}
