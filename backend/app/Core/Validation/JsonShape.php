<?php

namespace App\Core\Validation;

/** Decodificação de JSON que distingue `{}` de `[]` para a validação (ver `JsonList`). */
final class JsonShape
{
    /** Corpo JSON com objeto vazio como `stdClass` e lista vazia como `JsonList`; o resto em arrays, como antes. */
    public static function decode(string $content): mixed
    {
        return self::wrap(json_decode($content, false, 512, JSON_BIGINT_AS_STRING));
    }

    private static function wrap(mixed $v): mixed
    {
        if ($v instanceof \stdClass) {
            $vars = get_object_vars($v);
            if ($vars === []) {
                return new \stdClass;
            }
            $out = [];
            foreach ($vars as $key => $item) {
                $out[$key] = self::wrap($item);
            }

            return $out;
        }
        if (is_array($v)) {
            return $v === [] ? JsonList::get() : array_map(self::wrap(...), $v);
        }

        return $v;
    }

    /** Volta ao formato de `json_decode(..., true)`: `{}` e `[]` viram array vazio. */
    public static function plain(mixed $v): mixed
    {
        if ($v instanceof JsonList || $v instanceof \stdClass && get_object_vars($v) === []) {
            return [];
        }
        if (is_array($v)) {
            return array_map(self::plain(...), $v);
        }

        return $v;
    }
}
