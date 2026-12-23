<?php

namespace App\Modules\Financial;

use App\Core\Http\Http;
use App\Core\Shared\Money;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Modules\Billing\BillingUtil;
use Collator;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Cell\DataType;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;
use Symfony\Component\HttpFoundation\Response;

/**
 * Fluxo de caixa anual (doc 01 §3.12; F-13): por mês, realizado (lançamentos baixados pela data de baixa) e previsto
 * (realizado + pendentes pela data de vencimento; o que ficou em aberto de anos anteriores abre o ano). Transferências
 * não entram nos totais por categoria; com filtro de conta, aparecem na linha "Transferências (líquido)" e afetam os
 * saldos.
 */
class CashFlowService
{
    private const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

    /** @return list<array{r: int, f: int}> */
    private static function zero(): array
    {
        return array_fill(0, 12, ['r' => 0, 'f' => 0]);
    }

    /** @return array{realized: string, forecast: string} */
    private static function cell(int $r, int $f): array
    {
        return ['realized' => Money::fromCents($r), 'forecast' => Money::fromCents($f)];
    }

    public function compute(array $q): array
    {
        $today = BillingUtil::todayIsoSP();
        $year = $q['year'] ?? (int) substr($today, 0, 4);
        $start = Carbon::create($year, 1, 1, 0, 0, 0, 'UTC');
        $end = Carbon::create($year + 1, 1, 1, 0, 0, 0, 'UTC');
        $accountIds = $q['accountIds'] ?? [];
        $costCenterIds = $q['costCenterIds'] ?? [];
        $filter = static function ($w) use ($accountIds, $costCenterIds) {
            $w->whereNull('deletedAt');
            if ($accountIds !== []) {
                $w->whereIn('accountId', $accountIds);
            }
            if ($costCenterIds !== []) {
                $w->whereIn('costCenterId', $costCenterIds);
            }
        };
        $byAccount = $accountIds !== [];

        $entries = FinancialEntry::query()->where($filter)->where(static fn ($w) => $w
            ->where(static fn ($s) => $s->where('settled', true)->where('settledAt', '>=', $start)->where('settledAt', '<', $end))
            ->orWhere(static fn ($p) => $p->where('settled', false)->where('dueDate', '>=', $start)->where('dueDate', '<', $end)))
            ->get(['direction', 'settled', 'settledAt', 'dueDate', 'categoryId', 'transferId', Database::raw(EntryValue::sql().' as "value"')]);
        // Os anos anteriores abrem o ano: o baixado nos dois saldos e o que ficou em aberto só no previsto.
        $before = FinancialEntry::query()->where($filter)->where(static fn ($w) => $w
            ->where(static fn ($s) => $s->where('settled', true)->where('settledAt', '<', $start))
            ->orWhere(static fn ($p) => $p->where('settled', false)->where('dueDate', '<', $start)));
        if (! $byAccount) {
            $before->whereNull('transferId');
        }
        $before = $before->groupBy('direction', 'settled')->get(['direction', 'settled', Database::raw('sum('.EntryValue::sql().') as "total"')]);
        $accounts = $costCenterIds !== [] ? collect() : FinancialAccount::query()->when($byAccount, static fn ($a) => $a->whereIn('id', $accountIds))->get(['openingBalance', 'startDate']);
        $catMap = FinancialCategory::query()->get(['id', 'name', 'color', 'parentId'])->keyBy('id');

        $inflows = [];
        $outflows = [];
        $transfers = self::zero();
        foreach ($entries as $e) {
            $v = Money::toCents($e->value);
            $date = $e->settled ? $e->settledAt : $e->dueDate;
            $m = (int) $date->format('n') - 1;
            $signed = $e->direction === 'IN' ? $v : -$v;
            if ($e->transferId) {
                if (! $byAccount) {
                    continue;
                }
                if ($e->settled) {
                    $transfers[$m]['r'] += $signed;
                }
                $transfers[$m]['f'] += $signed;

                continue;
            }
            if ($e->direction === 'IN') {
                $target = &$inflows;
            } else {
                $target = &$outflows;
            }
            $target[$e->categoryId] ??= self::zero();
            if ($e->settled) {
                $target[$e->categoryId][$m]['r'] += $v;
            }
            $target[$e->categoryId][$m]['f'] += $v;
            unset($target);
        }
        $opening = 0;
        // O saldo inicial entra no mês do Início da conta; sem a data, vale desde sempre.
        $startsAt = array_fill(0, 12, 0);
        foreach ($accounts as $account) {
            if ($account->startDate === null || $account->startDate < $start) {
                $opening += Money::toCents($account->openingBalance);
            } elseif ($account->startDate < $end) {
                $startsAt[(int) $account->startDate->format('n') - 1] += Money::toCents($account->openingBalance);
            }
        }
        $pending = 0;
        foreach ($before as $s) {
            $signed = $s->direction === 'IN' ? Money::toCents($s->total) : -Money::toCents($s->total);
            if ($s->settled) {
                $opening += $signed;
            } else {
                $pending += $signed;
            }
        }

        $collator = new Collator('pt_BR');
        $toRows = static function (array $map) use ($catMap, $collator): array {
            $rows = [];
            foreach ($map as $id => $vals) {
                $c = $catMap->get($id);
                $parent = $c?->parentId ? $catMap->get($c->parentId) : null;
                $rows[] = [
                    'categoryId' => (string) $id,
                    'name' => $c?->name ?? '—',
                    'color' => $c?->color ?? '',
                    'parentName' => $parent?->name,
                    'values' => array_map(static fn (array $v) => self::cell($v['r'], $v['f']), $vals),
                ];
            }
            $key = static fn (array $r) => ($r['parentName'] ?? $r['name']).'/'.$r['name'];
            usort($rows, static fn (array $a, array $b) => $collator->compare($key($a), $key($b)));

            return $rows;
        };
        $sumRows = static function (array $map): array {
            $t = self::zero();
            foreach ($map as $vals) {
                foreach ($vals as $i => $v) {
                    $t[$i]['r'] += $v['r'];
                    $t[$i]['f'] += $v['f'];
                }
            }

            return $t;
        };
        $inT = $sumRows($inflows);
        $outT = $sumRows($outflows);
        $openingRow = [];
        $periodRow = [];
        $closingRow = [];
        $accR = $opening;
        $accF = $opening + $pending;
        for ($i = 0; $i < 12; $i++) {
            $accR += $startsAt[$i];
            $accF += $startsAt[$i];
            $openingRow[] = self::cell($accR, $accF);
            $pr = $inT[$i]['r'] - $outT[$i]['r'] + $transfers[$i]['r'];
            $pf = $inT[$i]['f'] - $outT[$i]['f'] + $transfers[$i]['f'];
            $periodRow[] = self::cell($pr, $pf);
            $accR += $pr;
            $accF += $pf;
            $closingRow[] = self::cell($accR, $accF);
        }
        $curYear = (int) substr($today, 0, 4);
        $curMonth = (int) substr($today, 5, 2) - 1;
        $months = [];
        foreach (self::MONTHS as $i => $label) {
            $months[] = [
                'index' => $i,
                'label' => $label,
                'kind' => $year < $curYear || ($year === $curYear && $i < $curMonth) ? 'past' : ($year === $curYear && $i === $curMonth ? 'current' : 'future'),
            ];
        }
        $cells = static fn (array $rows) => array_map(static fn (array $v) => self::cell($v['r'], $v['f']), $rows);

        return [
            'year' => $year,
            'currentMonth' => $year === $curYear ? $curMonth : null,
            'months' => $months,
            'openingBalance' => $openingRow,
            'inflows' => $toRows($inflows),
            'inflowTotal' => $cells($inT),
            'outflows' => $toRows($outflows),
            'outflowTotal' => $cells($outT),
            'transfers' => $byAccount ? $cells($transfers) : null,
            'periodBalance' => $periodRow,
            'closingBalance' => $closingRow,
        ];
    }

    /** Planilha com as mesmas linhas, larguras e formato de moeda do original (ExcelJS). */
    public function export(array $q): Response
    {
        $cf = $this->compute($q);
        $book = new Spreadsheet;
        $book->getProperties()->setCreator('Orvya');
        $sheet = $book->getActiveSheet();
        $sheet->setTitle("Fluxo de caixa {$cf['year']}");
        $header = ['Descrição'];
        foreach ($cf['months'] as $m) {
            array_push($header, "{$m['label']} realizado", "{$m['label']} previsto");
        }
        $lastColumn = Coordinate::stringFromColumnIndex(count($header));
        $row = 0;
        $addRow = static function (array $values, bool $bold) use ($sheet, &$row, $lastColumn) {
            $row++;
            foreach ($values as $i => $value) {
                $coordinate = Coordinate::stringFromColumnIndex($i + 1).$row;
                if (is_string($value)) {
                    $sheet->setCellValueExplicit($coordinate, $value, DataType::TYPE_STRING);
                } else {
                    $sheet->setCellValueExplicit($coordinate, $value, DataType::TYPE_NUMERIC);
                }
            }
            if ($bold) {
                $sheet->getStyle("A$row:$lastColumn$row")->getFont()->setBold(true);
            }
        };
        $line = static function (string $label, array $cells, bool $bold = false) use ($addRow) {
            $values = [$label];
            foreach ($cells as $c) {
                array_push($values, (float) $c['realized'], (float) $c['forecast']);
            }
            $addRow($values, $bold);
        };
        $name = static fn (array $r) => $r['parentName'] !== null && $r['parentName'] !== '' ? "{$r['parentName']} › {$r['name']}" : $r['name'];
        $addRow($header, true);
        $line('Saldo anterior', $cf['openingBalance'], true);
        $addRow(['ENTRADAS'], true);
        foreach ($cf['inflows'] as $r) {
            $line($name($r), $r['values']);
        }
        $line('TOTAL DE ENTRADAS', $cf['inflowTotal'], true);
        $addRow(['SAÍDAS'], true);
        foreach ($cf['outflows'] as $r) {
            $line($name($r), $r['values']);
        }
        $line('TOTAL DE SAÍDAS', $cf['outflowTotal'], true);
        if ($cf['transfers'] !== null) {
            $line('Transferências (líquido)', $cf['transfers']);
        }
        $addRow(['SALDO'], true);
        $line('Saldo do período', $cf['periodBalance'], true);
        $line('Saldo final', $cf['closingBalance'], true);
        $sheet->getColumnDimension('A')->setWidth(34);
        for ($i = 2; $i <= count($header); $i++) {
            $sheet->getColumnDimension(Coordinate::stringFromColumnIndex($i))->setWidth(18);
        }
        $sheet->getStyle("B1:$lastColumn$row")->getNumberFormat()->setFormatCode('"R$" #,##0.00');
        ob_start();
        (new Xlsx($book))->save('php://output');

        return Http::sendFile((string) ob_get_clean(), "fluxo-de-caixa-{$cf['year']}.xlsx", Http::XLSX);
    }
}
