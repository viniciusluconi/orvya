<?php

namespace Tests\Feature\Revisao;

use Illuminate\Queue\RedisQueue;
use Tests\TestCase;

/**
 * `read error on connection to redis:6379` a cada ~9 s no Horizon: o BLPOP da fila esperava `block_for` = 5 s numa
 * conexão com `read_timeout` = 5 s. Os dois prazos venciam juntos, o phpredis desistia da leitura e o worker tratava
 * a `RedisException` como conexão perdida (para e é recriado pelo Horizon).
 */
class FilaRedisTest extends TestCase
{
    public function test_espera_do_blpop_cabe_no_timeout_de_leitura_da_conexao_da_fila(): void
    {
        $queue = (array) config('queue.connections.redis');
        $redis = (array) config('database.redis.'.($queue['connection'] ?? 'default'));

        $this->assertGreaterThan(0, (int) $queue['block_for'], 'block_for 0 bloquearia sem limite');
        // Folga de pelo menos 1 s para a latência da rede e do servidor depois do fim da espera.
        $this->assertLessThanOrEqual((float) $redis['read_timeout'] - 1, (float) $queue['block_for']);
    }

    public function test_pop_em_fila_vazia_espera_block_for_e_volta_sem_excecao(): void
    {
        /** @var RedisQueue $connection */
        $connection = app('queue')->connection('redis');
        $name = 'rev-vazia-'.self::uid();
        $blockFor = (int) config('queue.connections.redis.block_for');

        for ($i = 0; $i < 3; $i++) {
            $started = microtime(true);
            $this->assertNull($connection->pop($name));
            $this->assertGreaterThanOrEqual($blockFor - 0.5, microtime(true) - $started, 'o BLPOP deveria esperar block_for');
        }
    }
}
