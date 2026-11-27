<?php

namespace App\Core\Jobs;

use Illuminate\Contracts\Queue\Job;
use Illuminate\Queue\Jobs\RedisJob;
use Throwable;

/**
 * Renovação da reserva de um job em execução, como o lock renovado do BullMQ.
 *
 * O Redis queue do Laravel reserva o job até `retry_after` e só o devolve à fila depois desse prazo. Com um prazo
 * longo (o antigo `retry_after = 3600`), um job cujo worker morreu (OOM, SIGKILL, deploy) ficava preso por até 1 h,
 * enquanto no original voltava em ~30 s. Agora o prazo é curto (`LEASE`, igual ao `retry_after` de config/queue.php)
 * e um processo-filho renova a reserva a cada `INTERVAL` enquanto o worker vive. Se o worker morre, o filho fica
 * órfão, para de renovar e o job volta à fila em até `LEASE` segundos.
 *
 * O filho não usa nada herdado do pai (conexões de banco e Redis do worker): abre a própria conexão com o Redis e
 * termina com SIGKILL, sem rodar destrutores que fechariam os sockets compartilhados com o pai.
 */
final class ReservationHeartbeat
{
    public const INTERVAL = 20;

    public const LEASE = 90;

    /** Intervalo de renovação em segundos (os testes encurtam). */
    public static int $interval = self::INTERVAL;

    private function __construct(private ?int $child) {}

    public static function start(?Job $job): self
    {
        if (! $job instanceof RedisJob || ! function_exists('pcntl_fork') || ! function_exists('posix_kill')) {
            return new self(null);
        }
        $key = 'queues:'.$job->getQueue().':reserved';
        $member = (string) $job->getReservedJob();
        $config = (array) config('database.redis.'.((string) config('queue.connections.'.$job->getConnectionName().'.connection', 'default')), []);
        $prefix = (string) config('database.redis.options.prefix', '');
        $parent = getmypid();

        $pid = pcntl_fork();
        if ($pid === 0) {
            self::renew($parent, $key, $member, $config, $prefix);
        }

        return new self($pid > 0 ? $pid : null);
    }

    /** @param array<string, mixed> $config */
    private static function renew(int $parent, string $key, string $member, array $config, string $prefix): never
    {
        foreach ([SIGTERM, SIGINT, SIGQUIT, SIGUSR1, SIGUSR2, SIGALRM, SIGCONT] as $signal) {
            pcntl_signal($signal, SIG_DFL);
        }
        pcntl_alarm(0);
        $redis = null;
        $wait = self::$interval;
        while (true) {
            sleep($wait);
            // Worker morto: o filho foi adotado por outro processo, ou o pai não responde.
            if (posix_getppid() !== $parent || ! posix_kill($parent, 0)) {
                break;
            }
            try {
                $redis ??= self::connect($config, $prefix);
                // XX: só renova enquanto o job continua reservado (concluído ou liberado, não recria a reserva).
                if ($redis->zAdd($key, ['XX'], time() + self::LEASE, $member) === false) {
                    throw new \RuntimeException('Não foi possível renovar a reserva.');
                }
                $wait = self::$interval;
            } catch (Throwable) {
                // Uma interrupção curta não deve abandonar a reserva pelo restante da execução.
                $redis = null;
                $wait = min(2, self::$interval);
            }
        }
        posix_kill((int) getmypid(), SIGKILL);
        exit(1); // inalcançável: o SIGKILL encerra o processo sem destrutores
    }

    /** @param array<string, mixed> $config */
    private static function connect(array $config, string $prefix): \Redis
    {
        $redis = new \Redis;
        $password = (string) ($config['password'] ?? '');
        if (! $redis->connect((string) ($config['host'] ?? 'redis'), (int) ($config['port'] ?? 6379), 2.0, read_timeout: 2.0)
            || ($password !== '' && ! $redis->auth($password))
            || ! $redis->select((int) ($config['database'] ?? 0))) {
            throw new \RuntimeException('Não foi possível conectar ao Redis da fila.');
        }
        $redis->setOption(\Redis::OPT_PREFIX, $prefix);

        return $redis;
    }

    public function stop(): void
    {
        if ($this->child !== null) {
            posix_kill($this->child, SIGKILL);
            pcntl_waitpid($this->child, $status);
            $this->child = null;
        }
    }
}
