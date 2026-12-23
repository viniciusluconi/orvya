<?php

namespace App\Core\Shared\Calc\Engine;

/** Motor de cálculo de débitos (engine/calculate.ts). */
final class Calculate
{
    public const ENGINE_VERSION = '2.0.0';

    /** Valor exato, sem perda (ex.: "107.503"). */
    private static function s(Dec $x): string
    {
        return $x->toFixed();
    }

    /** Valor que já tem no máximo 2 casas (ex.: "1075.00"). */
    private static function m2(Dec $x): string
    {
        return $x->toFixed(2);
    }

    /** @param list<Dec> $xs */
    private static function sum(array $xs): Dec
    {
        $total = Dec::zero();
        foreach ($xs as $x) {
            $total = $total->add($x);
        }

        return $total;
    }

    /**
     * Séries que o cálculo consulta: índice (se houver) e série da regra de juros. Usado para pré-carregar o provedor.
     *
     * @param  array<string, mixed>  $input
     * @return list<string>
     */
    public static function requiredSeries(array $input): array
    {
        $out = [];
        if ($input['index'] !== 'NONE') {
            $out[] = $input['index'];
        }
        switch ($input['interest']['kind']) {
            case 'LEGAL_RATE_TEMA1368':
            case 'LEGAL_RATE_12_6':
                $out[] = 'TAXA_LEGAL';
                break;
            case 'SAVINGS':
                $out[] = 'SELIC_META';
                break;
            case 'SELIC_DAILY':
                $out[] = 'SELIC_DIARIA';
                break;
            default:
                break;
        }

        return $out;
    }

    /**
     * @param  array<string, mixed>  $input  CalculationInput normalizado por Validate::validateInput
     * @return array<string, mixed> CalculationResult
     */
    public static function calculate(array $input, IndexProvider $p): array
    {
        $zero = Dec::zero();
        $one = Dec::one();
        $upd = $input['updateDate'];
        $df = LocalDate::firstOfMonth($upd); // R-001
        Correction::assertCorrectionCoverage($p, $input['index'], $upd); // R-014
        Interest::assertInterestCoverage($p, $input['interest'], $upd); // R-029
        $correction = Correction::makeCorrection($p, $input['index'], $upd);
        $interest = Interest::makeInterest($p, $input['interest'], $upd);
        $warnings = [];
        $rows = [];
        $rowsA = [];
        $rowsJ = [];
        $rowsM = [];
        $rowsT = [];
        $costs = [];
        $costsA = [];
        $pct = Dec::of($input['penalty']['percent']);
        $anyFuture = false;

        foreach ($input['items'] as $it) {
            // R-062: ordem digitada
            try {
                if ($it['date'] === null || $it['date'] === '') {
                    if ($it['value'] !== null && $it['value'] !== '' && ! Dec::of($it['value'])->isZero()) {
                        $warnings[] = ['code' => 'ROW_WITHOUT_DATE_IGNORED', 'seq' => $it['seq']];
                    }

                    continue;
                }
                $V = Dec::of($it['value'] ?? '0');
                $F = $correction($it['date'], $input['deflate']);
                $A = Dec::roundInternal($V->mul($F)); // R-013
                $hasWindow = $input['index'] !== 'NONE' && LocalDate::comp($it['date']) < LocalDate::comp($df);
                $compFrom = $hasWindow ? LocalDate::compToYm(LocalDate::comp($it['date'])) : null;
                $compTo = $hasWindow ? LocalDate::compToYm(LocalDate::comp($df) - 1) : null;
                if ($it['kind'] === 'COST') {
                    // R-016
                    $costs[] = [
                        'seq' => $it['seq'],
                        'date' => $it['date'],
                        'description' => $it['description'],
                        'value' => self::m2($V),
                        'competenceFrom' => $compFrom,
                        'competenceTo' => $compTo,
                        'correctionFactor' => self::s($F),
                        'updatedValue' => self::m2($A),
                    ];
                    $costsA[] = $A;

                    continue;
                }
                $isFuture = strcmp($it['date'], $upd) > 0; // R-004
                $t0 = $it['interestFrom'] ?? $it['date']; // R-005
                $FJ = $one;
                $J = $zero;
                $hasInterest = false;
                if (! $isFuture && $input['interest']['kind'] !== 'NONE') {
                    // R-021
                    if (strcmp($t0, $upd) < 0) {
                        $x = $interest($t0); // FJ − 1 = num / den
                        $FJ = $one->add($x['num']->div($x['den']));
                        $J = Dec::roundInternal($A->mul($x['num'])->div($x['den'])); // R-020, R-022
                        $hasInterest = true;
                    } elseif ($it['interestFrom'] !== null && $it['interestFrom'] !== '') {
                        // R-006
                        $warnings[] = ['code' => 'INTEREST_FROM_AFTER_UPDATE', 'seq' => $it['seq']];
                    }
                }
                $M = $zero; // R-030, R-031
                if ($pct->gt(0) && $V->gt(0) && (! $isFuture || $input['penalty']['onFutureInstallments'])) {
                    $M = ($input['penalty']['onInterest'] ? $A->add($J) : $A)->mul($pct)->div(100);
                }
                $T = $A->add($J)->add($M);
                $rows[] = [
                    'seq' => $it['seq'],
                    'date' => $it['date'],
                    'description' => $it['description'],
                    'value' => self::m2($V),
                    'isPayment' => $V->lt(0),
                    'isFuture' => $isFuture,
                    'correctionFactor' => self::s($F),
                    'updatedValue' => self::m2($A),
                    'competenceFrom' => $compFrom,
                    'competenceTo' => $compTo,
                    'interestFrom' => $hasInterest ? $t0 : null,
                    'interestTo' => $hasInterest ? $upd : null,
                    'interestDays' => $hasInterest ? LocalDate::daysBetween($t0, $upd) : 0,
                    'interestMonths' => $hasInterest ? LocalDate::comp($upd) - LocalDate::comp($t0) : 0,
                    'interestFactor' => self::s($FJ),
                    'interest' => self::m2($J),
                    'penalty' => self::s($M),
                    'penaltyDisplay' => self::m2(Dec::roundDisplay($M)),
                    'total' => self::s($T),
                    'totalDisplay' => self::m2(Dec::roundDisplay($T)),
                ];
                $rowsA[] = $A;
                $rowsJ[] = $J;
                $rowsM[] = $M;
                $rowsT[] = $T;
                $anyFuture = $anyFuture || $isFuture;
            } catch (CalcError $e) {
                if (! array_key_exists('seq', $e->details)) {
                    $e->details['seq'] = $it['seq']; // erro identifica a parcela
                }
                throw $e;
            }
        }
        if (count($rows) + count($costs) === 0) {
            throw new CalcError('NO_ITEMS');
        }
        if ($anyFuture) {
            $warnings[] = ['code' => 'FUTURE_ITEMS'];
        }
        if ($input['interest']['kind'] === 'SELIC_DAILY' && $input['index'] !== 'NONE') {
            $warnings[] = ['code' => 'SELIC_WITH_CORRECTION'];
        }

        $S1 = self::sum($rowsT); // R-060
        $fee = $input['attorneyFee'];
        $H = $zero; // R-040, R-041
        if ($fee['type'] === 'PERCENT') {
            $pctH = Dec::of($fee['value']);
            if ($pctH->gt(0)) {
                $base = $fee['onPenalty'] ? $S1 : self::sum(array_map(static fn (Dec $a, Dec $j) => $a->add($j), $rowsA, $rowsJ));
                $H = $base->gt(0) ? Dec::roundInternal($base->mul($pctH)->div(100)) : $zero; // nada devido, nada de honorários
            }
        } else {
            $H = Dec::of($fee['value']);
        }
        $S2 = $S1->add($H);
        // R-050; só sobre saldo a receber: pagamento maior que a dívida não gera multa nem honorários contra o credor.
        $on523 = $S2->gt(0) ? Dec::roundInternal($S2->mul('0.10')) : $zero;
        $M523 = $input['article523'] !== 'NONE' ? $on523 : $zero;
        $H523 = $input['article523'] === 'FINE_AND_FEES' ? $on523 : $zero;
        $S3 = $S2->add($M523)->add($H523);
        $C = self::sum($costsA);
        $freeField = $input['freeField'] ?? null;
        $L = $freeField ? Dec::of($freeField['value']) : $zero; // R-061
        $TOTAL = $S3->add($C)->add($L);
        $sumM = self::sum($rowsM);

        $seriesCoverage = [];
        foreach (self::requiredSeries($input) as $code) {
            $seriesCoverage[] = ['code' => $code] + $p->coverage($code);
        }

        return [
            'engineVersion' => self::ENGINE_VERSION,
            'updateDate' => $upd,
            'correctionBaseDate' => $df,
            'index' => $input['index'],
            'interestKind' => $input['interest']['kind'],
            'seriesCoverage' => $seriesCoverage,
            'items' => $rows,
            'costs' => $costs,
            'columnTotals' => [
                // R-072, R-073
                'value' => self::m2(self::sum(array_map(static fn ($r) => Dec::of($r['value']), $rows))),
                'updatedValue' => self::m2(self::sum($rowsA)),
                'interest' => self::m2(self::sum($rowsJ)),
                'penalty' => self::s($sumM),
                'penaltyDisplay' => self::m2(Dec::roundDisplay($sumM)),
                'total' => self::s($S1),
                'totalDisplay' => self::m2(Dec::roundDisplay($S1)),
            ],
            'summary' => [
                'subtotal' => self::s($S1),
                'subtotalDisplay' => self::m2(Dec::roundDisplay($S1)),
                'attorneyFee' => self::m2($H),
                'subtotalAfterFees' => self::s($S2),
                'subtotalAfterFeesDisplay' => self::m2(Dec::roundDisplay($S2)),
                'art523Fine' => self::m2($M523),
                'art523Fees' => self::m2($H523),
                'subtotalAfter523' => self::s($S3),
                'subtotalAfter523Display' => self::m2(Dec::roundDisplay($S3)),
                'costsTotal' => self::m2($C),
                'freeField' => $freeField && ! $L->isZero() ? $freeField : null,
                'grandTotal' => self::s($TOTAL),
                'grandTotalDisplay' => self::m2(Dec::roundDisplay($TOTAL)),
            ],
            'warnings' => $warnings,
        ];
    }
}
