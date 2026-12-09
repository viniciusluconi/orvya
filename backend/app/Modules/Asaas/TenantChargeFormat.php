<?php

namespace App\Modules\Asaas;

use App\Core\Support\Js;
use Normalizer;

/**
 * Vocabulário, formatação e aritmética das cobranças do escritório, extraídos de TenantChargesService sem alteração
 * de comportamento. É aqui que mora a matemática de dinheiro deste caminho — `cents`, `fix2` e `num` —, movida byte a
 * byte: `cents` arredonda meio para cima em centavos e `num` devolve inteiro quando não há fração, para manter a
 * paridade com o JSON do original. Nenhuma unificação com os padrões equivalentes de Efi/Rgps.
 */
class TenantChargeFormat
{
    public const GROUP_OF = [
        'RECEIVED' => 'RECEIVED', 'RECEIVED_IN_CASH' => 'RECEIVED', 'DUNNING_RECEIVED' => 'RECEIVED',
        'CONFIRMED' => 'CONFIRMED',
        'PENDING' => 'PENDING', 'AWAITING_RISK_ANALYSIS' => 'PENDING',
        'OVERDUE' => 'OVERDUE', 'DUNNING_REQUESTED' => 'OVERDUE',
    ];

    private const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED'];

    private const EDITABLE = ['PENDING', 'OVERDUE'];

    public const JSON = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;

    public static function todaySP(): string
    {
        return substr(Js::isoFromMs(Js::now() - 3 * 3600000), 0, 10);
    }

    public static function norm(string $v): string
    {
        return mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($v, Normalizer::FORM_D)));
    }

    public static function cents(int|float $v): float
    {
        return floor((float) $v * 100 + 0.5) / 100;
    }

    /** `cents(v).toFixed(2)`. */
    public static function fix2(mixed $v): string
    {
        return number_format(self::cents(Js::number($v)), 2, '.', '');
    }

    /** Número como no JSON do original: inteiro quando não há fração. */
    public static function num(mixed $v): int|float
    {
        $n = Js::number($v);

        return is_float($n) && is_finite($n) && floor($n) === $n && abs($n) <= 9007199254740991 ? (int) $n : $n;
    }

    public static function liveInvoice(array $i): bool
    {
        return ! in_array($i['status'] ?? null, ['CANCELED', 'ERROR'], true);
    }

    public static function isPaid(?string $status): bool
    {
        return in_array($status, self::PAID, true);
    }

    public static function isEditable(?string $status): bool
    {
        return in_array($status, self::EDITABLE, true);
    }

    public static function label(object $gw): string
    {
        return Schemas::CHARGE_PROVIDER_LABEL[$gw->provider] ?? $gw->provider;
    }

    /** O que a interface precisa saber do provedor (sem os hosts internos). */
    public static function publicCapabilities(object $gw): array
    {
        return array_diff_key($gw->capabilities, ['slipHosts' => true]);
    }

    /** Origem da cobrança no Orvya: lançamentos/faturas são geridos pelo registro de origem. */
    public static function originOf(array $p): ?array
    {
        $ref = (string) ($p['externalReference'] ?? '');
        if (str_starts_with($ref, 'entry:')) {
            return ['kind' => 'entry', 'id' => substr($ref, 6)];
        }
        if (str_starts_with($ref, 'bill:')) {
            return ['kind' => 'bill', 'id' => substr($ref, 5)];
        }

        return null;
    }

    /** Origem da cobrança: emitida pelo Orvya (tem referência) ou fora dele, no painel/app do provedor. */
    public static function sourceOf(array $p): string
    {
        return Js::truthy($p['externalReference'] ?? null) ? 'ORVYA' : 'PROVIDER';
    }
}
