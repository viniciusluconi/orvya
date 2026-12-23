<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Asaas\AsaasUpstreamError;
use App\Modules\Asaas\RealAsaasGateway;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;
use Throwable;

require_once __DIR__.'/AsaasFixtures.php';
require_once __DIR__.'/PlanosFixtures.php';

/** Adaptador HTTP do Asaas: emissão sem resposta conclusiva e listas longas. */
class AsaasGatewayRealTest extends TestCase
{
    use AsaasFixtures, PlanosFixtures;

    private function real(): RealAsaasGateway
    {
        return new RealAsaasGateway(AsaasClient::forEnvironment('$aact_hmlg_k', 'SANDBOX'), 'SANDBOX');
    }

    public static function emissoes(): array
    {
        $casos = [];
        foreach (['createSubscription', 'createPayment', 'createInvoice'] as $metodo) {
            foreach ([503, 429, 401] as $consulta) {
                $casos["$metodo com a consulta em $consulta"] = [$metodo, $consulta];
            }
        }

        return $casos;
    }

    /** Se a consulta que confirmaria a emissão também falha, a emissão continua incerta: nunca vira recusa. */
    #[DataProvider('emissoes')]
    public function test_consulta_que_falha_nao_apaga_a_incerteza_da_emissao(string $metodo, int $consulta): void
    {
        $posts = 0;
        Http::fake(static function (HttpRequest $q) use (&$posts, $consulta) {
            $posts += $q->method() === 'POST' ? 1 : 0;

            return Http::response([], $q->method() === 'POST' ? 503 : $consulta);
        });
        try {
            $this->real()->$metodo(['customer' => 'c', 'value' => 10, 'externalReference' => 'sub:1']);
            $this->fail('devia falhar');
        } catch (Throwable $e) {
            $this->assertInstanceOf(AsaasUpstreamError::class, $e);
            $this->assertTrue(B::uncertain($e), 'a emissão continua incerta');
        }
        $this->assertSame(1, $posts);
    }

    /** O provedor aceitou a assinatura, mas a resposta e a consulta falharam: desistir encontra e remove a recorrência. */
    public function test_assinatura_aceita_sem_confirmacao_e_removida_na_desistencia(): void
    {
        config(['orvya.asaas.api_key' => '$aact_hmlg_chave-do-servidor-5432', 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['SANDBOX']]);
        $t = $this->trial();
        $remota = null;
        $fora = true;
        $excluidas = [];
        Http::fake(static function (HttpRequest $q) use (&$remota, &$fora, &$excluidas) {
            $caminho = (string) parse_url($q->url(), PHP_URL_PATH);
            if ($q->method() === 'POST' && str_ends_with($caminho, '/customers')) {
                return Http::response(['id' => 'cus_1']);
            }
            if ($q->method() === 'POST') {
                $remota = ['id' => 'sub_viva', 'status' => 'ACTIVE'] + json_decode($q->body(), true);

                return Http::response([], 503);
            }
            if ($q->method() === 'DELETE') {
                $excluidas[] = basename($caminho);

                return Http::response(['deleted' => true]);
            }
            if (str_ends_with($caminho, '/payments')) {
                return Http::response(['data' => [], 'hasMore' => false]);
            }

            return $remota && $fora ? Http::response([], 429) : Http::response(['data' => $remota ? [$remota] : [], 'hasMore' => false]);
        });
        $t['client']->post('/subscription/checkout', $this->corpo())->assertStatus(502);
        $this->assertSame('VERIFYING', $this->sub($t)->asaasStatus);
        $fora = false;
        $t['client']->del('/subscription/checkout')->assertOk();
        $this->assertSame(['sub_viva'], $excluidas);
        $this->assertSame('TRIAL', $this->sub($t)->status);
    }

    public static function listas(): array
    {
        return ['cobranças' => ['listPayments', 10100], 'notas' => ['listInvoices', 5100]];
    }

    #[DataProvider('listas')]
    public function test_lista_longa_vai_ate_a_ultima_pagina(string $metodo, int $total): void
    {
        Http::fake(static function (HttpRequest $q) use ($total) {
            parse_str((string) parse_url($q->url(), PHP_URL_QUERY), $f);
            $de = (int) $f['offset'];

            return Http::response(['data' => array_map(static fn ($i) => ['id' => "r_$i"], range($de, min($de + 100, $total) - 1)), 'hasMore' => $de + 100 < $total]);
        });
        $lista = $this->real()->$metodo([]);
        $this->assertCount($total, $lista);
        $this->assertSame('r_'.($total - 1), end($lista)['id']);
    }

    public function test_lista_de_clientes_vai_ate_a_ultima_pagina_e_pagina_vazia_e_erro(): void
    {
        $total = 10100;
        Http::fake(static function (HttpRequest $q) use (&$total) {
            parse_str((string) parse_url($q->url(), PHP_URL_QUERY), $f);
            $de = (int) $f['offset'];

            return $de >= $total ? Http::response(['data' => [], 'hasMore' => true])
                : Http::response(['data' => array_fill(0, 100, ['id' => 'cus']), 'hasMore' => $total === 200 || $de + 100 < $total]);
        });
        $this->assertCount(10100, $this->real()->listCustomers());
        $total = 200;
        $this->expectException(AppError::class);
        $this->real()->listCustomers();
    }

    /** A resposta da emissão se perdeu: a cobrança já estornada do mesmo registro não é a que acabou de ser pedida. */
    public function test_resposta_incerta_nao_devolve_a_cobranca_ja_estornada(): void
    {
        $rows = [['id' => 'pay_velha', 'status' => 'REFUNDED', 'externalReference' => 'entry:1']];
        Http::fake(static function (HttpRequest $q) use (&$rows) {
            return $q->method() === 'POST' ? Http::response([], 503) : Http::response(['data' => $rows, 'hasMore' => false]);
        });
        $emit = fn () => $this->real()->createPayment(['customer' => 'c', 'value' => 10, 'externalReference' => 'entry:1']);
        try {
            $emit();
            $this->fail('devia continuar incerta');
        } catch (Throwable $e) {
            $this->assertTrue(B::uncertain($e));
        }
        $rows[] = ['id' => 'pay_nova', 'status' => 'PENDING', 'externalReference' => 'entry:1'];
        $this->assertSame('pay_nova', $emit()['id']);
        // Quem consulta pela referência de uma fatura só dela ainda vê o estorno.
        $rows = [$rows[0]];
        $this->assertSame('pay_velha', $this->real()->findPaymentByExternalReference('entry:1')['id']);
    }
}
