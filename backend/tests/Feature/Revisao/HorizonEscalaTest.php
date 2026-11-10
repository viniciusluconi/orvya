<?php

namespace Tests\Feature\Revisao;

use Illuminate\Contracts\Queue\Factory as QueueFactory;
use Laravel\Horizon\AutoScaler;
use Laravel\Horizon\Contracts\MetricsRepository;
use Laravel\Horizon\ProcessPool;
use Laravel\Horizon\ProvisioningPlan;
use Laravel\Horizon\RedisQueue;
use Laravel\Horizon\Supervisor;
use Laravel\Horizon\SupervisorOptions;
use Mockery;
use Tests\TestCase;

/**
 * Cron `calculations.indices.tick` falhando com "Worker interrompido" a cada minuto: o supervisor do Horizon mandava
 * SIGTERM ao worker que rodava o tick. Com `balance` desligado e `minProcesses` = 1, o AutoScaler ainda dimensiona o
 * pool pelo tamanho da fila (`min(max, max(min, prontos))`): crescia na rajada de crons do minuto e, com a fila
 * vazia, voltava a 1 terminando os workers mais antigos, entre eles o que executava o tick. A rotina de índices
 * repassa o SIGTERM como cancelamento (onWorkerStopping do original) e abortava a rodada. O pool agora é fixo.
 */
class HorizonEscalaTest extends TestCase
{
    /** @return array<string, SupervisorOptions> */
    private function supervisors(): array
    {
        $plan = new ProvisioningPlan('rev-master', (array) config('horizon.environments'), (array) config('horizon.defaults'));
        $out = [];
        foreach ($plan->toSupervisorOptions() as $environment => $supervisors) {
            foreach ($supervisors as $name => $options) {
                $out["$environment:$name"] = $options;
            }
        }

        return $out;
    }

    /** Executa o AutoScaler real do Horizon sobre um pool com `$running` workers e a fila com `$ready` jobs prontos. @return list<int> */
    private function scaleCalls(SupervisorOptions $options, int $running, int $ready): array
    {
        $queue = Mockery::mock(RedisQueue::class);
        $queue->shouldReceive('readyNow')->andReturn($ready);
        $factory = Mockery::mock(QueueFactory::class);
        $factory->shouldReceive('connection')->andReturn($queue);
        $metrics = Mockery::mock(MetricsRepository::class);
        $metrics->shouldReceive('runtimeForQueue')->andReturn(0);

        $calls = [];
        $pool = Mockery::mock(ProcessPool::class);
        $pool->shouldReceive('queue')->andReturn($options->queue);
        $pool->shouldReceive('totalProcessCount')->andReturnUsing(static fn () => $running);
        $pool->shouldReceive('pruneTerminatingProcesses');
        $pool->shouldReceive('scale')->andReturnUsing(static function (int $n) use (&$calls) {
            $calls[] = $n;
        });

        $supervisor = new Supervisor($options);
        $supervisor->processPools = collect([$pool]);
        (new AutoScaler($factory, $metrics))->scale($supervisor);

        return $calls;
    }

    public function test_pool_fixo_em_todos_os_ambientes(): void
    {
        $supervisors = $this->supervisors();
        $this->assertNotEmpty($supervisors);
        foreach ($supervisors as $name => $options) {
            $this->assertGreaterThan(0, $options->maxProcesses, $name);
            $this->assertSame((int) $options->maxProcesses, (int) $options->minProcesses, "$name: o AutoScaler terminaria workers em execução");
            $this->assertFalse($options->balancing(), "$name: balanceamento entre filas não é usado");
        }
    }

    public function test_fila_vazia_depois_da_rajada_de_crons_nao_termina_worker(): void
    {
        foreach ($this->supervisors() as $name => $options) {
            $max = (int) $options->maxProcesses;
            // Fila esvaziada: o tick está reservado (não conta como pronto) e os outros crons já terminaram.
            foreach ($this->scaleCalls($options, $max, 0) as $target) {
                $this->assertGreaterThanOrEqual($max, $target, "$name: reduziu o pool para $target com a fila vazia");
            }
            // Rajada de crons: nada a crescer nem a terminar com o pool já cheio.
            $this->assertSame([], $this->scaleCalls($options, $max, 12), $name);
        }
    }
}
