<?php

namespace App\Core\Database\Casts;

use Illuminate\Contracts\Database\Eloquent\CastsAttributes;

/** BigInt é serializado como string na API, como no Orvya original. */
class BigIntString implements CastsAttributes
{
    public function get($model, string $key, $value, array $attributes)
    {
        return $value === null ? null : (string) $value;
    }

    public function set($model, string $key, $value, array $attributes)
    {
        return $value === null ? null : (string) $value;
    }
}
