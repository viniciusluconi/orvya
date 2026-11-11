<?php

namespace App\Modules\Asaas;

use Illuminate\Support\Carbon;
use Throwable;

/**
 * Renovação da lease de um `WebhookEvent` em processamento (REV-022), como o heartbeat de 30 s do original.
 *
 * O `sweep` retoma eventos `PROCESSING` com `lastAttemptAt` mais antigo que a lease (10 min). Sem renovação, um
 * handler mais longo seria retomado por outro worker enquanto o primeiro ainda rodava. Igual ao
 * `Core/Jobs/ReservationHeartbeat`, um processo-filho leve renova a cada `INTERVAL` enquanto o pai vive:
 *
 * - a renovação é um CAS pelo dono atual (`status` PROCESSING, `attempts` e o `lastAttemptAt` vigente); se outro
 *   worker assumiu (o `attempts` muda a cada reivindicação), nada é gravado e o filho para;
 * - cada token gravado é enviado ao pai por um socket, para o CAS final do pai usar o `lastAttemptAt` vigente;
 * - o pai para o filho com SIGTERM e espera: o filho termina a renovação em curso (gravação e aviso) antes de sair,
 *   então o último token lido é o que está no banco;
 * - se o pai morre (OOM, SIGKILL, deploy), o filho é adotado por outro processo, para de renovar e a lease vence.
 *
 * O filho não usa nada herdado do pai (conexões de banco e Redis do worker): abre a própria conexão com o banco
 * e termina com SIGKILL, sem rodar destrutores que fechariam os sockets compartilhados com o pai.
 * Sem `pcntl` (PHP-FPM, processamento logo depois da resposta), não há renovação; esses handlers levam milissegundos.
 */
final class WebhookLease
{
    public const INTERVAL = 30;

    /** Espera máxima pelo fim da renovação em curso, ao parar. */
    private const STOP_TIMEOUT = 10.0;

    private const STAMP = 'Y-m-d H:i:s.v';

    /** Intervalo de renovação em segundos (os testes encurtam). */
    public static int $interval = self::INTERVAL;

    /** @param resource|null $channel */
    private function __construct(private ?int $child, private $channel, private string $token) {}

    public static function start(string $id, int $attempts, string $token, ?bool $fork = null): self
    {
        $fork ??= PHP_SAPI === 'cli' && function_exists('pcntl_fork') && function_exists('posix_kill');
        $pair = $fork ? stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, STREAM_IPPROTO_IP) : false;
        if ($pair === false) {
            return new self(null, null, $token);
        }
        $config = (array) app('db')->connection('admin')->getConfig();
        $parent = (int) getmypid();

        $pid = pcntl_fork();
        if ($pid === 0) {
            fclose($pair[0]);
            self::renew($parent, $pair[1], $config, $id, $attempts, $token);
        }
        fclose($pair[1]);
        if ($pid < 0) {
            fclose($pair[0]);

            return new self(null, null, $token);
        }
        stream_set_blocking($pair[0], false);

        return new self($pid, $pair[0], $token);
    }

    /**
     * @param  resource  $channel
     * @param  array<string, mixed>  $config
     */
    private static function renew(int $parent, $channel, array $config, string $id, int $attempts, string $token): never
    {
        foreach ([SIGINT, SIGQUIT, SIGUSR1, SIGUSR2, SIGALRM, SIGCONT] as $signal) {
            pcntl_signal($signal, SIG_DFL);
        }
        pcntl_alarm(0);
        $stop = false;
        pcntl_async_signals(true);
        pcntl_signal(SIGTERM, static function () use (&$stop): void {
            $stop = true; // termina a renovação em curso e sai
        });
        try {
            $db = null;
            while (! $stop) {
                sleep(self::$interval); // um sinal interrompe a espera
                if ($stop || posix_getppid() !== $parent || ! posix_kill($parent, 0)) {
                    break; // parado pelo pai, ou o pai morreu (o filho foi adotado)
                }
                $db ??= app('db.factory')->make($config, 'webhook-lease');
                $next = Carbon::now('UTC')->format(self::STAMP);
                $renewed = $db->update(
                    'UPDATE "WebhookEvent" SET "lastAttemptAt" = ? WHERE "id" = ? AND "status" = ? AND "attempts" = ? AND "lastAttemptAt" = ?',
                    [$next, $id, 'PROCESSING', $attempts, $token],
                );
                if ($renewed !== 1) {
                    break; // outro worker assumiu, ou o evento terminou
                }
                $token = $next;
                fwrite($channel, $token."\n");
            }
        } catch (Throwable) {
            // sem renovação: a lease vence e o sweep retoma
        }
        posix_kill((int) getmypid(), SIGKILL);
        exit(1); // inalcançável: o SIGKILL encerra o processo sem destrutores
    }

    /** Para a renovação e devolve o `lastAttemptAt` vigente, para o CAS final. */
    public function stop(): string
    {
        if ($this->child === null) {
            return $this->token;
        }
        posix_kill($this->child, SIGTERM);
        $deadline = microtime(true) + self::STOP_TIMEOUT;
        while (pcntl_waitpid($this->child, $status, WNOHANG) === 0) {
            if (microtime(true) >= $deadline) {
                // Renovação presa (banco indisponível): o token lido pode estar defasado; o CAS final falha e o
                // sweep retoma o evento depois da lease, como antes da renovação.
                posix_kill($this->child, SIGKILL);
                pcntl_waitpid($this->child, $status);
                break;
            }
            usleep(1000);
        }
        $this->child = null;
        $lines = preg_split('/\n/', (string) stream_get_contents($this->channel), -1, PREG_SPLIT_NO_EMPTY) ?: [];
        fclose($this->channel);
        $this->channel = null;
        if ($lines !== []) {
            $this->token = end($lines);
        }

        return $this->token;
    }
}
