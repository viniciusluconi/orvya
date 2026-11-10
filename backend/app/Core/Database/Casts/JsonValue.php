<?php

namespace App\Core\Database\Casts;

use Illuminate\Contracts\Database\Eloquent\CastsAttributes;
use stdClass;

/**
 * JSON do banco como arrays PHP, mantendo `{}` distinto de `[]`:
 * objetos vazios voltam como stdClass para continuar sendo `{}` na resposta da API.
 */
class JsonValue implements CastsAttributes
{
    public function get($model, string $key, $value, array $attributes)
    {
        return $value === null ? null : self::decode((string) $value);
    }

    public function set($model, string $key, $value, array $attributes)
    {
        return $value === null ? null : self::encode($value);
    }

    public static function decode(string $json): mixed
    {
        return self::normalize(json_decode($json, false, 512, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING));
    }

    public static function encode(mixed $value): string
    {
        return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
    }

    private static function normalize(mixed $value): mixed
    {
        if ($value instanceof stdClass) {
            $vars = get_object_vars($value);
            if ($vars === []) {
                return $value;
            }

            return array_map(self::normalize(...), $vars);
        }

        return is_array($value) ? array_map(self::normalize(...), $value) : $value;
    }
}
