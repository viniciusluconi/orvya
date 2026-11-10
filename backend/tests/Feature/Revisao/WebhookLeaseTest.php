<?php

namespace Tests\Feature\Revisao;

use App\Models\WebhookEvent;
use App\Modules\Asaas\WebhookLease;
use App\Modules\Asaas\WebhooksService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use ReflectionProperty;
use Tests\TestCase;

/**
 * REV-022: o processamento de um webhook renova a lease (`lastAttemptAt`) enquanto o dono vive, como o heartbeat
 * de 30 s do original. Sem a renovação, um handler mais longo que a lease do `sweep` era retomado por outro worker.
 * Prazos encurtados no teste: renovação a cada 1 s e lease de 3 s (em produção, 30 s e 10 min).
 */
class WebhookLeaseTest extends TestCase
{
    private const SCOPE = 'REV_LEASE';

    /** @var array<string, callable> */
    private array $handlersBefore;

    protected function setUp(): void
    {
        parent::setUp();
        if (! function_exists('pcntl_fork')) {
            $this->markTestSkipped('pcntl indisponível');
        }
        WebhookLease::$interval = 1;
        WebhooksService::$leaseSeconds = 3;
        $this->handlersBefore = (new ReflectionProperty(WebhooksService::class, 'handlers'))->getValue(app(WebhooksService::class));
    }

    protected function tearDown(): void
    {
        WebhookLease::$interval = WebhookLease::INTERVAL;
        WebhooksService::$leaseSeconds = WebhooksService::LEASE_SECONDS;
        (new ReflectionProperty(WebhooksService::class, 'handlers'))->setValue(app(WebhooksService::class), $this->handlersBefore);
        parent::tearDown();
    }

    private function event(): WebhookEvent
    {
        $id = 'evt_rev_lease_'.self::uid();

        return WebhookEvent::admin()->create([
            'provider' => 'ASAAS', 'externalId' => $id, 'eventType' => 'PAYMENT_RECEIVED', 'payload' => ['id' => $id, 'event' => 'PAYMENT_RECEIVED'],
            'scope' => self::SCOPE, 'status' => 'RECEIVED',
        ]);
    }

    /** "Worker" num processo de verdade: processa o evento com um handler que dura `$seconds`. */
    private function worker(string $id, int $seconds): int
    {
        DB::disconnect('pgsql');
        DB::disconnect('admin');
        $pid = pcntl_fork();
        if ($pid === 0) {
            DB::purge('pgsql');
            DB::purge('admin');
            Redis::purge();
            $svc = app(WebhooksService::class);
            $svc->registerHandler(self::SCOPE, static function () use ($seconds) {
                sleep($seconds);

                return 'PROCESSED';
            });
            try {
                $svc->process($id);
            } catch (\Throwable) {
            }
            posix_kill(posix_getpid(), SIGKILL);
        }
        DB::purge('pgsql');
        DB::purge('admin');

        return $pid;
    }

    /**
     * Handler deste processo: só roda se o `sweep` retomar um evento. Guarda o id, porque o `sweep` é global e pode
     * pegar eventos de outras execuções.
     */
    private function countTakeovers(): \ArrayObject
    {
        $runs = new \ArrayObject;
        app(WebhooksService::class)->registerHandler(self::SCOPE, static function (WebhookEvent $evt) use ($runs) {
            $runs->append($evt->id);

            return 'PROCESSED';
        });

        return $runs;
    }

    private static function takeoversOf(\ArrayObject $runs, string $id): int
    {
        return count(array_filter($runs->getArrayCopy(), static fn ($run) => $run === $id));
    }

    private static function fresh(string $id): WebhookEvent
    {
        return WebhookEvent::admin()->findOrFail($id);
    }

    public function test_handler_mais_longo_que_a_lease_nao_e_retomado_enquanto_o_dono_vive(): void
    {
        $evt = $this->event();
        $takeovers = $this->countTakeovers();
        $worker = $this->worker($evt->id, 7);

        sleep(2);
        $claimed = self::fresh($evt->id);
        $this->assertSame('PROCESSING', $claimed->status);
        sleep(3); // 5 s de handler: já passou da lease de 3 s
        app(WebhooksService::class)->sweep();
        $during = self::fresh($evt->id);
        $this->assertSame('PROCESSING', $during->status, 'O sweep retomou um evento cujo dono continuava vivo.');
        $this->assertSame(1, $during->attempts);
        $this->assertTrue($during->lastAttemptAt->gt($claimed->lastAttemptAt), 'A lease não foi renovada.');
        $this->assertSame(0, self::takeoversOf($takeovers, $evt->id));

        pcntl_waitpid($worker, $status);
        $done = self::fresh($evt->id);
        $this->assertSame('PROCESSED', $done->status, 'O dono não conseguiu concluir com o token renovado.');
        $this->assertSame(1, $done->attempts);
        $this->assertNull($done->error);
        $this->assertSame(0, self::takeoversOf($takeovers, $evt->id));
    }

    public function test_dono_morto_para_de_renovar_e_o_sweep_retoma(): void
    {
        $evt = $this->event();
        $takeovers = $this->countTakeovers();
        $worker = $this->worker($evt->id, 60);

        sleep(2);
        $this->assertSame('PROCESSING', self::fresh($evt->id)->status);
        posix_kill($worker, SIGKILL); // OOM, deploy, SIGKILL: sem `finally`
        pcntl_waitpid($worker, $status);

        sleep(2); // o filho órfão percebe em até 1 s e para
        $stopped = self::fresh($evt->id)->lastAttemptAt;
        sleep(3);
        $this->assertTrue(self::fresh($evt->id)->lastAttemptAt->eq($stopped), 'O filho órfão continuou renovando a lease.');

        app(WebhooksService::class)->sweep();
        $done = self::fresh($evt->id);
        $this->assertSame(1, self::takeoversOf($takeovers, $evt->id));
        $this->assertSame('PROCESSED', $done->status);
        $this->assertSame(2, $done->attempts);
    }

    public function test_falha_depois_de_renovar_devolve_o_evento_para_nova_tentativa(): void
    {
        $evt = $this->event();
        app(WebhooksService::class)->registerHandler(self::SCOPE, static function () {
            sleep(3); // pelo menos duas renovações

            throw new \RuntimeException('falha do handler');
        });
        try {
            app(WebhooksService::class)->process($evt->id);
            $this->fail('O erro do handler deveria ser repassado à fila.');
        } catch (\RuntimeException $e) {
            $this->assertSame('falha do handler', $e->getMessage());
        }
        $after = self::fresh($evt->id);
        $this->assertSame('RECEIVED', $after->status, 'O CAS da falha precisa usar o token renovado.');
        $this->assertSame('falha do handler', $after->error);
        // Encerra o evento: em RECEIVED, o sweep de outra execução o pegaria depois de 2 min.
        WebhookEvent::admin()->where('id', $evt->id)->update(['status' => 'IGNORED']);
    }

    public function test_sem_fork_disponivel_processa_sem_renovar(): void
    {
        $lease = WebhookLease::start('inexistente', 1, '2026-01-01 00:00:00.000', fork: false);
        $this->assertSame('2026-01-01 00:00:00.000', $lease->stop());
    }
}
