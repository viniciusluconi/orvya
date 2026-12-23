<?php

namespace Tests\Feature\Revisao;

use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Modules\Matters\MattersService;
use App\Modules\Monitors\MonitorsService;
use App\Modules\SearchApi\SearchApiJobs;
use App\Modules\Superadmin\PlatformConfigService;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Support\Facades\Queue;
use ReflectionClassConstant;
use RuntimeException;
use Tests\TestCase;

/**
 * As rotinas que esperam o engine (até 1.800 s por chamada) e os processamentos em lote rodavam na fila principal, com
 * quatro workers: quatro delas ao mesmo tempo seguravam e-mails, webhooks e os crons de minuto. Agora entram na fila
 * `orvya-long`, com supervisor próprio, e o prazo do job fica acima da espera do engine, para a falha da chamada ser
 * tratada pelo handler (a captura de publicações marca as pesquisas) em vez de o worker cortar o job no mesmo instante.
 */
class FilaLongaTest extends TestCase
{
    public function test_supervisor_proprio_no_horizon(): void
    {
        $this->assertSame([JobsService::LONG_QUEUE], config('horizon.defaults.long.queue'));
        $this->assertContains(JobsService::LONG_QUEUE, JobsService::QUEUES, 'a pausa da manutenção de banco cobre a fila longa');
        $this->assertArrayHasKey('redis:'.JobsService::LONG_QUEUE, config('horizon.waits'));
        foreach (['production', 'local', 'testing'] as $env) {
            $this->assertArrayHasKey('long', config("horizon.environments.$env"), $env);
        }
        $engine = (new ReflectionClassConstant(SearchApiJobs::class, 'TIMEOUT'))->getValue();
        $this->assertGreaterThan($engine, JobsService::LONG['timeout'], 'a espera do engine vence antes do prazo do job');
        $this->assertLessThan(config('horizon.defaults.long.timeout'), JobsService::LONG['timeout']);
    }

    public function test_jobs_longos_registrados_na_fila_longa_e_os_demais_na_principal(): void
    {
        $jobs = app(JobsService::class);
        $long = [
            'searchApi.publications', 'searchApi.quota.reconcile', 'searchApi.dailyList', 'searchApi.probes', 'searchApi.probes.retry', 'searchApi.sessions',
            'tenants.export', PlatformConfigService::STORAGE_COPY_JOB, MonitorsService::IMPORT_JOB, MattersService::BULK_JOB,
            'subscriptions.repriceBatch', 'asaas.reconcile.run',
        ];
        foreach ($long as $name) {
            $this->assertContains($name, $jobs->handlerNames(), $name);
            $this->assertSame(JobsService::LONG_QUEUE, $jobs->queueFor($name), $name);
        }
        foreach (['mail.send', 'mail.sweep', 'asaas.webhook.process', 'calculations.indices.tick', 'monitors.sync'] as $name) {
            $this->assertSame(JobsService::QUEUE, $jobs->queueFor($name), $name);
        }
    }

    public function test_enfileiramento_e_cron_usam_a_fila_do_registro(): void
    {
        Queue::fake();
        $jobs = app(JobsService::class);
        $name = 'rev.longo.'.self::uid();
        $jobs->register($name, static fn () => null, JobsService::LONG);

        $id = 'longo-'.self::uid();
        $jobs->enqueue($name, [], ['jobId' => $id]);
        Queue::assertPushedOn(JobsService::LONG_QUEUE, HandlerJob::class, fn (HandlerJob $job) => $job->jobId === $id && $job->timeout === JobsService::LONG['timeout']);
        $this->assertSame([JobsService::LONG_QUEUE, JobsService::LONG['timeout']], [$jobs->find($id)['opts']['queue'], $jobs->find($id)['opts']['timeout']], 'o reprocessamento de falhas devolve o job à fila longa');

        // A opção do enfileiramento ainda prevalece sobre a do registro.
        $main = 'longo-'.self::uid();
        $jobs->enqueue($name, [], ['jobId' => $main, 'queue' => JobsService::QUEUE]);
        Queue::assertPushedOn(JobsService::QUEUE, HandlerJob::class, fn (HandlerJob $job) => $job->jobId === $main);

        // A ocorrência do cron também entra na fila longa, com o prazo dela e uma tentativa.
        $cron = 'rev.longo.cron.'.self::uid();
        $jobs->cron($cron, '0 3 * * *', static fn () => null, JobsService::LONG);
        $at = new DateTimeImmutable('2026-11-10 03:00:10', new DateTimeZone(JobsService::CRON_TZ));
        $this->assertSame([$cron], $jobs->dispatchDueCrons($at, [['name' => $cron, 'pattern' => '0 3 * * *']]));
        Queue::assertPushedOn(JobsService::LONG_QUEUE, HandlerJob::class, fn (HandlerJob $job) => $job->jobName === $cron && $job->tries === 1 && $job->timeout === JobsService::LONG['timeout']);
    }

    public function test_registro_com_fila_desconhecida_falha(): void
    {
        $this->expectException(RuntimeException::class);
        app(JobsService::class)->register('rev.longo.'.self::uid(), static fn () => null, ['queue' => 'outra']);
    }
}
