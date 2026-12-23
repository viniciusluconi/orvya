<?php

namespace App\Core\Services;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Throwable;

class RateLimitService
{
    private const SCRIPT = <<<'LUA'
local n = redis.call('INCR', KEYS[1])
if n == 1 or redis.call('TTL', KEYS[1]) < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return n
LUA;

    /**
     * Janela fixa: lança 429 ao exceder `max` em `windowSec`.
     * Sem Redis não há contagem: responde 503 em vez de liberar a rota (nunca falha aberto).
     */
    public function hit(string $key, int $max, int $windowSec): int
    {
        if (str_contains($key, ':ip:')) {
            if (config('orvya.node_env') === 'test') {
                return 0;
            }
            $ip = preg_replace('/^::ffff:/', '', substr($key, strpos($key, ':ip:') + 4));
            if (in_array($ip, (array) config('orvya.rate_limit_exempt_ips'), true)) {
                return 0;
            }
        }
        try {
            $client = Redis::connection()->client();
            // O phpredis aplica OPT_PREFIX às chaves do EVAL: `reset` e `resetPrefix` precisam achar a mesma chave.
            $n = (int) $client->eval(self::SCRIPT, ["rl:$key", $windowSec], 1);
        } catch (Throwable $e) {
            Log::warning('Limite indisponível: '.$e->getMessage());
            throw new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Serviço temporariamente indisponível. Tente novamente em instantes.');
        }
        if ($n > $max) {
            throw Errors::rateLimited();
        }

        return $n;
    }

    /**
     * Devolve uma contagem de `hit` quando a operação deu certo e o limite é só de tentativas erradas. Diferente de `reset`,
     * mantém o que as outras tentativas da janela somaram. Sem Redis, nada muda: a janela expira sozinha.
     */
    public function refund(string $key): void
    {
        try {
            Redis::connection()->client()->eval("if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then return redis.call('DECR', KEYS[1]) end return 0", ["rl:$key"], 1);
        } catch (Throwable $e) {
            Log::warning('Limite não devolvido: '.$e->getMessage());
        }
    }

    public function reset(string $key): void
    {
        Redis::connection()->del("rl:$key");
    }

    /** Remove todas as janelas cujo nome começa com `prefix`. Devolve quantas apagou. */
    public function resetPrefix(string $prefix): int
    {
        if (preg_match('/[*?\[\]\\\\]/', $prefix)) {
            throw new \InvalidArgumentException('Prefixo de limite inválido');
        }
        $client = Redis::connection()->client();
        $base = (string) $client->getOption(\Redis::OPT_PREFIX);
        $cursor = null;
        $removed = 0;
        do {
            $keys = $client->scan($cursor, $base."rl:$prefix*", 200);
            if (is_array($keys) && $keys !== []) {
                $removed += (int) $client->del(array_map(static fn ($k) => substr($k, strlen($base)), $keys));
            }
        } while ($cursor !== 0 && $cursor !== null);

        return $removed;
    }
}
