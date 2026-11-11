<?php

namespace App\Core\Shared;

use App\Core\Support\Js;
use NumberFormatter;

/** Dinheiro (string decimal na API) e retenções de faturamento (packages/shared/src/money.ts). */
final class Money
{
    public const DEFAULT_TAX_RULES = [['name' => 'PCC', 'pct' => 4.65, 'minRetention' => 10], ['name' => 'IRRF', 'pct' => 1.5, 'minRetention' => 10]];

    public static function toCents(mixed $value): int
    {
        if ($value === null || $value === '') {
            return 0;
        }

        return (int) self::round(((float) Js::number($value)) * 100);
    }

    /** `Math.round`: metade arredonda para cima, inclusive em negativos. */
    public static function round(float $value): float
    {
        return floor($value + 0.5);
    }

    public static function fromCents(int $cents): string
    {
        return number_format($cents / 100, 2, '.', '');
    }

    public static function formatBRL(mixed $value): string
    {
        $n = is_string($value) ? Js::number($value) : ($value ?? 0);
        $n = is_float($n) && (is_nan($n) || is_infinite($n)) ? 0 : $n;

        return (string) (new NumberFormatter('pt_BR', NumberFormatter::CURRENCY))->formatCurrency((float) $n, 'BRL');
    }

    /** Converte "1.234,56" ou "1234.56" em "1234.56". */
    public static function parseBRL(?string $input): string
    {
        $s = preg_replace('/[R$\s]/', '', trim($input ?? '')) ?? '';
        if ($s === '') {
            return '0.00';
        }
        $normalized = str_contains($s, ',') ? str_replace(',', '.', str_replace('.', '', $s)) : $s;
        $n = Js::number($normalized);

        return is_float($n) && (is_nan($n) || is_infinite($n)) ? '0.00' : Js::toFixed($n, 2);
    }

    /**
     * Retenções sobre a base tributável. A retenção só é aplicada quando o valor atinge o mínimo; Simples Nacional isenta.
     *
     * @param  list<array{name: string, pct: float|int, minRetention: float|int}>  $rules
     * @return array{taxes: list<array<string, mixed>>, totalRetainedCents: int}
     */
    public static function computeRetentions(int $taxableCents, array $rules, bool $simplesNacional): array
    {
        $total = 0;
        $taxes = [];
        foreach ($rules as $rule) {
            $value = (int) self::round(($taxableCents * $rule['pct']) / 100);
            $applied = ! $simplesNacional && $value >= (int) self::round($rule['minRetention'] * 100);
            if ($applied) {
                $total += $value;
            }
            $taxes[] = ['name' => $rule['name'], 'pct' => $rule['pct'], 'base' => self::fromCents($taxableCents), 'value' => self::fromCents($applied ? $value : 0), 'applied' => $applied];
        }

        return ['taxes' => $taxes, 'totalRetainedCents' => $total];
    }
}
