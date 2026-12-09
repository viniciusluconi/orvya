<?php

namespace App\Modules\Asaas;

use App\Core\Support\Js;
use Illuminate\Support\Facades\Redis;

/**
 * Cache das consultas da aba Cobranças por conta, extraído de TenantChargesService sem alteração de comportamento.
 * A chave, o TTL de 60 s e a invalidação por incremento de versão ficam exatamente como estavam: toda escrita no
 * provedor incrementa a versão, o que descarta as consultas em cache daquela conta sem apagar chave por chave.
 */
class TenantChargeCache
{
    private const CACHE_TTL = 60;

    /** Versão do cache da aba por conta: incrementar invalida as consultas em cache (escritas e notificações). */
    public static function chargesCacheVersionKey(string $accountId): string
    {
        return "asaas:charges:v:$accountId";
    }

    public function invalidate(string $accountId): void
    {
        Redis::connection()->incr(self::chargesCacheVersionKey($accountId));
    }

    public function cached(string $accountId, string $name, bool $fresh, callable $load): mixed
    {
        $redis = Redis::connection();
        $version = $redis->get(self::chargesCacheVersionKey($accountId));
        $version = $version === false || $version === null ? '0' : (string) $version;
        $key = "asaas:charges:$accountId:$version:$name";
        if (! $fresh) {
            $hit = $redis->get($key);
            if (Js::truthy($hit)) {
                return json_decode((string) $hit, true);
            }
        }
        $value = $load();
        $redis->setex($key, self::CACHE_TTL, (string) json_encode($value, TenantChargeFormat::JSON));

        return $value;
    }
}
