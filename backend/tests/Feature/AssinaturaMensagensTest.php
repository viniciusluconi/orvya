<?php

namespace Tests\Feature;

use App\Models\PlatformInvoice;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Asaas\AsaasUpstreamError;
use App\Modules\Asaas\RealAsaasGateway;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;
use Throwable;

require_once __DIR__.'/AssinaturaFixtures.php';

/** O que o escritório lê quando a cobrança falha: sem nome de fornecedor, sem código e sem botão que ele não tem. */
class AssinaturaMensagensTest extends TestCase
{
    use AssinaturaFixtures;

    private function semFornecedor(string $mensagem): void
    {
        $this->assertDoesNotMatchRegularExpression('/asaas|sincroniz|verificar emissão|\b[45]\d\d\b/iu', $mensagem);
    }

    public function test_assinatura_que_sumiu_do_provedor_manda_falar_com_o_suporte(): void
    {
        $t = $this->ativo();
        $this->gateway()->deleteSubscription($this->sub($t)->asaasSubscriptionId);
        $r = $t['client']->post('/subscription/change-plan', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->assertStatus(409);
        $this->assertSame('REMOTE_SUBSCRIPTION_MISSING', $r->json('error.code'));
        $this->semFornecedor($r->json('error.message'));
        $this->assertStringContainsString('suporte', $r->json('error.message'));
    }

    public function test_pagamento_com_cartao_sem_confirmacao(): void
    {
        $t = $this->ativo();
        $fatura = $this->aberta($t);
        $corpo = [
            'card' => ['holderName' => 'Maria Teste', 'number' => '4111 1111 1111 1111', 'expiryMonth' => '12', 'expiryYear' => '2030', 'ccv' => '123'],
            'holder' => ['cpfCnpj' => '52998224725', 'phone' => '11987654321', 'postalCode' => '01310100', 'addressNumber' => '10'],
        ];
        ProvedorRoteiro::$antes['payWithCreditCard'][] = static fn () => throw AsaasUpstreamError::make('x', null, network: true);
        $r = $t['client']->post("/subscription/invoices/{$fatura->id}/card", $corpo)->assertStatus(502);
        $this->assertSame('CARD_PAYMENT_UNCERTAIN', $r->json('error.code'));
        $this->semFornecedor($r->json('error.message'));
        $r = $t['client']->post("/subscription/invoices/{$fatura->id}/card", $corpo)->assertStatus(409);
        $this->assertSame('CARD_PAYMENT_VERIFYING', $r->json('error.code'));
        $this->semFornecedor($r->json('error.message'));
        Redis::connection()->del("card:verify:{$fatura->id}");
        $this->assertSame('PENDING', PlatformInvoice::admin()->findOrFail($fatura->id)->status);
    }

    public static function respostas(): array
    {
        return [
            'instável' => [503, []], 'muitas requisições' => [429, []], 'não encontrado' => [404, []], 'recusa sem explicação' => [400, []],
            'documento recusado' => [400, ['errors' => [['code' => 'invalid_cpfCnpj', 'description' => 'x']]]],
            'dados recusados' => [400, ['errors' => [['code' => 'invalid_object']]]], 'resposta sem conteúdo' => [200, null],
        ];
    }

    #[DataProvider('respostas')]
    public function test_erro_do_provedor_chega_em_linguagem_de_quem_usa(int $status, ?array $corpo): void
    {
        AsaasClient::$retryDelaysMs = [];
        try {
            Http::fake(static fn () => $corpo === null ? Http::response('', $status) : Http::response($corpo, $status));
            (new RealAsaasGateway(AsaasClient::forEnvironment('$aact_hmlg_k', 'SANDBOX'), 'SANDBOX'))->createPayment(['customer' => 'c', 'value' => 10]);
            $this->fail('devia falhar');
        } catch (Throwable $e) {
            $this->semFornecedor($e->getMessage());
        } finally {
            AsaasClient::$retryDelaysMs = [1000, 4000, 10000];
        }
    }
}
