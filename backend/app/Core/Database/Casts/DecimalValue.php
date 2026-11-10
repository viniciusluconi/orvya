<?php

namespace App\Core\Database\Casts;

use Illuminate\Contracts\Database\Eloquent\CastsAttributes;

/** Decimal do banco como string, sem zeros à direita, igual ao JSON do Decimal do Prisma ("123.5", "100"). */
class DecimalValue implements CastsAttributes
{
    public function get($model, string $key, $value, array $attributes)
    {
        return $value === null ? null : self::normalize((string) $value);
    }

    public function set($model, string $key, $value, array $attributes)
    {
        return $value === null ? null : (string) $value;
    }

    public static function normalize(string $value): string
    {
        if (str_contains($value, '.')) {
            $value = rtrim(rtrim($value, '0'), '.');
        }

        return in_array($value, ['', '-', '-0'], true) ? '0' : $value;
    }
}
