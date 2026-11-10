<?php

namespace App\Modules\Ops;

use App\Core\Services\SseCapacity;
use App\Core\Errors\AppError;
use App\Core\Support\Js;
use Closure;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Psr\Http\Message\StreamInterface;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

/** Repasse do SSE do agente (sse.ts). As vagas ficam no Redis: cada stream ocupa um processo PHP-FPM. */
final class Sse
{
    public const MAX_STREAMS_PER_USER = 5;

    private const MAX_MS = 1800000;

    /** Intervalo da revalidação: revogação, troca de papel ou de área encerram o stream sem esperar os 30 minutos. */
    public const STREAM_AUTH_INTERVAL_MS = 15000;

    /** Comentário SSE: é a escrita que permite ao PHP detectar cliente desconectado quando o agente fica em silêncio. */
    private const KEEPALIVE_MS = 15000;

    private const ACQUIRE = <<<'LUA'
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[4]) then return 0 end
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[5])
return 1
LUA;

    /** Reserva uma vaga de stream para o usuário (máx. 5: 429 TOO_MANY_STREAMS). Reserva de processo morto expira sozinha. */
    public static function acquireStream(string $userId): Closure
    {
        $key = "ops:streams:$userId";
        $id = bin2hex(random_bytes(8));
        $now = Js::now();
        $client = Redis::connection()->client();
        $ok = (int) $client->eval(self::ACQUIRE, [$key, $now, $now + self::MAX_MS + 60000, $id, self::MAX_STREAMS_PER_USER, self::MAX_MS + 120000], 1);
        if ($ok !== 1) {
            throw new AppError(429, 'TOO_MANY_STREAMS', 'Você atingiu o limite de 5 streams de log simultâneos.');
        }
        // Vaga no pool de conexões longas, o mesmo do tempo real (REV-001): com o pool cheio, responde na hora.
        $slot = SseCapacity::acquire();
        if ($slot === null) {
            try {
                $client->zRem($key, $id);
            } catch (Throwable) {
                // a reserva expira sozinha
            }
            throw new AppError(503, 'STREAMS_BUSY', 'Há muitas conexões em tempo real abertas. Tente de novo em instantes.');
        }
        $released = false;

        // `$release(true)` só renova a vaga do pool (chamado na revalidação periódica do stream).
        return static function (bool $refreshOnly = false) use (&$released, $key, $id, $slot): void {
            if ($refreshOnly) {
                if (! $released) {
                    SseCapacity::refresh($slot);
                }

                return;
            }
            if ($released) {
                return;
            }
            $released = true;
            SseCapacity::release($slot);
            try {
                Redis::connection()->client()->zRem($key, $id);
            } catch (Throwable) {
                // a reserva expira sozinha
            }
        };
    }

    private static function releaseDatabase(): void
    {
        foreach (array_keys((array) config('database.connections')) as $name) {
            DB::disconnect($name);
        }
    }

    private static function emit(string $chunk): void
    {
        // Os buffers de saída já foram encerrados em produção; nos testes, o da TestResponse precisa ficar.
        echo $chunk;
        flush();
    }

    /**
     * Copia o corpo do agente para `$emit` até o fim, o limite de tempo, a queda do cliente ou a perda de autorização.
     * Falha ao consultar a autorização também encerra: o stream não continua sem confirmação.
     */
    public static function pump(StreamInterface $body, Closure $emit, Closure $release, Closure $authorized, Closure $aborted, int $authIntervalMs = self::STREAM_AUTH_INTERVAL_MS): void
    {
        $started = Js::now();
        $nextAuth = $started + $authIntervalMs;
        $nextKeepalive = $started + self::KEEPALIVE_MS;
        try {
            while (! $aborted() && Js::now() - $started < self::MAX_MS) {
                if (Js::now() >= $nextAuth) {
                    $nextAuth = Js::now() + $authIntervalMs;
                    try {
                        if (! $authorized()) {
                            break;
                        }
                    } catch (Throwable) {
                        break;
                    }
                }
                $chunk = $body->read(8192);
                if ($chunk !== '') {
                    $emit($chunk);
                    $nextKeepalive = Js::now() + self::KEEPALIVE_MS;
                } elseif ($body->eof()) {
                    break;
                } elseif (Js::now() >= $nextKeepalive) {
                    $emit(": keepalive\n\n");
                    $nextKeepalive = Js::now() + self::KEEPALIVE_MS;
                }
            }
        } catch (Throwable) {
            // upstream encerrado
        } finally {
            $release();
            $body->close();
        }
    }

    /** Repassa o SSE do agente para o navegador (autenticado por cookie na api). */
    public static function pipeSse(Response $upstream, Closure $release, Closure $authorized): StreamedResponse
    {
        if (! $upstream->successful()) {
            $release();
            $err = $upstream->json('error');
            $err = is_array($err) ? $err : [];
            throw new AppError($upstream->status() === 401 ? 502 : $upstream->status(), (string) ($err['code'] ?? 'UPSTREAM_ERROR'), (string) ($err['message'] ?? 'Falha ao abrir o stream no agente.'));
        }
        $body = $upstream->toPsrResponse()->getBody();

        return new StreamedResponse(static function () use ($body, $release, $authorized) {
            ignore_user_abort(true);
            set_time_limit(0);
            if (! app()->runningUnitTests()) {
                while (ob_get_level() > 0) {
                    ob_end_flush();
                }
            }
            self::releaseDatabase();
            $check = static function () use ($authorized, $release): bool {
                $release(true);
                try {
                    return (bool) $authorized();
                } finally {
                    self::releaseDatabase();
                }
            };
            self::pump($body, self::emit(...), $release, $check, static fn () => (bool) connection_aborted());
        }, 200, [
            'Content-Type' => 'text/event-stream; charset=utf-8',
            'Cache-Control' => 'no-cache, no-transform',
            'Connection' => 'keep-alive',
            'X-Accel-Buffering' => 'no',
        ]);
    }
}
