<?php

namespace App\Core\Shared\Calc\Presentation;

use App\Core\Shared\Calc\Engine\Currency;
use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Shared\Calc\Engine\LocalDate;

/**
 * Modelo de exibição da planilha (presentation/sheet.ts): usado pela tela (tabela e vertical), pela impressão e pelo PDF.
 * Chaves de coluna: seq, description, date, value, updatedValue, interest, interestPeriod, penalty, total.
 */
final class Sheet
{
    /** Acréscimo no resumo: "(+)" com o valor; negativo: "(−)" com o valor absoluto. @return array{sign: string, value: string} */
    private static function signed(string $x, string $symbol): array
    {
        $d = Dec::of($x);

        return $d->isNeg() && ! $d->isZero()
            ? ['sign' => '(−)', 'value' => Format::formatBRL($d->abs()->toFixed(), $symbol)]
            : ['sign' => '(+)', 'value' => Format::formatBRL($x, $symbol)];
    }

    private static function period(?string $from, ?string $to): ?string
    {
        return $from !== null && $from !== '' && $to !== null && $to !== '' ? Format::formatDate($from).' a '.Format::formatDate($to) : null;
    }

    /**
     * @param  array<string, mixed>  $input  CalculationInput
     * @param  array<string, mixed>  $res  CalculationResult
     * @return array<string, mixed>
     */
    public static function buildSheet(array $input, array $res, string $computedAt): array
    {
        $df = $res['correctionBaseDate'];
        $index = $input['index'];
        $indexLabel = Messages::INDEX_LABELS[$index];
        $pen = $input['penalty'];
        $hasPenalty = Dec::of($pen['percent'])->gt(0);
        $penaltyPct = Format::formatPct($pen['percent']);
        $interestCol = Messages::interestColumn($input['interest']);
        $fee = $input['attorneyFee'];
        // Antes de 01/07/1994 o valor digitado está na moeda da época: sai com o símbolo dela e não entra na soma em reais.
        $isOld = static fn (array $it): bool => Currency::currencySymbol($it['date']) !== 'R$';
        $hasOld = array_filter([...$res['items'], ...$res['costs']], $isOld) !== [];
        // O motor só converte até a moeda da data de atualização (R-007), que também pode ser anterior ao Real.
        $symbol = $hasOld ? Currency::currencySymbol($df) : 'R$';
        $money = static fn (string $x): string => Format::formatBRL($x, $symbol);

        // Cabeçalho
        $until = $index === 'NONE'
            ? ''
            : ($index === 'CDI_DIARIO'
                ? ' (correção monetária até '.Format::formatDate(LocalDate::plusDays($df, -1)).')'
                : ' (correção monetária até '.Format::formatMonth(LocalDate::compToYm(LocalDate::comp($df) - 1)).')');
        $deflated = $input['deflate'] && $index !== 'NONE' ? ' (com deflação)' : '';
        $headerLines = [
            'Data de atualização: '.Format::formatDate($res['updateDate']).$until,
            'Índice de correção: '.$indexLabel.$deflated,
            Messages::interestHeader($input['interest']),
        ];
        if ($hasPenalty) {
            $onInterest = $pen['onInterest'] ? ' e os juros' : '';
            $onFuture = $pen['onFutureInstallments'] ? '; inclui parcelas a vencer' : '';
            $headerLines[] = "Multa: $penaltyPct% sobre o valor corrigido$onInterest$onFuture";
        }
        if (Dec::of($fee['value'])->gt(0)) {
            $base = ! $hasPenalty ? '' : ($fee['onPenalty'] ? ', incluindo a multa' : ', sem incidência sobre a multa');
            $headerLines[] = $fee['type'] === 'FIXED'
                ? 'Honorários: valor fixo de '.$money($fee['value'])
                : 'Honorários: '.Format::formatPct($fee['value']).'% sobre o subtotal'.$base;
        }
        if ($input['article523'] !== 'NONE') {
            $headerLines[] = $input['article523'] === 'FINE_AND_FEES'
                ? 'Art. 523, §1º, do CPC: multa de 10% e honorários de 10%'
                : 'Art. 523, §1º, do CPC: multa de 10%';
        }

        // Tabela
        $columns = [
            ['key' => 'seq', 'label' => 'Nº', 'numeric' => false],
            ['key' => 'description', 'label' => 'Descrição', 'numeric' => false],
            ['key' => 'date', 'label' => 'Data', 'numeric' => false],
            ['key' => 'value', 'label' => 'Valor original', 'numeric' => true],
            ['key' => 'updatedValue', 'label' => 'Valor corrigido', 'numeric' => true],
        ];
        if ($interestCol !== null) {
            $columns[] = ['key' => 'interest', 'label' => $interestCol, 'numeric' => true];
            $columns[] = ['key' => 'interestPeriod', 'label' => 'Período dos juros', 'numeric' => false];
        }
        if ($hasPenalty) {
            $columns[] = ['key' => 'penalty', 'label' => "Multa ($penaltyPct%)", 'numeric' => true];
        }
        $columns[] = ['key' => 'total', 'label' => 'Total', 'numeric' => true];

        $correctionMemo = static function (array $it) use ($index, $indexLabel, $df): string {
            if ($index === 'NONE') {
                return 'Correção: sem correção monetária';
            }
            if (empty($it['competenceFrom']) || empty($it['competenceTo'])) {
                return 'Correção: sem variação até a data de atualização · fator 1';
            }
            $factor = 'fator '.Format::formatFactor($it['correctionFactor']);
            if ($index === 'CDI_DIARIO') {
                return "Correção: $indexLabel de ".Format::formatDate($it['date']).' a '.Format::formatDate(LocalDate::plusDays($df, -1))." · $factor";
            }
            $n = LocalDate::comp($it['competenceTo'].'-01') - LocalDate::comp($it['competenceFrom'].'-01') + 1;
            $window = 'de '.Format::formatMonth($it['competenceFrom']).' a '.Format::formatMonth($it['competenceTo']);

            return "Correção: $indexLabel $window ($n competência".($n > 1 ? 's' : '').") · $factor";
        };
        $interestMemo = static fn (array $it): string => ! empty($it['interestFrom'])
            ? "Juros: {$it['interestDays']} dias / {$it['interestMonths']} meses · fator ".Format::formatFactor($it['interestFactor'])
            : 'Juros: não incidem';

        $rows = [];
        $vertical = [];
        $original = static fn (array $it): string => Currency::currencySymbol($it['date']).' '.Format::formatMoney($it['value']);
        $anyFuture = false;
        $anyOld = false;
        foreach ($res['items'] as $it) {
            $anyFuture = $anyFuture || $it['isFuture'];
            $anyOld = $anyOld || $isOld($it);
            $star = $it['isFuture'] ? '*' : '';
            $rows[] = [
                'seq' => $it['seq'],
                'isFuture' => $it['isFuture'],
                'isPayment' => $it['isPayment'],
                'cells' => [
                    'seq' => $star.$it['seq'],
                    'description' => $it['description'],
                    'date' => Format::formatDate($it['date']),
                    'value' => $isOld($it) ? $original($it) : Format::formatMoney($it['value']),
                    'updatedValue' => Format::formatMoney($it['updatedValue']),
                    'interest' => Format::formatMoney($it['interest']),
                    'interestPeriod' => self::period($it['interestFrom'], $it['interestTo']) ?? '—',
                    'penalty' => Format::formatMoney($it['penaltyDisplay']),
                    'total' => Format::formatMoney($it['totalDisplay']),
                ],
                'memo' => $interestCol !== null ? [$correctionMemo($it), $interestMemo($it)] : [$correctionMemo($it)],
            ];

            // Layout vertical
            $lines = [
                ['label' => 'Valor original em '.Format::formatDate($it['date']), 'sign' => '', 'value' => $original($it)],
                ['label' => 'Valor corrigido', 'sign' => '', 'value' => $money($it['updatedValue'])],
            ];
            if ($interestCol !== null) {
                $p = self::period($it['interestFrom'], $it['interestTo']) ?? 'não incidem';
                $lines[] = ['label' => "$interestCol – $p"] + self::signed($it['interest'], $symbol);
            }
            if ($hasPenalty) {
                $lines[] = ['label' => "Multa de $penaltyPct%"] + self::signed($it['penaltyDisplay'], $symbol);
            }
            $lines[] = ['label' => 'Total da parcela', 'sign' => '', 'value' => $money($it['totalDisplay'])];
            $vertical[] = [
                'title' => $star.$it['seq'].($it['description'] !== '' ? ' – '.$it['description'] : ''),
                'lines' => $lines,
            ];
        }
        $t = $res['columnTotals'];
        $totals = [
            'description' => 'TOTAIS',
            'value' => $anyOld ? '—' : Format::formatMoney($t['value']),
            'updatedValue' => Format::formatMoney($t['updatedValue']),
            'interest' => Format::formatMoney($t['interest']),
            'penalty' => Format::formatMoney($t['penaltyDisplay']),
            'total' => Format::formatMoney($t['totalDisplay']),
        ];

        // Resumo
        $s = $res['summary'];
        $summary = [];
        $subtotal = static function (string $label, string $value) use (&$summary, $money): void {
            $summary[] = ['label' => $label, 'sign' => '', 'value' => $money($value), 'emphasis' => 'subtotal'];
        };
        $addition = static function (string $label, string $value) use (&$summary, $symbol): void {
            $summary[] = ['label' => $label] + self::signed($value, $symbol) + ['emphasis' => 'normal'];
        };

        $subtotal('Subtotal', $s['subtotalDisplay']);
        if (! Dec::of($s['attorneyFee'])->isZero()) {
            $noPenalty = $hasPenalty && ! $fee['onPenalty'] ? ', sem incidência sobre a multa' : '';
            $addition(
                $fee['type'] === 'FIXED' ? 'Honorários advocatícios (valor fixo)' : 'Honorários advocatícios ('.Format::formatPct($fee['value'])."%$noPenalty)",
                $s['attorneyFee'],
            );
            $subtotal('Subtotal', $s['subtotalAfterFeesDisplay']);
        }
        if ($input['article523'] !== 'NONE') {
            $addition('Multa do art. 523, §1º, do CPC (10%)', $s['art523Fine']);
            if ($input['article523'] === 'FINE_AND_FEES') {
                $addition('Honorários do art. 523, §1º, do CPC (10%)', $s['art523Fees']);
            }
            $subtotal('Subtotal', $s['subtotalAfter523Display']);
        }
        foreach ($res['costs'] as $c) {
            $addition(
                Format::formatDate($c['date']).' – '.($c['description'] !== '' ? $c['description'] : 'Custa/despesa').' – valor original '.$original($c),
                $c['updatedValue'],
            );
        }
        if (count($res['costs']) > 0) {
            $subtotal('Subtotal de custas e despesas', $s['costsTotal']);
        }
        $free = $s['freeField'] ?? null;
        if ($free) {
            $addition(($free['description'] ?? '') !== '' ? $free['description'] : 'Outros valores', $free['value']);
        }
        $summary[] = ['label' => 'TOTAL GERAL', 'sign' => '', 'value' => $money($s['grandTotalDisplay']), 'emphasis' => 'total'];

        // Notas e rodapé
        $notes = Messages::warningNotes($res['warnings'] ?? []);
        if ($anyFuture) {
            $notes[] = Messages::UI_TEXT['futureNote'];
        }
        if ($hasOld) {
            $notes[] = Messages::oldCurrencyNote($symbol);
        }
        $series = [];
        foreach ($res['seriesCoverage'] as $c) {
            $untilSeries = Messages::isDailySeries($c['code']) ? Format::formatDate($c['coveredThrough']) : Format::formatMonth($c['coveredThrough']);
            $series[] = Messages::seriesLabel($c['code']).' até '.$untilSeries;
        }
        $indices = $series !== [] ? ' Índices: '.implode('; ', $series).'.' : '';
        $notes[] = 'Calculado em '.Format::formatDateTimeBR($computedAt).'.'.$indices;

        return [
            'title' => 'PLANILHA DE DÉBITOS JUDICIAIS',
            'description' => $input['description'],
            'headerLines' => $headerLines,
            'columns' => $columns,
            'rows' => $rows,
            'totals' => $totals,
            'summary' => $summary,
            'vertical' => $vertical,
            'notes' => $notes,
        ];
    }
}
