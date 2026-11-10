<?php

namespace App\Core\Support;

/**
 * Interpretação de query string e formulário no formato do `qs` (Express "extended"):
 * `a=1&a=2` vira lista, `a[b]=1` vira objeto e `a[]=1` vira lista. Nomes com ponto ou espaço não são alterados.
 */
final class Qs
{
    private const MAX_DEPTH = 5;

    private const MAX_PARAMETERS = 1000;

    /** @return array<string, mixed> */
    public static function parse(string $query): array
    {
        $out = [];
        if ($query === '') {
            return $out;
        }
        foreach (array_slice(explode('&', $query), 0, self::MAX_PARAMETERS) as $pair) {
            if ($pair === '') {
                continue;
            }
            $position = strpos($pair, '=');
            $rawKey = $position === false ? $pair : substr($pair, 0, $position);
            $rawValue = $position === false ? '' : substr($pair, $position + 1);
            $key = self::decode($rawKey);
            if ($key === '') {
                continue;
            }
            self::assign($out, self::segments($key), self::decode($rawValue));
        }

        return $out;
    }

    /**
     * Formato do `urlencoded({ extended: false })` do Express (`querystring.parse`): sem colchetes aninhados;
     * a chave fica literal (`payment[id]`) e a repetida vira lista. Usado nos webhooks (REV-021).
     *
     * @return array<string, mixed>
     */
    public static function parsePlain(string $query): array
    {
        $out = [];
        foreach (array_slice(explode('&', $query), 0, self::MAX_PARAMETERS) as $pair) {
            if ($pair === '') {
                continue;
            }
            $position = strpos($pair, '=');
            $key = self::decode($position === false ? $pair : substr($pair, 0, $position));
            $value = self::decode($position === false ? '' : substr($pair, $position + 1));
            if (! array_key_exists($key, $out)) {
                $out[$key] = $value;
            } elseif (is_array($out[$key])) {
                $out[$key][] = $value;
            } else {
                $out[$key] = [$out[$key], $value];
            }
        }

        return $out;
    }

    private static function decode(string $value): string
    {
        return urldecode($value);
    }

    /** @return list<string> */
    private static function segments(string $key): array
    {
        $open = strpos($key, '[');
        if ($open === false || $open === 0) {
            return [$key];
        }
        $segments = [substr($key, 0, $open)];
        if (preg_match_all('/\[([^\[\]]*)\]/', substr($key, $open), $matches)) {
            foreach (array_slice($matches[1], 0, self::MAX_DEPTH) as $part) {
                $segments[] = $part;
            }
        }

        return $segments;
    }

    /** @param array<string, mixed> $target @param list<string> $segments */
    private static function assign(array &$target, array $segments, string $value): void
    {
        $key = array_shift($segments);
        if ($segments === []) {
            if ($key === '') {
                $target[] = $value;
            } elseif (array_key_exists($key, $target)) {
                if (is_array($target[$key]) && array_is_list($target[$key])) {
                    $target[$key][] = $value;
                } else {
                    $target[$key] = [$target[$key], $value];
                }
            } else {
                $target[$key] = $value;
            }

            return;
        }
        if ($key === '') {
            $target[] = [];
            $key = array_key_last($target);
        } elseif (! isset($target[$key]) || ! is_array($target[$key])) {
            $target[$key] = isset($target[$key]) ? [$target[$key]] : [];
        }
        self::assign($target[$key], $segments, $value);
    }
}
