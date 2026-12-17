<?php

namespace Tests\Feature;

use App\Modules\Captain\Knowledge\EmbeddingClient;
use App\Modules\Captain\Knowledge\EmbeddingException;
use App\Modules\Captain\Knowledge\Embeddings;
use App\Modules\Captain\Knowledge\FakeEmbeddings;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Embeddings da base de conhecimento do Assistente: os prefixos que o modelo e5 espera, o envio em lotes, a conferência
 * da dimensão (que é a da coluna `vector`) e as falhas do serviço. Nenhum teste chama o serviço de verdade.
 */
class CaptainEmbeddingsTest extends TestCase
{
    private const URL = 'http://embeddings.test:3500';

    protected function setUp(): void
    {
        parent::setUp();
        config(['orvya.captain.embeddings.url' => self::URL, 'orvya.captain.embeddings.dimensions' => 4, 'orvya.captain.embeddings.batch' => 2]);
    }

    /** @return list<float> */
    private static function vector(float $first): array
    {
        return [$first, 0.0, 0.0, 0.0];
    }

    public function test_indexar_e_perguntar_usam_prefixos_diferentes_e_mandam_truncate_e_normalize(): void
    {
        Http::fake([self::URL.'/embed' => Http::response([self::vector(0.1)])]);
        $q = (new EmbeddingClient)->embedQuery('qual o prazo da réplica?');
        $this->assertSame(self::vector(0.1), $q);
        Http::assertSent(function ($req) {
            return $req->url() === self::URL.'/embed'
                && $req['inputs'] === ['query: qual o prazo da réplica?']
                && $req['truncate'] === true
                && $req['normalize'] === true;
        });

        Http::fake([self::URL.'/embed' => Http::response([self::vector(0.2)])]);
        (new EmbeddingClient)->embedPassages(['O prazo é de 15 dias úteis.']);
        Http::assertSent(fn ($req) => $req['inputs'] === ['passage: O prazo é de 15 dias úteis.']);
    }

    public function test_os_trechos_vao_em_lotes_e_voltam_na_ordem_pedida(): void
    {
        Http::fake([self::URL.'/embed' => Http::sequence()
            ->push([self::vector(0.1), self::vector(0.2)])
            ->push([self::vector(0.3)])]);
        $r = (new EmbeddingClient)->embedPassages(['um', 'dois', 'três']);
        $this->assertSame([self::vector(0.1), self::vector(0.2), self::vector(0.3)], $r);
        $sent = [];
        Http::assertSentCount(2);
        Http::assertSent(function ($req) use (&$sent) {
            $sent[] = $req['inputs'];

            return true;
        });
        $this->assertSame([['passage: um', 'passage: dois'], ['passage: três']], $sent);
    }

    public function test_texto_vazio_nao_chega_a_sair_do_orvya(): void
    {
        Http::fake();
        try {
            (new EmbeddingClient)->embedPassages(['um', '   ']);
            $this->fail('Deveria ter falhado.');
        } catch (EmbeddingException $e) {
            $this->assertSame('REQUEST', $e->kind);
        }
        Http::assertNothingSent();
    }

    public function test_vetor_de_outro_tamanho_indica_modelo_trocado_e_falha(): void
    {
        Http::fake([self::URL.'/embed' => Http::response([[0.1, 0.2]])]);
        try {
            (new EmbeddingClient)->embedQuery('oi');
            $this->fail('Deveria ter falhado.');
        } catch (EmbeddingException $e) {
            $this->assertSame('UPSTREAM', $e->kind);
            $this->assertStringContainsString('outro tamanho', $e->getMessage());
        }
    }

    /**
     * Um teste por caso, e não uma fila de respostas: o cliente repete a tentativa quando o serviço falha, então a
     * segunda resposta da fila seria consumida pela repetição da primeira chamada.
     */
    public function test_servico_fora_do_ar_vale_nova_tentativa(): void
    {
        Http::fake([self::URL.'/embed' => Http::response([], 503)]);
        try {
            (new EmbeddingClient)->embedQuery('oi');
            $this->fail('Deveria ter falhado.');
        } catch (EmbeddingException $e) {
            $this->assertSame('UPSTREAM', $e->kind);
        }
    }

    public function test_pedido_recusado_nao_vale_nova_tentativa(): void
    {
        Http::fake([self::URL.'/embed' => Http::response(['error' => 'bad'], 413)]);
        try {
            (new EmbeddingClient)->embedQuery('oi');
            $this->fail('Deveria ter falhado.');
        } catch (EmbeddingException $e) {
            $this->assertSame('REQUEST', $e->kind);
        }
    }

    public function test_motor_falso_dos_testes_e_estavel_normalizado_e_registra_as_chamadas(): void
    {
        $fake = new FakeEmbeddings(8);
        $this->assertSame(8, $fake->dimensions());
        $a = $fake->embedQuery('prazo da réplica');
        $b = $fake->embedQuery('prazo da réplica');
        $c = $fake->embedQuery('audiência de conciliação');
        $this->assertSame($a, $b);
        $this->assertNotSame($a, $c);
        $norm = sqrt(array_sum(array_map(static fn (float $v) => $v * $v, $a)));
        $this->assertEqualsWithDelta(1.0, $norm, 0.0001);
        $this->assertCount(8, $fake->embedPassages(['um', 'dois'])[0]);
        $this->assertSame(['query', 'query', 'query', 'passage'], array_column($fake->calls, 'kind'));
    }

    public function test_o_servico_registrado_no_app_e_o_cliente_de_verdade(): void
    {
        $this->assertInstanceOf(EmbeddingClient::class, app(Embeddings::class));
    }
}
