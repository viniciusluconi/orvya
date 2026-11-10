<?php

namespace App\Modules\Efi;

use Illuminate\Support\Facades\Redis;

/** Dados auxiliares por cobrança (Redis): o que a Efí não devolve na listagem (EfiService.meta no original). */
class RedisEfiMetaStore implements EfiMetaStore
{
    /** Os dados auxiliares das cobranças ficam 400 dias (cobranças antigas continuam na listagem do período). */
    public const META_TTL = 400 * 86400;

    public function __construct(private readonly string $key) {}

    public function get(array $ids): array
    {
        $out = [];
        if ($ids === []) {
            return $out;
        }
        $ids = array_map('strval', array_values($ids));
        $values = Redis::connection()->hmget($this->key, $ids);
        foreach ($ids as $i => $id) {
            $value = is_array($values) ? ($values[$i] ?? null) : null;
            if (is_string($value) && $value !== '') {
                $decoded = json_decode($value, true);
                if (is_array($decoded)) {
                    $out[$id] = $decoded;
                }
            }
        }

        return $out;
    }

    public function set(string $id, array $meta): void
    {
        $redis = Redis::connection();
        $redis->hset($this->key, $id, json_encode($meta === [] ? new \stdClass : $meta, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        $redis->expire($this->key, self::META_TTL);
    }
}
