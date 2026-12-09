<?php

namespace App\Modules\Subscription;

use App\Core\Errors\Errors;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Lock de assinatura por escritório, extraído de SubscriptionService sem alteração de comportamento: `SET NX EX 300`
 * com token próprio e liberação por script Lua que compara o token antes de apagar, para nunca soltar o lock de outro.
 */
class SubscriptionLock
{
    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public function withLock(string $tenantId, callable $fn): mixed
    {
        $key = "lock:subscription:$tenantId";
        $token = bin2hex(random_bytes(24));
        $ok = Redis::connection()->set($key, $token, 'EX', 300, 'NX');
        if (! $ok) {
            throw Errors::conflict('SUBSCRIPTION_BUSY', 'Já existe uma operação de assinatura em andamento. Aguarde alguns segundos.');
        }
        try {
            return $fn();
        } finally {
            // Redis fora: o lock expira no TTL; a falha ao soltar não pode mascarar o resultado.
            try {
                Redis::connection()->eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, $key, $token);
            } catch (Throwable) {
            }
        }
    }
}
