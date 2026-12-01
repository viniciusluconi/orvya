<?php

namespace Tests\Feature\Revisao;

use App\Core\Database\DatabaseControl;
use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Contracts\Bus\Dispatcher;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Cron vencido enquanto o scheduler estava parado não era executado (o `schedule:work` só olha o minuto corrente). */
class CronRecuperacaoTest extends TestCase
{
    private static function at(string $local): DateTimeImmutable
    {
        return new DateTimeImmutable($local, new DateTimeZone(JobsService::CRON_TZ));
    }

    /** @return list<string> */
    private function enqueued(): array
    {
        $names = [];
        Queue::assertPushed(HandlerJob::class, function (HandlerJob $job) use (&$names) {
            $names[] = $job->jobName;

            return true;
        });

        return $names;
    }

    public function test_executa_no_minuto_devido_uma_vez_e_recupera_a_ocorrencia_perdida(): void
    {
        Queue::fake();
        $jobs = app(JobsService::class);
        $cron = [['name' => 'rev.cron.'.self::uid(), 'pattern' => '0 3 * * *']];

        // Minuto devido: enfileira uma vez, mesmo com dois schedulers (ou duas chamadas no mesmo minuto).
        $this->assertSame([$cron[0]['name']], $jobs->dispatchDueCrons(self::at('2026-11-10 03:00:20'), $cron));
        $this->assertSame([], $jobs->dispatchDueCrons(self::at('2026-11-10 03:00:40'), $cron));
        $this->assertSame([], $jobs->dispatchDueCrons(self::at('2026-11-10 14:00:00'), $cron));

        // Scheduler parado das 02:50 às 05:00 do dia seguinte: a ocorrência das 03:00 roda uma vez ao voltar.
        $this->assertSame([$cron[0]['name']], $jobs->dispatchDueCrons(self::at('2026-11-11 05:00:05'), $cron));
        $this->assertSame([], $jobs->dispatchDueCrons(self::at('2026-11-11 05:01:00'), $cron));
        $this->assertCount(2, $this->enqueued());
    }

    public function test_falha_no_push_nao_consume_a_ocorrencia_e_o_redis_recebe_uma_unica_tarefa(): void
    {
        $jobs = app(JobsService::class);
        $name = 'rev.cron.'.self::uid();
        $cron = [['name' => $name, 'pattern' => '0 3 * * *']];
        $at = self::at('2026-11-10 04:00:00');
        $dispatcher = app(Dispatcher::class);
        $redis = Redis::connection();
        $queue = 'queues:'.JobsService::QUEUE;
        $before = $redis->llen($queue);
        $this->mock(Dispatcher::class)->shouldReceive('dispatch')->once()->andReturnUsing(static function ($job) use ($dispatcher) {
            $dispatcher->dispatch($job);
            throw new \RuntimeException('Falha antes de confirmar o despacho.');
        });
        try {
            $this->assertSame([], $jobs->dispatchDueCrons(self::at('2026-11-10 03:00:00'), $cron));
        } finally {
            $this->app->instance(Dispatcher::class, $dispatcher);
        }
        $this->assertSame($before, $redis->llen($queue));
        $this->assertSame([$name], $jobs->dispatchDueCrons($at, $cron));
        $this->assertSame([], $jobs->dispatchDueCrons($at, $cron));
        $this->assertSame($before + 1, $redis->llen($queue));
        $this->assertStringContainsString($name, $redis->lindex($queue, -1));
    }

    public function test_manutencao_do_banco_nao_consume_ocorrencia(): void
    {
        Queue::fake();
        $jobs = app(JobsService::class);
        $name = 'rev.cron.'.self::uid();
        $cron = [['name' => $name, 'pattern' => '0 3 * * *']];
        $jobs->dispatchDueCrons(self::at('2026-11-09 12:00:00'), $cron);
        $dir = sys_get_temp_dir().'/cron-control-'.self::uid();
        $previous = config('orvya.database_control_dir');
        config(['orvya.database_control_dir' => $dir]);
        try {
            DatabaseControl::update(static function (array &$state) {
                $state['operation'] = ['maintenance' => true];
            });
            $this->assertSame([], $jobs->dispatchDueCrons(self::at('2026-11-10 03:00:00'), $cron));
            Queue::assertNothingPushed();
        } finally {
            config(['orvya.database_control_dir' => $previous]);
            File::deleteDirectory($dir);
        }
        $this->assertSame([$name], $jobs->dispatchDueCrons(self::at('2026-11-10 03:01:00'), $cron));
    }

    public function test_erro_no_redis_da_fila_nao_consume_a_ocorrencia(): void
    {
        $jobs = app(JobsService::class);
        $name = 'rev.cron.'.self::uid();
        $cron = [['name' => $name, 'pattern' => '0 3 * * *']];
        $jobs->register($name, static fn () => null, ['queue' => JobsService::LONG_QUEUE]);
        $redis = Redis::connection();
        $queue = 'queues:'.JobsService::LONG_QUEUE;
        $redis->set($queue.':notify', 'tipo inesperado');
        try {
            $before = $redis->llen($queue);
            $this->assertSame([], $jobs->dispatchDueCrons(self::at('2026-11-10 03:00:00'), $cron));
            $this->assertSame($before, $redis->llen($queue));
        } finally {
            $redis->del($queue.':notify');
        }
        $at = self::at('2026-11-10 03:01:00');
        $this->assertSame([$name], $jobs->dispatchDueCrons($at, $cron));
        $this->assertSame([], $jobs->dispatchDueCrons($at, $cron));
        $this->assertSame($before + 1, $redis->llen($queue));
    }

    public function test_cron_novo_nao_recupera_o_passado_e_segundos_ficam_de_fora(): void
    {
        Queue::fake();
        $jobs = app(JobsService::class);
        $daily = ['name' => 'rev.cron.'.self::uid(), 'pattern' => '55 23 * * *'];
        $seconds = ['name' => 'rev.cron.'.self::uid(), 'pattern' => '*/30 * * * * *'];

        // Primeira implantação às 10:00: não dispara o snapshot das 23:55 de ontem.
        $this->assertSame([], $jobs->dispatchDueCrons(self::at('2026-11-10 10:00:00'), [$daily, $seconds]));
        // A partir daí, a ocorrência perdida é recuperada normalmente.
        $this->assertSame([$daily['name']], $jobs->dispatchDueCrons(self::at('2026-11-11 08:00:00'), [$daily, $seconds]));
        Queue::assertPushed(HandlerJob::class, 1);
    }

    public function test_agenda_um_despachante_por_minuto_e_os_crons_de_segundos_registrados(): void
    {
        $events = collect(app(Schedule::class)->events());
        $dispatcher = $events->first(fn ($e) => $e->description === 'orvya:crons');
        $this->assertNotNull($dispatcher);
        $this->assertSame('* * * * *', $dispatcher->expression);
        // Cada cron com segundos registrado ganha o próprio agendamento; o das checagens HTTP saiu com o módulo Ops.
        $seconds = collect(app(JobsService::class)->listCrons())->filter(fn ($c) => preg_match('/^\*\/30 \* \* \* \* \*$/', $c['pattern']))->pluck('name');
        foreach ($seconds as $name) {
            $this->assertNotNull($events->first(fn ($e) => $e->description === "orvya:$name"), $name);
        }
        $this->assertNull($events->first(fn ($e) => $e->description === 'orvya:ops.httpchecks.run'));
    }
}
