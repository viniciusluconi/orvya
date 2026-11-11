<?php

namespace App\Core\Support;

use App\Core\Validation\JsonList;
use Illuminate\Support\Carbon;

/** Semântica de JavaScript usada pelas regras portadas, onde a do PHP difere. */
final class Js
{
    /** Verdadeiro em JS: em PHP, "0" e [] seriam falsos. */
    public static function truthy(mixed $v): bool
    {
        if (is_array($v) || is_object($v) || $v === '0') {
            return true;
        }
        if (is_float($v) && is_nan($v)) {
            return false;
        }

        return (bool) $v;
    }

    /** Conversão de `Number(x)`. Retorna NAN quando não há valor numérico. */
    public static function number(mixed $v): int|float
    {
        if ($v === null || $v === false) {
            return 0;
        }
        if ($v === true) {
            return 1;
        }
        if (is_int($v) || is_float($v)) {
            return $v;
        }
        if ($v instanceof JsonList) {
            return 0;
        }
        if (is_array($v)) {
            return $v === [] ? 0 : (count($v) === 1 && array_is_list($v) ? self::number($v[0]) : NAN);
        }
        if (! is_string($v)) {
            return NAN;
        }
        $s = self::trim($v);
        if ($s === '') {
            return 0;
        }
        if (preg_match('/^0[xX]([0-9a-fA-F]+)$/', $s, $m)) {
            return hexdec($m[1]);
        }
        if (preg_match('/^0[bB]([01]+)$/', $s, $m)) {
            return bindec($m[1]);
        }
        if (preg_match('/^0[oO]([0-7]+)$/', $s, $m)) {
            return octdec($m[1]);
        }
        if ($s === 'Infinity' || $s === '+Infinity') {
            return INF;
        }
        if ($s === '-Infinity') {
            return -INF;
        }
        if (! preg_match('/^[+-]?(\d+\.?\d*([eE][+-]?\d+)?|\.\d+([eE][+-]?\d+)?)$/', $s)) {
            return NAN;
        }
        $n = (float) $s;

        return floor($n) === $n && abs($n) <= 9007199254740991 ? (int) $n : $n;
    }

    public static function trim(string $s): string
    {
        return preg_replace('/^[\s\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+|[\s\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+$/u', '', $s) ?? trim($s);
    }

    /** Valor para gravar em coluna JSON de objeto: array vazio viraria `[]`, e o contrato espera `{}`. */
    public static function obj(mixed $value): mixed
    {
        return $value === [] || $value === null ? new \stdClass : $value;
    }

    /** `str.length`: unidades UTF-16. Os limites `min`/`max` do zod 4.6.7 contam code points (ver `Schema::checkLength`). */
    public static function length(string $s): int
    {
        if (! preg_match('/[^\x00-\x7F]/', $s)) {
            return strlen($s);
        }

        return (int) (strlen(mb_convert_encoding($s, 'UTF-16LE', 'UTF-8')) / 2);
    }

    /**
     * `x.toFixed(digits)`: arredonda o valor binário exato do número (meio para cima no módulo), como o JS.
     * `number_format` arredonda o decimal já aproximado e divergia em casos como 1.005 ("1.01" × "1.00" no JS).
     * A partir de 1e21 o JS devolve a notação exponencial ("1e+21"), que as validações de dinheiro recusam.
     */
    public static function toFixed(int|float $x, int $digits = 2): string
    {
        if (is_float($x) && is_nan($x)) {
            return 'NaN';
        }
        if (is_infinite((float) $x)) {
            return $x > 0 ? 'Infinity' : '-Infinity';
        }
        if (abs($x) >= 1e21) {
            $s = (string) json_encode((float) $x);

            return preg_match('/^(-?\d+(?:\.\d+)?)e([+-]\d+)$/i', $s, $m) ? preg_replace('/\.0$/', '', $m[1]).'e'.$m[2] : $s;
        }
        $half = $digits > 0 ? '0.'.str_repeat('0', $digits).'5' : '0.5';
        $rounded = bcadd(self::exactDecimal(abs((float) $x)), $half, $digits);

        return ($x < 0 ? '-' : '').$rounded;
    }

    /** Expansão decimal exata de um double (mantissa × 2^expoente), sem perda. */
    private static function exactDecimal(float $f): string
    {
        $bits = unpack('J', pack('E', $f))[1];
        $exponent = ($bits >> 52) & 0x7FF;
        $mantissa = $bits & 0xFFFFFFFFFFFFF;
        if ($exponent === 0) {
            $e = -1074;
        } else {
            $mantissa |= 1 << 52;
            $e = $exponent - 1075;
        }
        if ($e >= 0) {
            return bcmul((string) $mantissa, bcpow('2', (string) $e));
        }

        return bcdiv((string) $mantissa, bcpow('2', (string) -$e), -$e);
    }

    /**
     * `new Date(s)` do V8: devolve null quando o JS daria `Invalid Date`. Aceita o formato ISO (com transbordo de dia,
     * 2026-02-30 → 2 de março, e 24:00) e os formatos do parser legado (`"0"` → 1º/1/2000, `"10/03/2026"` →
     * 3 de outubro, `"Mar 5 2026"`), ver `V8DateParser`. Sem fuso, é UTC, o fuso do servidor do original.
     */
    public static function date(mixed $s): ?Carbon
    {
        $ms = is_string($s) ? V8DateParser::parse($s) : null;
        if ($ms === null) {
            return null;
        }
        // Segundos e milissegundos inteiros: `createFromTimestampMs` passa por ponto flutuante e erra 1 ms perto de ±8,64e15.
        $millis = (($ms % 1000) + 1000) % 1000;

        return Carbon::createFromTimestampUTC(intdiv($ms - $millis, 1000))->setMicrosecond($millis * 1000);
    }

    /** `date.toISOString()` para um timestamp em milissegundos. */
    public static function isoFromMs(int $ms): string
    {
        return gmdate('Y-m-d\TH:i:s', (int) floor($ms / 1000)).sprintf('.%03dZ', $ms % 1000);
    }

    /** Valor de `Date.now()`. */
    public static function now(): int
    {
        return (int) floor(microtime(true) * 1000);
    }
}
