<?php

namespace Tests\Feature\Revisao;

use App\Core\Jobs\ReservationHeartbeat;
use Illuminate\Queue\Jobs\RedisJob;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Job com worker morto voltava à fila só depois de 1 h (`retry_after = 3600`); agora a reserva é renovada. */
class JobsReservaTest extends TestCase
{
    private string $queue;

    private string $member;

    protected function setUp(): void
    {
        parent::setUp();
        if (! function_exists('pcntl_fork')) {
            $this->markTestSkipped('pcntl indisponível');
        }
        ReservationHeartbeat::$interval = 1;
        $this->queue = 'rev-hb-'.self::uid();
        $this->member = json_encode(['uuid' => self::uid(), 'job' => 'teste']);
    }

    protected function tearDown(): void
    {
        ReservationHeartbeat::$interval = ReservationHeartbeat::INTERVAL;
        Redis::connection()->client()->del("queues:{$this->queue}:reserved");
        parent::tearDown();
    }

    private function job(): RedisJob
    {
        return new RedisJob(app(), app('queue')->connection('redis'), $this->member, $this->member, 'redis', $this->queue);
    }

    private function expiresIn(): int
    {
        return (int) Redis::connection()->client()->zScore("queues:{$this->queue}:reserved", $this->member) - time();
    }

    private function reserve(int $seconds): void
    {
        Redis::connection()->client()->zAdd("queues:{$this->queue}:reserved", time() + $seconds, $this->member);
    }

    public function test_config_usa_prazo_curto_igual_ao_da_renovacao(): void
    {
        $this->assertSame(ReservationHeartbeat::LEASE, (int) config('queue.connections.redis.retry_after'));
    }

    public function test_renova_a_reserva_enquanto_o_worker_vive_e_para_ao_terminar(): void
    {
        $this->reserve(5);
        $heartbeat = ReservationHeartbeat::start($this->job());
        sleep(3);
        $this->assertGreaterThanOrEqual(ReservationHeartbeat::LEASE - 3, $this->expiresIn());

        $heartbeat->stop();
        $this->reserve(5);
        sleep(3);
        $this->assertLessThanOrEqual(5, $this->expiresIn());
    }

    public function test_renovacao_continua_depois_de_uma_falha_temporaria(): void
    {
        $reserved = "queues:{$this->queue}:reserved";
        $redis = Redis::connection()->client();
        $redis->set($reserved, 'indisponível para renovação');
        $heartbeat = ReservationHeartbeat::start($this->job());
        try {
            sleep(2);
            $redis->del($reserved);
            $this->reserve(5);
            sleep(3);
            $this->assertGreaterThanOrEqual(ReservationHeartbeat::LEASE - 3, $this->expiresIn());
        } finally {
            $heartbeat->stop();
        }
    }

    public function test_worker_morto_para_de_renovar_e_o_job_volta_a_fila(): void
    {
        $this->reserve(5);
        $worker = pcntl_fork();
        if ($worker === 0) {
            // "Worker": inicia a renovação e morre sem cerimônia, como num OOM ou SIGKILL.
            ReservationHeartbeat::start($this->job());
            sleep(2);
            posix_kill(getmypid(), SIGKILL);
        }
        pcntl_waitpid($worker, $status);
        $this->assertGreaterThanOrEqual(ReservationHeartbeat::LEASE - 3, $this->expiresIn()); // renovou enquanto vivia

        $this->reserve(5);
        sleep(3);
        $this->assertLessThanOrEqual(5, $this->expiresIn(), 'O filho órfão não pode continuar renovando a reserva.');
    }

    public function test_job_concluido_nao_e_reservado_de_novo(): void
    {
        $heartbeat = ReservationHeartbeat::start($this->job());
        sleep(2); // sem reserva (o job já saiu do conjunto): o XX não recria
        $heartbeat->stop();
        $this->assertFalse(Redis::connection()->client()->zScore("queues:{$this->queue}:reserved", $this->member));
    }
}
