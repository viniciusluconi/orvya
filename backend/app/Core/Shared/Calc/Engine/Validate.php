<?php

namespace App\Core\Shared\Calc\Engine;

use App\Core\Support\Js;
use stdClass;

/**
 * Validação e normalização da entrada do cálculo (engine/validate.ts).
 *
 * O corpo chega como o JSON decodificado: objetos são `stdClass` ou arrays associativos e listas são arrays sequenciais.
 * Um array PHP vazio serve tanto de objeto vazio quanto de lista vazia, porque o JSON decodificado para array não os distingue.
 */
final class Validate
{
    public const MAX_ITEMS = 480;

    private const NUM = '/^-?\d+(\.\d+)?$/D'; // decimal com ponto, sem separador de milhar

    /** Objeto JSON (não lista) como array associativo; null se o valor não for objeto. @return array<string, mixed>|null */
    private static function obj(mixed $v): ?array
    {
        if ($v instanceof stdClass) {
            return get_object_vars($v);
        }

        return is_array($v) && ($v === [] || ! array_is_list($v)) ? $v : null;
    }

    private static function isEmpty(mixed $v): bool
    {
        return $v === null || $v === '';
    }

    /** `String(v)` do JavaScript, para o valor citado no erro de data. */
    private static function str(mixed $v): string
    {
        if (is_string($v)) {
            return $v;
        }
        if (is_bool($v)) {
            return $v ? 'true' : 'false';
        }
        if (is_int($v)) {
            return (string) $v;
        }
        if (is_float($v)) {
            return floor($v) === $v && abs($v) < 1e21 ? sprintf('%.0f', $v) : (string) json_encode($v);
        }
        if (is_array($v) && array_is_list($v)) {
            return implode(',', array_map(static fn ($x) => $x === null ? '' : self::str($x), $v));
        }

        return $v === null ? 'null' : '[object Object]';
    }

    /**
     * Valida o corpo JSON recebido pela API e devolve um CalculationInput normalizado.
     * Lança ValidationFailed com TODOS os erros encontrados. `seq` das parcelas = posição (1..n).
     *
     * @return array<string, mixed>
     */
    public static function validateInput(mixed $raw): array
    {
        /** @var list<CalcError> $errors */
        $errors = [];
        // Chaves com valor null equivalem às `undefined` do original e ficam fora dos detalhes.
        $fail = static function (string $code, array $details = []) use (&$errors): void {
            $errors[] = new CalcError($code, array_filter($details, static fn ($v) => $v !== null));
        };
        $r = self::obj($raw) ?? [];
        $has = static fn (array $o, string $k): bool => array_key_exists($k, $o);

        $text = static function (mixed $v, string $field, int $max, ?int $seq = null) use ($fail): string {
            if (self::isEmpty($v)) {
                return '';
            }
            if (! is_string($v) || Js::length($v) > $max) {
                $fail('INVALID_FIELD', is_string($v) ? ['field' => $field, 'max' => $max, 'seq' => $seq] : ['field' => $field, 'seq' => $seq]);

                return '';
            }

            return $v;
        };
        // `$present` falso = chave ausente (undefined no original).
        $flag = static function (bool $present, mixed $v, string $field, bool $dflt) use ($fail): bool {
            if (! $present) {
                return $dflt;
            }
            if (! is_bool($v)) {
                $fail('INVALID_FIELD', ['field' => $field]);

                return $dflt;
            }

            return $v;
        };
        $choice = static function (bool $present, mixed $v, string $field, array $allowed, ?string $dflt = null, ?int $seq = null) use ($fail): string {
            if (! $present && $dflt !== null) {
                return $dflt;
            }
            if (is_string($v) && in_array($v, $allowed, true)) {
                return $v;
            }
            $fail('INVALID_FIELD', ['field' => $field, 'seq' => $seq]);

            return $allowed[0];
        };
        // Número em texto (número JSON é recusado), até `dp` casas e 15 dígitos inteiros; faixa [min, max] opcional.
        $num = static function (mixed $v, string $field, int $dp, ?string $min = null, ?string $max = null, ?int $seq = null) use ($fail): string {
            if (! is_string($v) || ! preg_match(self::NUM, $v)
                || strlen(explode('.', $v)[1] ?? '') > $dp
                || strlen(explode('.', preg_replace('/-/', '', $v, 1))[0]) > 15) {
                $fail('INVALID_NUMBER', ['field' => $field, 'seq' => $seq]);

                return '0';
            }
            $x = Dec::of($v);
            if (($min !== null && $x->lt($min)) || ($max !== null && $x->gt($max))) {
                $fail('OUT_OF_RANGE', ['field' => $field, 'min' => $min, 'max' => $max, 'seq' => $seq]);

                return '0';
            }

            return $v;
        };
        $date = static function (mixed $v, string $code, ?int $seq = null) use ($fail): ?string {
            if (self::isEmpty($v)) {
                return null;
            }
            if (is_string($v) && LocalDate::isValidLocalDate($v)) {
                return $v;
            }
            $fail($code, ['seq' => $seq, 'value' => self::str($v)]);

            return null;
        };

        $updateDate = $date($r['updateDate'] ?? null, 'INVALID_UPDATE_DATE');
        if ($updateDate === null && self::isEmpty($r['updateDate'] ?? null)) {
            $fail('INVALID_UPDATE_DATE', ['value' => '']);
        }
        $description = $text($r['description'] ?? null, 'description', 400);
        $index = $choice($has($r, 'index'), $r['index'] ?? null, 'index', Types::INDEX_CODES);
        $deflate = $flag($has($r, 'deflate'), $r['deflate'] ?? null, 'deflate', false);

        // Juros
        $ri = self::obj($r['interest'] ?? null) ?? [];
        $kind = $choice($has($ri, 'kind'), $ri['kind'] ?? null, 'interest.kind', Types::INTEREST_KINDS, 'NONE');
        if ($kind === 'COUNTING') {
            $ratePct = $num($ri['ratePct'] ?? null, 'interest.ratePct', 2, '0', '100');
            $period = $choice($has($ri, 'period'), $ri['period'] ?? null, 'interest.period', ['MONTH', 'YEAR', 'DAY'], 'MONTH');
            $compound = $flag($has($ri, 'compound'), $ri['compound'] ?? null, 'interest.compound', false);
            $proRata = $flag($has($ri, 'proRata'), $ri['proRata'] ?? null, 'interest.proRata', false);
            // taxa 0 = sem juros
            $interest = Dec::of($ratePct)->isZero()
                ? ['kind' => 'NONE']
                : ['kind' => $kind, 'ratePct' => $ratePct, 'period' => $period, 'compound' => $compound, 'proRata' => $proRata];
        } elseif ($kind === 'LEGAL_RATE_12_6') {
            $opt = static function (mixed $v, string $field) use ($fail): ?string {
                if (self::isEmpty($v)) {
                    return null;
                }
                if (is_string($v) && LocalDate::isValidLocalDate($v)) {
                    return $v;
                }
                $fail('INVALID_FIELD', ['field' => $field]);

                return null;
            };
            $cutover12Date = $opt($ri['cutover12Date'] ?? null, 'interest.cutover12Date');
            $legalRateStartDate = $opt($ri['legalRateStartDate'] ?? null, 'interest.legalRateStartDate');
            if (strcmp($cutover12Date ?? Interest::DEFAULT_CUTOVER_12, $legalRateStartDate ?? Interest::DEFAULT_LEGAL_RATE_START) >= 0) {
                $fail('INVALID_FIELD', ['field' => 'interest.cutover12Date']); // 12% precisa começar antes da Taxa Legal
            }
            $interest = ['kind' => $kind]
                + ($cutover12Date !== null ? ['cutover12Date' => $cutover12Date] : [])
                + ($legalRateStartDate !== null ? ['legalRateStartDate' => $legalRateStartDate] : []);
        } else {
            $interest = ['kind' => $kind];
        }

        // Multa, honorários, art. 523, campo livre
        $rp = self::obj($r['penalty'] ?? null) ?? [];
        $penalty = [
            'percent' => self::isEmpty($rp['percent'] ?? null) ? '0' : $num($rp['percent'], 'penalty.percent', 2, '0', '100'),
            'onInterest' => $flag($has($rp, 'onInterest'), $rp['onInterest'] ?? null, 'penalty.onInterest', false),
            'onFutureInstallments' => $flag($has($rp, 'onFutureInstallments'), $rp['onFutureInstallments'] ?? null, 'penalty.onFutureInstallments', false),
        ];
        $rf = self::obj($r['attorneyFee'] ?? null) ?? [];
        $feeType = $choice($has($rf, 'type'), $rf['type'] ?? null, 'attorneyFee.type', ['PERCENT', 'FIXED'], 'PERCENT');
        $attorneyFee = [
            'type' => $feeType,
            'value' => self::isEmpty($rf['value'] ?? null) ? '0' : $num($rf['value'], 'attorneyFee.value', 2, '0', $feeType === 'PERCENT' ? '100' : null),
            'onPenalty' => $flag($has($rf, 'onPenalty'), $rf['onPenalty'] ?? null, 'attorneyFee.onPenalty', true),
        ];
        $article523 = $choice($has($r, 'article523'), $r['article523'] ?? null, 'article523', Types::ARTICLE_523_MODES, 'NONE');
        $freeField = null;
        $rawFree = $r['freeField'] ?? null;
        $ff = self::obj($rawFree);
        if ($ff !== null) {
            $ffDescription = $text($ff['description'] ?? null, 'freeField.description', 100);
            $ffValue = self::isEmpty($ff['value'] ?? null) ? '0' : $num($ff['value'], 'freeField.value', 2);
            $freeField = Dec::of($ffValue)->isZero() ? null : ['description' => $ffDescription, 'value' => $ffValue];
        } elseif ($rawFree !== null) {
            $fail('INVALID_FIELD', ['field' => 'freeField']);
        }

        // Parcelas
        $items = [];
        $rawItems = $r['items'] ?? null;
        if (! is_array($rawItems) || ! array_is_list($rawItems)) {
            $fail('INVALID_FIELD', ['field' => 'items']);
        } elseif (count($rawItems) > self::MAX_ITEMS) {
            $fail('TOO_MANY_ITEMS', ['max' => self::MAX_ITEMS]);
        } else {
            foreach ($rawItems as $i => $rawItem) {
                $it = self::obj($rawItem) ?? [];
                $seq = $i + 1;
                $items[] = [
                    'seq' => $seq,
                    'date' => $date($it['date'] ?? null, 'INVALID_ITEM_DATE', $seq),
                    'value' => self::isEmpty($it['value'] ?? null) ? null : $num($it['value'], 'items.value', 2, null, null, $seq),
                    'interestFrom' => $date($it['interestFrom'] ?? null, 'INVALID_INTEREST_FROM', $seq),
                    'description' => $text($it['description'] ?? null, 'items.description', 50, $seq),
                    'kind' => $choice($has($it, 'kind'), $it['kind'] ?? null, 'items.kind', Types::ITEM_KINDS, 'DEBIT', $seq),
                ];
            }
            $anyDate = false;
            foreach ($items as $it) {
                $anyDate = $anyDate || $it['date'] !== null;
            }
            $dateError = false;
            foreach ($errors as $e) {
                $dateError = $dateError || $e->errorCode === 'INVALID_ITEM_DATE';
            }
            if (! $anyDate && ! $dateError) {
                $fail('NO_ITEMS');
            }
        }

        if ($errors !== []) {
            throw new ValidationFailed($errors);
        }

        return [
            'description' => $description,
            'updateDate' => $updateDate,
            'index' => $index,
            'deflate' => $deflate,
            'interest' => $interest,
            'penalty' => $penalty,
            'attorneyFee' => $attorneyFee,
            'article523' => $article523,
            'freeField' => $freeField,
            'items' => $items,
        ];
    }
}
