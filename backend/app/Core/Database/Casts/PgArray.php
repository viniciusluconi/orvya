<?php

namespace App\Core\Database\Casts;

use Illuminate\Contracts\Database\Eloquent\CastsAttributes;

/** Colunas de array do PostgreSQL (text[], enum[], int[]). */
class PgArray implements CastsAttributes
{
    public function __construct(private ?string $type = null) {}

    public function get($model, string $key, $value, array $attributes)
    {
        if ($value === null) {
            return null;
        }
        $items = self::parse((string) $value);

        return $this->type === 'int' ? array_map(static fn ($v) => $v === null ? null : (int) $v, $items) : $items;
    }

    public function set($model, string $key, $value, array $attributes)
    {
        return $value === null ? null : self::literal(array_values((array) $value));
    }

    /** @return list<string|null> */
    public static function parse(string $literal): array
    {
        $body = substr($literal, 1, -1);
        if ($body === '' || $body === false) {
            return [];
        }
        $out = [];
        $length = strlen($body);
        $i = 0;
        while ($i < $length) {
            if ($body[$i] === '"') {
                $i++;
                $value = '';
                while ($i < $length && $body[$i] !== '"') {
                    if ($body[$i] === '\\') {
                        $i++;
                    }
                    $value .= $body[$i++];
                }
                $i++; // aspas finais
                $out[] = $value;
            } else {
                $end = strpos($body, ',', $i);
                $end = $end === false ? $length : $end;
                $value = substr($body, $i, $end - $i);
                $out[] = strtoupper($value) === 'NULL' ? null : $value;
                $i = $end;
            }
            $i++; // vírgula
        }

        return $out;
    }

    /** Literal de array para bind em consultas. @param list<mixed> $values */
    public static function literal(array $values): string
    {
        $items = array_map(static function ($v) {
            if ($v === null) {
                return 'NULL';
            }
            if (is_bool($v)) {
                return $v ? 'true' : 'false';
            }
            if (is_int($v) || is_float($v)) {
                return (string) $v;
            }

            return '"'.str_replace(['\\', '"'], ['\\\\', '\\"'], (string) $v).'"';
        }, $values);

        return '{'.implode(',', $items).'}';
    }
}
