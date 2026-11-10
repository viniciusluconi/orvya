<?php

namespace App\Modules\Efi;

use App\Core\Shared\Money;
use App\Core\Shared\Validators;
use Illuminate\Support\Carbon;
use Throwable;

/** Funções utilitárias da conta Efí pela API Pix (efi-pix.gateway.ts). */
final class EfiPixGateway
{
    /** CPF/CNPJ mascarado como nos comprovantes Pix (`***.456.789-**`, `12.345.678/****-**`). */
    public static function maskDocument(mixed $doc): ?string
    {
        $d = Validators::onlyDigits(is_scalar($doc) ? (string) $doc : '');
        if (strlen($d) === 11) {
            return '***.'.substr($d, 3, 3).'.'.substr($d, 6, 3).'-**';
        }
        if (strlen($d) === 14) {
            return substr($d, 0, 2).'.'.substr($d, 2, 3).'.'.substr($d, 5, 3).'/****-**';
        }
        // A Efí pode devolver o documento já mascarado.
        return $doc !== null && $doc !== '' && $doc !== false && $doc !== 0 && is_scalar($doc) ? mb_substr((string) $doc, 0, 20) : null;
    }

    public static function num(mixed $v): int|float
    {
        $n = \App\Core\Support\Js::number(is_string($v) ? preg_replace('/,/', '.', $v, 1) : $v);

        return is_float($n) && (is_nan($n) || is_infinite($n)) ? 0 : EfiStatus::num(Money::round($n * 100) / 100);
    }

    /** Data do provedor, ou `fallback` se ausente ou inválida. */
    public static function when(mixed $v, Carbon $fallback): Carbon
    {
        if (! \App\Core\Support\Js::truthy($v)) {
            return $fallback;
        }
        try {
            return Carbon::parse((string) $v)->utc();
        } catch (Throwable) {
            return $fallback;
        }
    }

    /** Soma os valores numéricos de um objeto de bloqueios (`{ judicial, med, total }` ou aninhado). */
    public static function blockedOf(mixed $b): int|float|null
    {
        if ($b === null) {
            return null;
        }
        if (is_string($b) || is_int($b) || is_float($b)) {
            return self::num($b);
        }
        if (! is_array($b)) {
            return null;
        }
        if (array_key_exists('total', $b)) {
            return self::blockedOf($b['total']);
        }
        if (array_key_exists('valor', $b)) {
            return self::blockedOf($b['valor']);
        }
        $sum = 0;
        foreach ($b as $v) {
            $sum += self::blockedOf($v) ?? 0;
        }

        return EfiStatus::num(Money::round((float) $sum * 100) / 100);
    }

    /**
     * Pagador/favorecido no formato da Efí (`gnExtras.pagador`, `pagador`, `favorecido.identificacao`).
     *
     * @return array{name: ?string, doc: ?string, bank: mixed}
     */
    public static function party(mixed $p): array
    {
        if (! is_array($p)) {
            return ['name' => null, 'doc' => null, 'bank' => null];
        }
        $id = is_array($p['identificacao'] ?? null) ? $p['identificacao'] : $p;

        return [
            'name' => $id['nome'] ?? $id['name'] ?? null,
            'doc' => self::maskDocument($id['cpf'] ?? $id['cnpj'] ?? null),
            'bank' => $p['nomeBanco'] ?? $p['banco'] ?? $p['contaBanco']['nomeBanco'] ?? $p['codigoBanco'] ?? $p['contaBanco']['codigoBanco'] ?? $p['ispb'] ?? null,
        ];
    }
}
