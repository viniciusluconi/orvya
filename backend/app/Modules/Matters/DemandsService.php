<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Enums;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Core\Support\Reports;
use App\Models\Demand;
use App\Models\EconomicIndexValue;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/** Valores do processo (matérias/pedidos) com correção monetária, juros, multa e provisão. */
class DemandsService
{
    /** Índices econômicos disponíveis para correção. Séries importadas pelo Super Admin. */
    public const ECONOMIC_INDEXES = [
        'BTN', 'CUB/SP', 'DOLAR', 'INPC', 'ICM', 'ICV-SP', 'IGP-DI', 'IGP-M', 'INCC', 'INCC-M', 'INSS C/EXP', 'IPC-FGV', 'IPC-FIPE', 'IPC-IBGE', 'IPC-M', 'IPC-r',
        'IPCA', 'IPCA-E', 'IRSM', 'ORTN', 'OTN', 'Poupança Antigo', 'Poupança Novo', 'Poupança MP2012 após 05/2012', 'Poupança MP2012 até 05/2012', 'S. MÍNIMO', 'SELIC',
        'SELIC Fator Diário - 2008 em diante', 'SELIC Sicalc', 'SELIC Simples', 'TAXA LEGAL', 'TBF', 'TJDF', 'TJES', 'TJLP', 'TJMG', 'TJMS', 'TJMT', 'TJPE',
        'TJPR - Média INPC/IGPDI', 'TJPR - Precatórios', 'TJRJ', 'TJSC', 'TJSC Variação Mensal', 'TJSP', 'TR', 'TRABALHO', 'TRAB_IPCAE', 'TRF', 'TRF-02', 'TRF-03',
        'TRF-TRIB', 'TST - Diário', 'UFEPE', 'UFERJ', 'UFESP', 'UFIR', 'UFIR-RJ', 'UFR(SC)', 'UPC', 'UPF (BA)', 'UPF (RS)',
    ];

    public function __construct(
        private MattersService $matters,
        private AuditService $audit,
    ) {}

    private static function monthStart(Carbon $date): Carbon
    {
        return $date->copy()->utc()->startOfMonth();
    }

    /** Meses completos entre a data base e a data de referência (juros simples % a.m.). */
    public static function fullMonths(Carbon $base, Carbon $ref): int
    {
        $base = $base->copy()->utc();
        $ref = $ref->copy()->utc();
        $months = ((int) $ref->format('Y') - (int) $base->format('Y')) * 12 + ((int) $ref->format('n') - (int) $base->format('n'));
        if ((int) $ref->format('j') < (int) $base->format('j')) {
            $months--;
        }

        return max(0, $months);
    }

    /**
     * corrigido = original × (índice_fim / índice_início) + juros (% a.m. simples desde a data base) + multa.
     * Sem série do índice (início ou fim) → fator 1 e `indexMissing = true` (o valor original é mantido).
     *
     * @param  array<string, mixed>|Demand  $d
     * @return array{factor: int|float, indexMissing: bool, indexStartMonth: ?string, indexEndMonth: ?string, months: int, corrected: float, interest: float, penalty: float, total: float}
     */
    public function calculate(array|Demand $d, ?Carbon $ref = null): array
    {
        $ref ??= Carbon::now();
        $baseDate = data_get($d, 'baseDate');
        $indexCode = data_get($d, 'indexCode');
        $interestPct = data_get($d, 'interestPct');
        $penaltyPct = data_get($d, 'penaltyPct');
        $original = MattersUtil::num(data_get($d, 'originalValue'));
        $factor = 1;
        $indexMissing = false;
        $indexStartMonth = null;
        $indexEndMonth = null;
        if (Js::truthy($indexCode)) {
            $start = EconomicIndexValue::admin()->where('indexCode', $indexCode)->where('month', self::monthStart($baseDate))->first();
            $end = EconomicIndexValue::admin()->where('indexCode', $indexCode)->where('month', '<=', self::monthStart($ref))->orderByDesc('month')->first();
            if ($start && $end && MattersUtil::num($start->value) > 0) {
                $factor = MattersUtil::num($end->value) / MattersUtil::num($start->value);
                $indexStartMonth = $start->month->format('Y-m');
                $indexEndMonth = $end->month->format('Y-m');
            } else {
                $indexMissing = true;
            }
        }
        $corrected = $original * $factor;
        $months = self::fullMonths($baseDate, $ref);
        $interestBase = data_get($d, 'interestType') === 2 ? $corrected : $original;
        $interest = $interestPct !== null ? $interestBase * (MattersUtil::num($interestPct) / 100) * $months : 0;
        $penaltyBase = data_get($d, 'penaltyType') === 2 ? $corrected : $original;
        $penalty = $penaltyPct !== null ? $penaltyBase * (MattersUtil::num($penaltyPct) / 100) : 0;

        return [
            'factor' => $factor,
            'indexMissing' => $indexMissing,
            'indexStartMonth' => $indexStartMonth,
            'indexEndMonth' => $indexEndMonth,
            'months' => $months,
            'corrected' => MattersUtil::round2($corrected),
            'interest' => MattersUtil::round2($interest),
            'penalty' => MattersUtil::round2($penalty),
            'total' => MattersUtil::round2($corrected + $interest + $penalty),
        ];
    }

    private function view(Demand $d, ?array $calc = null): array
    {
        $original = MattersUtil::num($d->originalValue);
        $corrected = $d->correctedValue !== null ? MattersUtil::num($d->correctedValue) : $original;
        $pct = $d->provisionPct !== null ? MattersUtil::num($d->provisionPct) : 0;

        return $d->toArray() + [
            'riskLabel' => Js::truthy($d->risk) ? (Enums::DEMAND_RISK_LABEL[$d->risk] ?? null) : null,
            'provisionValue' => MattersUtil::fixed2(MattersUtil::round2(($original * $pct) / 100)),
            'correctedProvisionValue' => MattersUtil::fixed2(MattersUtil::round2(($corrected * $pct) / 100)),
        ] + ($calc ? ['calc' => $calc] : []);
    }

    /** @param list<array<string, mixed>> $rows */
    private function totals(array $rows): array
    {
        $sum = static fn (callable $f) => MattersUtil::fixed2(MattersUtil::round2(array_reduce($rows, static fn ($a, $r) => $a + $f($r), 0)));

        return [
            'original' => $sum(static fn ($r) => MattersUtil::num($r['originalValue'])),
            'corrected' => $sum(static fn ($r) => $r['correctedValue'] !== null ? MattersUtil::num($r['correctedValue']) : MattersUtil::num($r['originalValue'])),
            'provision' => $sum(static fn ($r) => MattersUtil::num($r['provisionValue'])),
            'correctedProvision' => $sum(static fn ($r) => MattersUtil::num($r['correctedProvisionValue'])),
        ];
    }

    public function list(string $matterId): array
    {
        $m = $this->matters->getVisible($matterId);
        $rows = Demand::query()->where('matterId', $matterId)->orderBy('baseDate')->orderBy('id')->get();
        $indexed = $rows->filter(static fn ($r) => Js::truthy($r->indexCode));
        $codes = array_values(array_unique($indexed->pluck('indexCode')->all()));
        $availableStarts = [];
        $availableEnds = [];
        if ($codes !== []) {
            $starts = EconomicIndexValue::admin()->where(static function ($q) use ($indexed) {
                foreach ($indexed as $r) {
                    $q->orWhere(static fn ($w) => $w->where('indexCode', $r->indexCode)->where('month', self::monthStart($r->baseDate)));
                }
            })->get(['indexCode', 'month', 'value']);
            foreach ($starts as $start) {
                if (MattersUtil::num($start->value) > 0) {
                    $availableStarts[$start->indexCode.':'.$start->month->format('Y-m-d')] = true;
                }
            }
            $ends = EconomicIndexValue::admin()->whereIn('indexCode', $codes)->where('month', '<=', self::monthStart(Carbon::now()))
                ->groupBy('indexCode')->select('indexCode', Database::raw('max("month") as "maxMonth"'))->get();
            foreach ($ends as $end) {
                if ($end->maxMonth) {
                    $availableEnds[$end->indexCode] = true;
                }
            }
        }
        $items = $rows->map(function (Demand $r) use ($availableStarts, $availableEnds) {
            $missing = Js::truthy($r->indexCode) && (! isset($availableStarts[$r->indexCode.':'.self::monthStart($r->baseDate)->format('Y-m-d')]) || ! isset($availableEnds[$r->indexCode]));

            return $this->view($r) + ['indexMissing' => $missing];
        })->all();
        $lastCorrectedAt = null;
        foreach ($rows as $r) {
            if ($r->correctedAt && (! $lastCorrectedAt || $r->correctedAt->gt($lastCorrectedAt))) {
                $lastCorrectedAt = $r->correctedAt;
            }
        }

        return ['matter' => ['id' => $m->id, 'title' => $m->title, 'type' => $m->type, 'canEdit' => Permissions::canEditRecord(Ctx::member(), $m)], 'items' => $items, 'totals' => $this->totals($items), 'lastCorrectedAt' => $lastCorrectedAt];
    }

    /** @return array{base: array<string, mixed>, calc: array<string, mixed>} */
    private function data(array $b): array
    {
        if (Js::truthy($b['indexCode'] ?? null) && ! in_array($b['indexCode'], self::ECONOMIC_INDEXES, true)) {
            throw Errors::field('indexCode', 'Índice inválido');
        }
        $interestPct = $b['interestPct'] ?? null;
        $penaltyPct = $b['penaltyPct'] ?? null;
        $base = [
            'subject' => $b['subject'],
            'originalValue' => $b['originalValue'],
            'baseDate' => MattersUtil::pureDate($b['baseDate']),
            'indexCode' => $b['indexCode'] ?? null,
            'interestType' => Js::truthy($interestPct) ? ($b['interestType'] ?? 1) : null,
            'interestPct' => $interestPct,
            'penaltyType' => Js::truthy($penaltyPct) ? ($b['penaltyType'] ?? 1) : null,
            'penaltyPct' => $penaltyPct,
            'risk' => $b['risk'] ?? null,
            'provisionPct' => $b['provisionPct'] ?? null,
        ];
        $calc = $this->calculate($base);

        return ['base' => $base + ['correctedValue' => MattersUtil::fixed2($calc['total']), 'correctedAt' => Carbon::now()], 'calc' => $calc];
    }

    public function create(string $matterId, array $b): array
    {
        $this->matters->getEditable($matterId);
        ['base' => $base, 'calc' => $calc] = $this->data($b);
        $row = Demand::query()->create(['tenantId' => Ctx::tenantId(), 'matterId' => $matterId] + $base);

        return $this->view($row, $calc);
    }

    public function update(string $matterId, string $id, array $b): array
    {
        $this->matters->getEditable($matterId);
        $row = Demand::query()->where('id', $id)->where('matterId', $matterId)->first();
        if (! $row) {
            throw Errors::notFound('Valor não encontrado.');
        }
        ['base' => $base, 'calc' => $calc] = $this->data($b);
        $row->update($base);

        return $this->view($row, $calc);
    }

    public function remove(string $matterId, string $id): void
    {
        $this->matters->getEditable($matterId);
        if (! Demand::query()->where('id', $id)->where('matterId', $matterId)->delete()) {
            throw Errors::notFound('Valor não encontrado.');
        }
    }

    /** "Atualizar valores": recalcula e grava o valor corrigido de todas as matérias. */
    public function recalculate(string $matterId): array
    {
        $this->matters->getEditable($matterId);
        $rows = Demand::query()->where('matterId', $matterId)->orderBy('baseDate')->orderBy('id')->get();
        $now = Carbon::now();
        $items = [];
        foreach ($rows as $r) {
            $calc = $this->calculate($r, $now);
            $r->update(['correctedValue' => MattersUtil::fixed2($calc['total']), 'correctedAt' => $now]);
            $items[] = $this->view($r, $calc);
        }

        return ['items' => $items, 'totals' => $this->totals($items), 'lastCorrectedAt' => $now, 'indexMissing' => array_reduce($items, static fn ($a, $i) => $a || $i['calc']['indexMissing'], false)];
    }

    /** @return array{buf: string, name: string} */
    public function exportXlsx(string $matterId): array
    {
        ['matter' => $matter, 'items' => $items, 'totals' => $totals] = $this->list($matterId);
        $rows = array_map(static fn ($d) => [
            'subject' => $d['subject'],
            'baseDate' => $d['baseDate'],
            'original' => $d['originalValue'],
            'index' => $d['indexCode'] ?? 'Sem correção',
            'interest' => $d['interestPct'] !== null ? MattersUtil::num($d['interestPct']).'% a.m. ('.Enums::DEMAND_CHARGE_TYPE_LABEL[$d['interestType'] ?? 1].')' : '',
            'penalty' => $d['penaltyPct'] !== null ? MattersUtil::num($d['penaltyPct']).'% ('.Enums::DEMAND_CHARGE_TYPE_LABEL[$d['penaltyType'] ?? 1].')' : '',
            'risk' => $d['riskLabel'] ?? '',
            // Sem percentual, célula vazia (null); `''` numa coluna numérica virava 0, como `Number('')` no original.
            'provisionPct' => $d['provisionPct'] !== null ? MattersUtil::num($d['provisionPct']) : null,
            'corrected' => $d['correctedValue'] ?? $d['originalValue'],
            'provision' => $d['provisionValue'],
            'correctedProvision' => $d['correctedProvisionValue'],
            'correctedAt' => $d['correctedAt'] ? Reports::fmtDateTime($d['correctedAt']) : '',
        ], $items);
        $rows[] = ['subject' => 'Total', 'original' => $totals['original'], 'corrected' => $totals['corrected'], 'provision' => $totals['provision'], 'correctedProvision' => $totals['correctedProvision']];
        $buf = Reports::buildXlsx('Valores', [
            ['header' => 'Matéria', 'key' => 'subject', 'width' => 40],
            ['header' => 'Data base', 'key' => 'baseDate', 'type' => 'date', 'width' => 14],
            ['header' => 'Valor original', 'key' => 'original', 'type' => 'money', 'width' => 18],
            ['header' => 'Índice', 'key' => 'index', 'width' => 18],
            ['header' => 'Juros', 'key' => 'interest', 'width' => 22],
            ['header' => 'Multa', 'key' => 'penalty', 'width' => 18],
            ['header' => 'Risco', 'key' => 'risk', 'width' => 12],
            ['header' => 'Provisão (%)', 'key' => 'provisionPct', 'type' => 'number', 'width' => 14],
            ['header' => 'Valor corrigido', 'key' => 'corrected', 'type' => 'money', 'width' => 18],
            ['header' => 'Provisão', 'key' => 'provision', 'type' => 'money', 'width' => 16],
            ['header' => 'Provisão corrigida', 'key' => 'correctedProvision', 'type' => 'money', 'width' => 18],
            ['header' => 'Atualizado em', 'key' => 'correctedAt', 'width' => 18],
        ], $rows);

        return ['buf' => $buf, 'name' => 'valores-'.MattersUtil::fileSlug($matter['title']).'.xlsx'];
    }

    public function referenceTypes(): array
    {
        $series = EconomicIndexValue::admin()->groupBy('indexCode')->select('indexCode', Database::raw('max("month") as "lastMonth"'))->get()->keyBy('indexCode');
        $options = static fn () => array_map(static fn ($value, $label) => ['value' => $value, 'label' => $label], array_keys(Enums::DEMAND_CHARGE_TYPE_LABEL), Enums::DEMAND_CHARGE_TYPE_LABEL);

        return [
            'economicIndexes' => array_map(static fn ($code) => ['value' => $code, 'label' => $code, 'hasSeries' => $series->has($code), 'lastMonth' => $series->has($code) && $series[$code]->lastMonth ? substr($series[$code]->lastMonth, 0, 7) : null], self::ECONOMIC_INDEXES),
            'chargeTypes' => $options(),
            'interestTypes' => $options(),
            'penaltyTypes' => $options(),
            'riskTypes' => array_map(static fn ($value, $label) => ['value' => $value, 'label' => $label], array_keys(Enums::DEMAND_RISK_LABEL), Enums::DEMAND_RISK_LABEL),
        ];
    }

    // ------------------------------------------------------------------ Super Admin: séries de índices

    public function listIndexes(): array
    {
        $series = EconomicIndexValue::admin()->groupBy('indexCode')
            ->select('indexCode', Database::raw('count(*) as n'), Database::raw('min("month") as "firstMonth"'), Database::raw('max("month") as "lastMonth"'))->get()->keyBy('indexCode');
        $codes = array_values(array_unique([...self::ECONOMIC_INDEXES, ...$series->keys()->all()]));

        return array_map(static function ($code) use ($series) {
            $s = $series->get($code);

            return ['code' => $code, 'count' => $s ? (int) $s->n : 0, 'firstMonth' => $s?->firstMonth ? substr($s->firstMonth, 0, 7) : null, 'lastMonth' => $s?->lastMonth ? substr($s->lastMonth, 0, 7) : null];
        }, $codes);
    }

    /** Importa CSV `indice;competencia(AAAA-MM);valor` (cabeçalho opcional; vírgula decimal aceita). */
    public function importIndexes(string $csv): array
    {
        $lines = preg_split('/\r?\n/', (string) preg_replace('/^\x{FEFF}/u', '', $csv)) ?: [];
        $errors = [];
        $rows = [];
        foreach ($lines as $i => $raw) {
            $line = Js::trim($raw);
            if ($line === '') {
                continue;
            }
            $parts = array_map([Js::class, 'trim'], explode(';', $line));
            if ($i === 0 && preg_match('/indice|índice/iu', $parts[0] ?? '')) {
                continue;
            }
            if (count($parts) < 3) {
                $errors[] = ['line' => $i + 1, 'message' => 'Formato esperado: indice;competencia;valor'];

                continue;
            }
            [$code, $comp, $val] = $parts;
            if (preg_match('/^([0-9]{4})-([0-9]{2})$/D', $comp, $m)) {
                [$year, $month] = [$m[1], $m[2]];
            } elseif (preg_match('/^([0-9]{2})\/([0-9]{4})$/D', $comp, $m)) {
                [$year, $month] = [$m[2], $m[1]];
            } else {
                $m = null;
            }
            if ($code === '') {
                $errors[] = ['line' => $i + 1, 'message' => 'Índice obrigatório'];

                continue;
            }
            if ($m === null) {
                $errors[] = ['line' => $i + 1, 'message' => 'Competência inválida (use AAAA-MM)'];

                continue;
            }
            if ((int) $month < 1 || (int) $month > 12) {
                $errors[] = ['line' => $i + 1, 'message' => 'Mês inválido'];

                continue;
            }
            $normalized = str_contains($val, ',') ? preg_replace('/,/', '.', str_replace('.', '', $val), 1) : $val;
            if (! preg_match('/^-?[0-9]+(\.[0-9]+)?$/D', $normalized)) {
                $errors[] = ['line' => $i + 1, 'message' => 'Valor inválido'];

                continue;
            }
            $rows[] = ['indexCode' => $code, 'month' => Carbon::create((int) $year, (int) $month, 1, 0, 0, 0, 'UTC'), 'value' => $normalized];
        }
        if ($rows === [] && $errors !== []) {
            throw Errors::rule('INDEX_IMPORT_INVALID', 'Nenhuma linha válida no arquivo.', ['errors' => array_slice($errors, 0, 50)]);
        }
        foreach ($rows as $r) {
            EconomicIndexValue::upsertOne(['indexCode' => $r['indexCode'], 'month' => $r['month']], ['value' => $r['value']], ['value' => $r['value']], 'admin');
        }
        $codes = array_values(array_unique(array_column($rows, 'indexCode')));
        $this->audit->log(['action' => 'economic_index.import', 'entity' => 'EconomicIndexValue', 'tenantId' => null, 'after' => ['imported' => count($rows), 'codes' => $codes, 'errors' => count($errors)]]);

        return ['imported' => count($rows), 'codes' => $codes, 'errors' => array_slice($errors, 0, 100)];
    }
}
