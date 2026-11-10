<?php

namespace App\Core\Database\Casts;

use Illuminate\Contracts\Database\Eloquent\CastsAttributes;

/** Colunas bytea: o PDO devolve um stream; a escrita usa o formato hexadecimal do PostgreSQL. */
class Binary implements CastsAttributes
{
    public function get($model, string $key, $value, array $attributes)
    {
        if ($value === null) {
            return null;
        }
        if (is_resource($value)) {
            $value = stream_get_contents($value);
        }

        return str_starts_with((string) $value, '\\x') ? hex2bin(substr((string) $value, 2)) : $value;
    }

    public function set($model, string $key, $value, array $attributes)
    {
        return $value === null ? null : '\\x'.bin2hex((string) $value);
    }
}
