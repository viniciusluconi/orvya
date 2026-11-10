<?php

namespace App\Core\Services;

use App\Core\Support\Js;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Vagas do pool PHP-FPM de conexões longas (`app:9001`, REV-001).
 *
 * Cada stream SSE ocupa um processo durante toda a conexão. Quando todos estão ocupados, uma conexão nova fica
 * na fila do socket sem receber nenhum byte, e o `EventSource` do navegador nem reconecta. Por isso os streams
 * reservam uma vaga, deixando `RESERVED` processos livres: quem chega com o pool cheio recebe resposta imediata
 * (o stream de alertas manda `retry` e fecha, e o navegador tenta de novo; os de log do Ops respondem 503).
 * A reserva tem validade curta e é renovada pelo laço do stream; a de um processo morto expira sozinha.
 */
final class SseCapacity
{
    public const RESERVED = 2;

    private const KEY = 'sse:pool:streams';

    private const TTL_MS = 60000;

    private const ACQUIRE = <<<'LUA'
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[4]) then return 0 end
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[5])
return 1
LUA;

    /** Vagas para streams: processos do pool menos os reservados para responder a quem chega com o pool cheio. */
    public static function limit(): int
    {
        $children = (int) (getenv('PHP_FPM_SSE_MAX_CHILDREN') ?: 16);

        return max(1, $children - self::RESERVED);
    }

    /** Id da vaga, ou null com o pool cheio. Sem Redis, não bloqueia (o stream também não funcionaria). */
    public static function acquire(): ?string
    {
        $id = bin2hex(random_bytes(8));
        $now = Js::now();
        try {
            $ok = (int) Redis::connection()->client()->eval(self::ACQUIRE, [self::KEY, $now, $now + self::TTL_MS, $id, self::limit(), self::TTL_MS * 2], 1);
        } catch (Throwable) {
            return $id;
        }

        return $ok === 1 ? $id : null;
    }

    public static function refresh(string $id): void
    {
        try {
            Redis::connection()->client()->zAdd(self::KEY, Js::now() + self::TTL_MS, $id);
        } catch (Throwable) {
            // a vaga expira sozinha
        }
    }

    public static function release(string $id): void
    {
        try {
            Redis::connection()->client()->zRem(self::KEY, $id);
        } catch (Throwable) {
            // a vaga expira sozinha
        }
    }
}
