<?php

namespace App\Core\Shared\Calc\Presentation;

use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Shared\Calc\Engine\LocalDate;
use App\Core\Support\Js;
use Illuminate\Support\Carbon;

/** Formatação pt-BR da planilha (presentation/format.ts). Nunca usa ponto flutuante. */
final class Format
{
    private static function group(string $int): string
    {
        return preg_replace('/\B(?=(\d{3})+(?!\d))/', '.', $int);
    }

    /** Valor monetário pt-BR com roundDisplay: "1234567.895" → "1.234.567,90"; "-54" → "-54,00". */
    public static function formatMoney(string $x): string
    {
        $d = Dec::roundDisplay(Dec::of($x));
        [$int, $frac] = explode('.', $d->abs()->toFixed(2));

        return ($d->isNeg() && ! $d->isZero() ? '-' : '').self::group($int).','.$frac;
    }

    public static function formatBRL(string $x, string $symbol = 'R$'): string
    {
        return $symbol.' '.self::formatMoney($x);
    }

    /** Percentual com 2 casas: "10" → "10,00". */
    public static function formatPct(string $x): string
    {
        return self::formatMoney($x);
    }

    /** Fator com até 15 dígitos significativos, sem zeros à direita: "1.075026788990540" → "1,07502678899054". */
    public static function formatFactor(string $x): string
    {
        return preg_replace('/\./', ',', Dec::roundFactorDisplay(Dec::of($x))->toFixed(), 1);
    }

    /** 'YYYY-MM-DD' → 'DD/MM/AAAA'. */
    public static function formatDate(string $d): string
    {
        return substr($d, 8, 2).'/'.substr($d, 5, 2).'/'.substr($d, 0, 4);
    }

    /** 'YYYY-MM' ou 'YYYY-MM-DD' → 'MM/AAAA'. */
    public static function formatMonth(string $ym): string
    {
        return substr($ym, 5, 2).'/'.substr($ym, 0, 4);
    }

    /** Data e hora no fuso de Brasília: ISO 8601 → 'DD/MM/AAAA HH:MM'. */
    public static function formatDateTimeBR(string $iso): string
    {
        return Carbon::parse($iso)->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i');
    }

    /** Máscara de data da interface: 'DD/MM/AAAA' (ou 'AAAA-MM-DD' colado) → LocalDate; null se inválida. */
    public static function parseDateBR(string $s): ?string
    {
        $t = Js::trim($s);
        $iso = preg_match('/^\d{4}-\d{2}-\d{2}$/D', $t)
            ? $t
            : (preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/D', $t) ? substr($t, 6).'-'.substr($t, 3, 2).'-'.substr($t, 0, 2) : '');

        return $iso !== '' && LocalDate::isValidLocalDate($iso) ? $iso : null;
    }

    /** Máscara monetária/percentual: '1.234,56' → '1234.56'; '-0,50' → '-0.50'; null se malformado. */
    public static function parseNumberBR(string $s): ?string
    {
        $t = Js::trim($s);
        if (! preg_match('/^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+(,\d+)?$/D', $t)) {
            return null;
        }

        return preg_replace('/,/', '.', str_replace('.', '', $t), 1);
    }
}
