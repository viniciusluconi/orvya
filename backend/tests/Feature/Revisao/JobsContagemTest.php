<?php

namespace Tests\Feature\Revisao;

use App\Core\Jobs\JobsService;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/**
 * O painel do Super Admin conta os jobs por estado a cada abertura, e a fila retém até 14 dias de registros. A contagem
 * percorre os registros em lotes (SCAN e MGET), sem guardar a lista; `records` filtra pelo estado e, com limite, para de
 * ler assim que junta o bastante (o reprocessamento de falhas usa só os primeiros 1.000). Antes, `counts` e o
 * reprocessamento montavam a lista de todos os registros: com a fila cheia, passavam de 300 MB e o processo morria no
 * limite de memória do PHP (no painel e na suíte de testes, como "Premature end of PHP process").
 *
 * O Redis de teste é compartilhado e retém os jobs das outras rodadas: o teste grava sob um prefixo próprio, e a
 * contagem só vê os registros dele.
 */
class JobsContagemTest extends TestCase
{
    private string $previousPrefix = '';

    protected function setUp(): void
    {
        parent::setUp();
        $client = Redis::connection()->client();
        $this->previousPrefix = (string) $client->getOption(\Redis::OPT_PREFIX);
        $client->setOption(\Redis::OPT_PREFIX, $this->previousPrefix.'contagem-'.self::uid().':');
    }

    protected function tearDown(): void
    {
        $client = Redis::connection()->client();
        $base = (string) $client->getOption(\Redis::OPT_PREFIX);
        if ($base !== $this->previousPrefix) {
            $cursor = null;
            do {
                $keys = $client->scan($cursor, $base.'*', 1000);
                if (is_array($keys) && $keys !== []) {
                    $client->del(array_map(static fn (string $key) => substr($key, strlen($base)), $keys));
                }
            } while ($cursor !== 0 && $cursor !== null);
            $client->setOption(\Redis::OPT_PREFIX, $this->previousPrefix);
        }
        parent::tearDown();
    }

    public function test_conta_por_estado_em_lotes_e_records_filtra_e_para_no_limite(): void
    {
        $client = Redis::connection()->client();
        // Mais de um lote de 500 registros.
        $states = ['waiting' => 3, 'active' => 1, 'completed' => 2, 'failed' => 600, 'delayed' => 1];
        foreach ($states as $state => $n) {
            for ($i = 0; $i < $n; $i++) {
                $client->setex("jobs:$state-$i", 600, json_encode(['id' => "$state-$i", 'name' => 'teste.contagem', 'state' => $state, 'data' => []]));
            }
        }
        // O contador de ids, a pausa da fila e um registro ilegível não contam nem derrubam a contagem.
        $client->setex('jobs:seq', 600, '42');
        $client->setex('jobs:paused', 600, '1');
        $client->setex('jobs:ilegivel', 600, 'registro ilegível');

        $jobs = app(JobsService::class);
        $this->assertSame($states, $jobs->counts());
        $failed = $jobs->records('failed');
        $this->assertCount(600, $failed);
        $this->assertSame(['failed'], array_values(array_unique(array_column($failed, 'state'))));
        $this->assertCount(3, $jobs->records('waiting'));
        $this->assertCount(607, $jobs->records());

        // Com limite, a leitura para no limite; com menos registros que o limite, vêm todos.
        $this->assertCount(250, $jobs->records('failed', 250));
        $this->assertCount(3, $jobs->records('waiting', 250));
        $this->assertSame([], $jobs->records('failed', 0));
    }
}
