<?php

namespace App\Modules\Calculations;

use App\Core\Database\Db;
use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Shared\Calc\Engine\LocalDate;
use App\Core\Shared\Calc\Presentation\Format;
use App\Core\Shared\Dates as CalendarDates;
use App\Core\Support\Js;
use App\Models\IndexSyncJob;
use App\Models\MonetaryIndex;
use App\Models\MonetaryIndexDependency;
use App\Models\MonetaryIndexValue;
use App\Models\MonetaryIndexValueHistory;
use App\Modules\Calculations\Connectors\B3;
use App\Modules\Calculations\Connectors\BcbSgs;
use App\Modules\Calculations\Connectors\BcbSite;
use App\Modules\Calculations\Connectors\IbgeSidra;
use App\Modules\Calculations\Connectors\Ipeadata;
use App\Modules\Calculations\Connectors\SourceHttp;
use App\Modules\Calculations\Connectors\SourceRejected;
use App\Modules\Calculations\Connectors\SourceUnavailable;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use JsonException;
use Throwable;

/**
 * Atualização dos índices (sync.ts): `syncSeries(code, trigger)` busca a série na fonte oficial, valida, compara com o que está
 * gravado e, numa transação, grava inserções e revisões, marca STALE os cálculos afetados e recalcula as derivadas
 * (IPCA_15 → IPCA_E → TAXA_LEGAL; CDI_DIARIO → CDI_MENSAL; SELIC_DIARIA → TAXA_LEGAL). Idempotente.
 * Com a fonte oficial fora do ar, as complementares só acrescentam as datas novas.
 */
final class Sync
{
    private const LEGAL_RATE_SGS_START = '2024-08-01';

    private const LEGAL_RATE_RETRO_START = '1995-03-01';

    public const IPCA_E_DERIVED_START = '2000-05-01';

    private const IPCA_15_T7062_START = '2020-02-01';

    private const PRICE_SERIES = ['IPCA', 'IPCA_15', 'IPCA_E', 'INPC', 'IGP_M', 'IGP_DI', 'IPA_DI', 'IPC_DI', 'IPC_FIPE'];

    public const DERIVED_SOURCE = ['IPCA_E' => 'IPCA_15', 'CDI_MENSAL' => 'CDI_DIARIO'];

    /** Séries com conector (as automáticas), na ordem do catálogo original. */
    public const SYNCABLE_CODES = ['IPCA', 'INPC', 'IPCA_15', 'IGP_M', 'IGP_DI', 'IPA_DI', 'IPC_DI', 'IPC_FIPE', 'CDI_DIARIO', 'SELIC_DIARIA', 'SELIC_META', 'TAXA_LEGAL'];

    /**
     * Índices do catálogo que nenhuma fonte alimenta (lacuna herdada do original): o IPC-IBGE foi extinto e não tem
     * conector nem carga histórica. Ficam indisponíveis na seleção e no cálculo enquanto a série não tiver valores.
     */
    public const UNAVAILABLE_MESSAGE = [
        'IPC_IBGE' => 'O índice IPC-IBGE (extinto) está indisponível: não há fonte com a série histórica. Escolha outro índice.',
    ];

    /** Execução parada no meio (encerramento do worker): a série é retomada pela rodada seguinte. */
    public const INTERRUPTED_MESSAGE = 'Execução interrompida; será retomada pela próxima atualização.';

    /** @var array<string, list<array{fn: Closure, complementary: bool, whenBehind?: bool}>>|null */
    private static ?array $fetchers = null;

    private static function official(Closure $fn): array
    {
        return ['fn' => $fn, 'complementary' => false];
    }

    /** `whenBehind`: consultada também quando a oficial responde, mas sem as datas novas que esta já publicou. */
    private static function complement(Closure $fn, bool $whenBehind = false): array
    {
        return ['fn' => $fn, 'complementary' => true, 'whenBehind' => $whenBehind];
    }

    private static function sgs(int $code, bool $daily = false): array
    {
        return self::official(static fn (string $from, string $to) => BcbSgs::fetchSgs($code, $from, $to, ['daily' => $daily]));
    }

    private static function sidra(int $table, int $variable, string $sourceRef): array
    {
        return self::official(static fn (string $from, string $to) => IbgeSidra::fetchSidra([['table' => ['table' => $table, 'variable' => $variable], 'from' => $from, 'to' => $to]], $sourceRef));
    }

    private static function ipea(string $series, ?int $decimals = null, bool $whenBehind = false): array
    {
        return self::complement(static fn (string $from, string $to) => Ipeadata::fetchIpeadata($series, $from, $to, ['decimals' => $decimals]), $whenBehind);
    }

    /**
     * CDI diário complementar nos dias úteis da SELIC apurada: cada dia vem do IPEADATA, do gravado ou da B3 (só o último dia útil,
     * convertido de % a.a.); para no primeiro dia útil sem valor, para não deixar buraco na série.
     */
    private static function cdiComplement(string $from, string $to): array
    {
        $days = self::orNull(static fn () => array_column(BcbSite::fetchSelicApurada($from, $to)['rows'], 'date')) ?? self::businessDays($from, $to);
        $ipeadata = self::orNull(static fn () => Ipeadata::fetchIpeadata('SGS366_CDI366', $from, $to));
        $b3 = self::orNull(static fn () => B3::fetchB3Cdi());
        $stored = self::loadValues('CDI_DIARIO', $from);
        if ($ipeadata === null && $b3 === null) {
            throw new SourceUnavailable('CDI');
        }
        $known = [];
        foreach ($stored as $r) {
            $known[$r['date']] = $r + ['sourceRef' => 'STORED'];
        }
        foreach ($ipeadata['rows'] ?? [] as $r) {
            $known[$r['date']] = $r;
        }
        if ($b3 !== null && ! isset($known[$b3['date']])) {
            $known[$b3['date']] = ['date' => $b3['date'], 'value' => $b3['value'], 'sourceRef' => 'B3:CDI'];
        }
        $rows = [];
        foreach ($days as $day) {
            $row = $known[$day] ?? null;
            if ($row === null) {
                break;
            }
            $rows[] = $row;
        }

        return [
            'rows' => $rows,
            'requestUrl' => $ipeadata['requestUrl'] ?? B3::B3_INDICATORS_URL,
            'payloadSha256' => SourceHttp::sha256(implode("\n", [$ipeadata['payloadSha256'] ?? '', $b3['body'] ?? '', implode(',', $days)])),
            'sourceRef' => 'IPEA:SGS366_CDI366',
        ];
    }

    /**
     * Dias úteis do mercado financeiro em [from, to]: sem fins de semana e feriados nacionais (Carnaval e Corpus Christi
     * inclusos; Consciência Negra só de 2024 em diante, Lei 14.759/2023). Serve às complementares quando o site do BCB não responde.
     *
     * @return list<string>
     */
    public static function businessDays(string $from, string $to): array
    {
        $holidays = [];
        for ($y = (int) substr($from, 0, 4); $y <= (int) substr($to, 0, 4); $y++) {
            foreach (CalendarDates::nationalHolidays($y) as $h) {
                if ($y >= 2024 || substr($h['date'], 5) !== '11-20') {
                    $holidays[$h['date']] = true;
                }
            }
        }
        $days = [];
        for ($d = $from; strcmp($d, $to) <= 0; $d = LocalDate::plusDays($d, 1)) {
            $weekday = (int) (new \DateTimeImmutable($d.' 00:00:00', new \DateTimeZone('UTC')))->format('N');
            if ($weekday <= 5 && ! isset($holidays[$d])) {
                $days[] = $d;
            }
        }

        return $days;
    }

    /**
     * SELIC diária complementar pelo IPEADATA (Over/Selic em % a.a., base 252, convertida para % a.d. com 6 casas como a SGS 11),
     * nos dias úteis do calendário; para no primeiro dia útil sem valor, para não deixar buraco na série.
     */
    private static function selicFromIpeadata(string $from, string $to): array
    {
        $source = Ipeadata::fetchIpeadata('GM366_TJOVER366', $from, $to);
        $annual = array_column($source['rows'], 'value', 'date');
        $rows = [];
        foreach (self::businessDays($from, $to) as $day) {
            if (! isset($annual[$day])) {
                break;
            }
            $rows[] = ['date' => $day, 'value' => B3::cdiDailyFromAnnual($annual[$day])];
        }

        return ['rows' => $rows] + $source;
    }

    private static function orNull(Closure $fn): mixed
    {
        try {
            return $fn();
        } catch (Throwable) {
            return null;
        }
    }

    /** Taxa Legal pela fórmula (Res. CMN 5.171/2024), com a SELIC diária e o IPCA-E já gravados. */
    private static function legalRateFromFormula(string $from, string $to): array
    {
        $months = [];
        for ($c = LocalDate::comp(LocalDate::maxDate($from, self::LEGAL_RATE_SGS_START)); $c <= LocalDate::comp($to); $c++) {
            $months[] = $c;
        }
        $values = self::legalRateByFormula($months);
        ksort($values);
        $rows = [];
        foreach ($values as $c => $v) {
            $rows[] = ['date' => LocalDate::compToDate($c), 'value' => $v->toFixed()];
        }

        return ['rows' => $rows, 'requestUrl' => '', 'payloadSha256' => SourceHttp::sha256((string) json_encode($rows, JSON_UNESCAPED_SLASHES)), 'sourceRef' => 'DERIVED'];
    }

    /** Fontes de cada série automática, na ordem de tentativa: a oficial, a alternativa oficial e as complementares. @return array<string, list<array{fn: Closure, complementary: bool}>> */
    private static function fetchers(): array
    {
        return self::$fetchers ??= [
            'IPCA' => [self::sidra(1737, 63, 'SIDRA:1737/v63'), self::sgs(433), self::ipea('PRECOS12_IPCAG12')],
            'INPC' => [self::sidra(1736, 44, 'SIDRA:1736/v44'), self::sgs(188), self::ipea('PRECOS12_INPCBR12')],
            'IPCA_15' => [
                self::official(static fn (string $from, string $to) => IbgeSidra::fetchSidra([
                    ['table' => ['table' => 3065, 'variable' => 355], 'from' => $from, 'to' => LocalDate::minDate($to, LocalDate::plusDays(self::IPCA_15_T7062_START, -1))],
                    ['table' => ['table' => 7062, 'variable' => 355, 'classification' => 'c315/7169'], 'from' => LocalDate::maxDate($from, self::IPCA_15_T7062_START), 'to' => $to],
                ], 'SIDRA:7062/v355/c315/7169')),
                self::sgs(7478),
                self::ipea('PRECOS12_IPCA15G12'),
            ],
            'IGP_M' => [self::sgs(189), self::ipea('IGP12_IGPMG12')],
            'IGP_DI' => [self::sgs(190), self::ipea('IGP12_IGPDIG12')],
            'IPA_DI' => [self::sgs(225), self::ipea('IGP12_IPADIG12')],
            'IPC_DI' => [self::sgs(191), self::ipea('IGP12_IPCG12')],
            // A SGS 193 chega a ficar mais de um mês atrás da FIPE; o IPEADATA, que republica a FIPE, entra com os meses novos
            'IPC_FIPE' => [self::sgs(193), self::ipea('FIPE12_FIPE0001', 2, whenBehind: true)],
            'CDI_DIARIO' => [self::sgs(12, true), self::complement(static fn (string $from, string $to) => self::cdiComplement($from, $to))],
            'SELIC_DIARIA' => [
                self::sgs(11, true),
                self::complement(static fn (string $from, string $to) => BcbSite::fetchSelicApurada($from, $to)),
                self::complement(static fn (string $from, string $to) => self::selicFromIpeadata($from, $to)),
            ],
            'SELIC_META' => [self::sgs(432, true), self::complement(static fn (string $from, string $to) => BcbSite::fetchCopomTargets($from, $to))],
            'TAXA_LEGAL' => [
                self::official(static fn (string $from, string $to) => BcbSgs::fetchSgs(29543, LocalDate::maxDate($from, self::LEGAL_RATE_SGS_START), $to, ['daily' => false])),
                self::complement(static fn (string $from, string $to) => self::legalRateFromFormula($from, $to)),
            ],
        ];
    }

    /** @param list<string> $list */
    private static function latest(array $list): ?string
    {
        if ($list === []) {
            return null;
        }
        usort($list, 'strcmp');

        return $list[count($list) - 1];
    }

    /** Valores gravados de uma série em [from, toExclusive), em ordem de data. @return list<array{date: string, value: string}> */
    private static function loadValues(string $code, ?string $from, ?string $toExclusive = null): array
    {
        $sql = 'select to_char("refDate", \'YYYY-MM-DD\') as date, "value" as value from "MonetaryIndexValue" where "indexCode" = ?';
        $bindings = [$code];
        if ($from !== null) {
            $sql .= ' and "refDate" >= ?::date';
            $bindings[] = $from;
        }
        if ($toExclusive !== null) {
            $sql .= ' and "refDate" < ?::date';
            $bindings[] = $toExclusive;
        }

        return array_map(static fn ($r) => ['date' => $r->date, 'value' => $r->value], Db::admin()->select($sql.' order by "refDate" asc', $bindings));
    }

    private static function lastStoredDate(string $code): ?string
    {
        return Db::admin()->selectOne('select to_char(max("refDate"), \'YYYY-MM-DD\') as d from "MonetaryIndexValue" where "indexCode" = ?', [$code])->d;
    }

    /** Compara as linhas novas com as gravadas: valor igual (como número) = sem alteração. @return array{inserted: list<array<string, string>>, revised: list<array<string, string>>} */
    private static function diffRows(array $stored, array $rows): array
    {
        $current = [];
        foreach ($stored as $r) {
            $current[$r['date']] = $r['value'];
        }
        $diff = ['inserted' => [], 'revised' => []];
        foreach ($rows as $row) {
            $old = $current[$row['date']] ?? null;
            if ($old === null) {
                $diff['inserted'][] = $row;
            } elseif (! Dec::of($old)->eq(Dec::of($row['value']))) {
                $diff['revised'][] = $row + ['oldValue' => $old];
            }
        }

        return $diff;
    }

    private static function hasChanges(array $d): bool
    {
        return $d['inserted'] !== [] || $d['revised'] !== [];
    }

    private static function minRevised(array $d): string
    {
        $m = $d['revised'][0]['date'];
        foreach ($d['revised'] as $r) {
            $m = LocalDate::minDate($m, $r['date']);
        }

        return $m;
    }

    /**
     * Menor data que muda resultados já calculados: as revisões e as inserções com data até a cobertura anterior.
     * Sem cobertura anterior (1ª carga), só as revisões.
     *
     * @param  array{inserted: list<array<string, string>>, revised: list<array<string, string>>}  $diff
     */
    public static function staleFromDate(array $diff, ?string $coveredBefore): ?string
    {
        $dates = array_column($diff['revised'], 'date');
        if ($coveredBefore !== null) {
            foreach ($diff['inserted'] as $r) {
                if (strcmp($r['date'], $coveredBefore) <= 0) {
                    $dates[] = $r['date'];
                }
            }
        }
        if ($dates === []) {
            return null;
        }
        $m = $dates[0];
        foreach ($dates as $d) {
            $m = LocalDate::minDate($m, $d);
        }

        return $m;
    }

    /** Último dia coberto: mensal = fim do mês da última competência; diária = último dia publicado. */
    private static function coverageOf(string $periodicity, string $lastDate, string $today): string
    {
        if ($periodicity === 'MONTHLY') {
            return LocalDate::lastOfMonth($lastDate);
        }
        if ($periodicity === 'DAILY') {
            return Derive::dailyCoveredThrough($lastDate, $today);
        }

        return LocalDate::minDate($today, $lastDate); // EVENT (meta SELIC)
    }

    /** Grava o diff (inserções, revisões e histórico), incrementa `seriesVersion` e atualiza `coveredThrough`. Sem diff, só a cobertura. */
    private static function applyDiff(string $code, array $diff, ?string $jobId, ?string $coveredThrough): void
    {
        $now = Carbon::now();
        if ($diff['inserted'] !== []) {
            MonetaryIndexValue::insertRows(array_map(static fn ($r) => [
                'indexCode' => $code,
                'refDate' => $r['date'],
                'value' => $r['value'],
                'sourceRef' => $r['sourceRef'],
                'fetchedAt' => $now,
            ], $diff['inserted']), 'admin');
        }
        $fetchedAt = Dates::dbTimestamp($now);
        foreach ($diff['revised'] as $r) {
            MonetaryIndexValue::admin()->where('indexCode', $code)->where('refDate', $r['date'])->update(['value' => $r['value'], 'sourceRef' => $r['sourceRef'], 'fetchedAt' => $fetchedAt]);
        }
        $changes = ['seriesVersion' => Database::raw('"seriesVersion" + 1')];
        if ($coveredThrough !== null) {
            $changes['coveredThrough'] = $coveredThrough;
        }
        MonetaryIndex::admin()->where('code', $code)->update($changes);
        $seriesVersion = (int) Db::admin()->selectOne('select "seriesVersion" as v from "MonetaryIndex" where code = ?', [$code])->v;

        $history = [];
        foreach ($diff['inserted'] as $r) {
            $history[] = [$r, null];
        }
        foreach ($diff['revised'] as $r) {
            $history[] = [$r, $r['oldValue']];
        }
        if ($history !== []) {
            MonetaryIndexValueHistory::insertRows(array_map(static fn ($h) => [
                'indexCode' => $code,
                'refDate' => $h[0]['date'],
                'oldValue' => $h[1],
                'newValue' => $h[0]['value'],
                'seriesVersion' => $seriesVersion,
                'syncJobId' => $jobId,
            ], $history), 'admin');
        }
    }

    /** Plausibilidade dos valores recebidos; violação → job FAILED, nada é gravado. @param list<array<string, string>> $rows */
    private static function validateRows(string $code, string $periodicity, array $rows): void
    {
        $invalid = static fn () => new SeriesInvalid('Dados recebidos com valores fora do esperado.');
        foreach ($rows as $r) {
            $v = Dec::of($r['value']);
            if ($periodicity === 'MONTHLY' && substr($r['date'], 8) !== '01') {
                throw $invalid();
            }
            if (in_array($code, self::PRICE_SERIES, true) && strcmp($r['date'], '1994-08-01') >= 0 && $v->abs()->gt(30)) {
                throw $invalid();
            }
            if ($code === 'CDI_DIARIO' || $code === 'SELIC_DIARIA') {
                if ($v->isNeg() || (strcmp($r['date'], '1994-07-01') >= 0 && $v->gte(1))) {
                    throw $invalid();
                }
            }
            if ($code === 'TAXA_LEGAL') {
                $decimals = strlen(explode('.', $r['value'])[1] ?? '');
                if ($v->isNeg() || $v->gte(10) || $decimals > 6) {
                    throw $invalid();
                }
            }
            if ($code === 'SELIC_META' && ($v->lte(0) || $v->gte(100))) {
                throw $invalid();
            }
        }
    }

    /** Continuidade das mensais: sem competências faltando entre a primeira e a última gravadas. @param iterable<string> $dates */
    private static function assertContinuous(iterable $dates): void
    {
        $comps = [];
        foreach ($dates as $d) {
            $comps[LocalDate::comp($d)] = true;
        }
        $keys = array_keys($comps);
        sort($keys);
        for ($i = 1; $i < count($keys); $i++) {
            if ($keys[$i] !== $keys[$i - 1] + 1) {
                throw new SeriesInvalid('Dados recebidos com meses faltando.');
            }
        }
    }

    /**
     * Primária e, se falhar ou trouxer dados inválidos (`accept` lança), as alternativas, em ordem. As complementares só entram numa série já carregada.
     * Se a oficial responder sem nada depois de `covered`, as complementares `whenBehind` são consultadas e, se trouxerem datas
     * depois da cobertura e da oficial, entram no lugar dela (só com as datas novas; `behind` marca o caso na nota do job).
     *
     * @param  Closure(array<string, mixed>): list<array<string, string>>  $accept
     * @return array{payload: array<string, mixed>, rows: list<array<string, string>>, fallback: bool, complementary: bool, behind: bool}
     */
    private static function fetchWithFallback(string $code, string $from, string $to, ?string $covered, Closure $accept): array
    {
        $loaded = $covered !== null;
        $fetchers = array_values(array_filter(self::fetchers()[$code] ?? [], static fn ($f) => $loaded || ! $f['complementary']));
        $firstError = null;
        foreach ($fetchers as $i => $fetcher) {
            try {
                $payload = ($fetcher['fn'])($from, $to);
                $result = ['payload' => $payload, 'rows' => $accept($payload), 'fallback' => $i > 0, 'complementary' => $fetcher['complementary'], 'behind' => false];
            } catch (Throwable $error) {
                $firstError ??= $error;

                continue;
            }

            return $fetcher['complementary'] ? $result : (self::newerComplement($fetchers, $i, $from, $to, $covered, $result, $accept) ?? $result);
        }
        throw $firstError ?? new SourceUnavailable($code);
    }

    /** Complementar `whenBehind` com datas depois da cobertura e da oficial; null se a oficial está em dia ou nenhuma tem mais. */
    private static function newerComplement(array $fetchers, int $official, string $from, string $to, ?string $covered, array $result, Closure $accept): ?array
    {
        if ($covered === null) {
            return null;
        }
        $last = self::latest(array_values(array_filter([$covered, $result['rows'] === [] ? null : $result['rows'][count($result['rows']) - 1]['date']])));
        if (strcmp($last, $covered) > 0) {
            return null;
        }
        foreach (array_slice($fetchers, $official + 1, null, true) as $j => $fetcher) {
            if (! $fetcher['complementary'] || ! ($fetcher['whenBehind'] ?? false)) {
                continue;
            }
            try {
                $payload = ($fetcher['fn'])($from, $to);
                $rows = $accept($payload);
            } catch (Throwable) {
                continue;
            }
            if ($rows !== [] && strcmp($rows[count($rows) - 1]['date'], $last) > 0) {
                return ['payload' => $payload, 'rows' => $rows, 'fallback' => true, 'complementary' => true, 'behind' => true];
            }
        }

        return null;
    }

    /** Fonte complementar: só as datas depois da cobertura anterior, sem revisões. */
    private static function onlyNewDates(array $diff, ?string $coveredBefore): array
    {
        return [
            'inserted' => array_values(array_filter($diff['inserted'], static fn ($r) => $coveredBefore === null || strcmp($r['date'], $coveredBefore) > 0)),
            'revised' => [],
        ];
    }

    /** Nome da fonte alternativa na nota do job. */
    private static function sourceLabel(string $sourceRef): string
    {
        if (str_starts_with($sourceRef, 'SGS:')) {
            return 'SGS do Banco Central';
        }
        if (str_starts_with($sourceRef, 'IPEA:')) {
            return 'IPEADATA';
        }
        if ($sourceRef === 'B3:CDI') {
            return 'B3';
        }
        if ($sourceRef === 'BCB:SELIC_APURADA') {
            return 'SELIC apurada do Banco Central';
        }
        if ($sourceRef === 'BCB:COPOM') {
            return 'histórico do Copom no site do Banco Central';
        }
        if ($sourceRef === 'DERIVED') {
            return 'fórmula da Res. CMN 5.171/2024';
        }

        return $sourceRef;
    }

    /** Frase curta em português para o painel, nunca a mensagem técnica. */
    private static function jobErrorMessage(Throwable $error): string
    {
        // Com o worker encerrando, as consultas param no meio e parecem falha da fonte.
        if (CalculationRuntime::routineSignal()?->aborted) {
            return self::INTERRUPTED_MESSAGE;
        }
        if ($error instanceof SeriesInvalid) {
            return $error->getMessage();
        }
        if ($error instanceof SourceUnavailable) {
            return 'A fonte oficial está fora do ar ou não respondeu.';
        }
        if ($error instanceof SourceRejected) {
            return 'A fonte oficial recusou a consulta.';
        }
        if ($error instanceof JsonException) {
            return 'A fonte oficial respondeu em formato inesperado.';
        }

        return 'Falha inesperada ao atualizar a série.';
    }

    // ---------- Derivações ----------

    private static function coverageOfCode(string $code): ?string
    {
        $idx = MonetaryIndex::admin()->where('code', $code)->first(['code', 'coveredThrough']);

        return $idx?->coveredThrough ? Dates::dbDateToKey($idx->coveredThrough) : null;
    }

    /**
     * Taxa Legal pela fórmula dos meses pedidos: exige a SELIC diária cobrindo o mês anterior inteiro e o IPCA-E do mês anterior. Meses sem dados completos ficam fora.
     *
     * @param  list<int>  $months
     * @return array<int, Dec>
     */
    private static function legalRateByFormula(array $months): array
    {
        $out = [];
        if ($months === []) {
            return $out;
        }
        $first = min($months);
        $last = max($months);
        $selicCovered = self::coverageOfCode('SELIC_DIARIA');
        if ($selicCovered === null) {
            return $out;
        }
        $selic = self::loadValues('SELIC_DIARIA', LocalDate::compToDate($first - 1), LocalDate::compToDate($last));
        $ipcaE = [];
        foreach (self::loadValues('IPCA_E', LocalDate::compToDate($first - 1), LocalDate::compToDate($last)) as $r) {
            $ipcaE[LocalDate::comp($r['date'])] = $r['value'];
        }
        $selicByMonth = [];
        foreach ($selic as $r) {
            $selicByMonth[LocalDate::comp($r['date'])][] = Dec::of($r['value']);
        }
        foreach ($months as $m) {
            $prev = $m - 1;
            $days = $selicByMonth[$prev] ?? null;
            $ipca = $ipcaE[$prev] ?? null;
            if ($days === null || $days === [] || $ipca === null) {
                continue;
            }
            if (strcmp($selicCovered, LocalDate::lastOfMonth(LocalDate::compToDate($prev))) < 0) {
                continue;
            }
            $out[$m] = Derive::legalRatePct($days, Dec::of($ipca));
        }

        return $out;
    }

    /** Recalcula a parte derivada de `code` a partir do mês de `from`. @return array{diff: array, lastDate: ?string} */
    private static function recomputeDerived(string $code, string $from): array
    {
        $empty = ['diff' => ['inserted' => [], 'revised' => []], 'lastDate' => null];
        $startMonth = LocalDate::firstOfMonth($from);
        if ($code === 'IPCA_E') {
            // IPCA_E(m) = IPCA_15(m) a partir de 05/2000
            $start = LocalDate::maxDate(self::IPCA_E_DERIVED_START, $startMonth);
            $rows = array_map(static fn ($r) => $r + ['sourceRef' => 'DERIVED'], self::loadValues('IPCA_15', $start));
            $stored = self::loadValues('IPCA_E', $start);

            return ['diff' => self::diffRows($stored, $rows), 'lastDate' => $rows === [] ? null : $rows[count($rows) - 1]['date']];
        }
        if ($code === 'CDI_MENSAL') {
            // Produto mensal do CDI diário, somente para meses completos (cobertura ≥ fim do mês)
            $idx = MonetaryIndex::admin()->where('code', $code)->firstOrFail(['code', 'firstDate']);
            $start = LocalDate::maxDate(Dates::dbDateToKey($idx->firstDate), $startMonth);
            $covered = self::coverageOfCode('CDI_DIARIO');
            if ($covered === null) {
                return $empty;
            }
            $byMonth = [];
            foreach (self::loadValues('CDI_DIARIO', $start) as $r) {
                $byMonth[LocalDate::comp($r['date'])][] = Dec::of($r['value']);
            }
            ksort($byMonth);
            $rows = [];
            foreach ($byMonth as $c => $days) {
                if (strcmp(LocalDate::lastOfMonth(LocalDate::compToDate($c)), $covered) > 0) {
                    continue;
                }
                $rows[] = ['date' => LocalDate::compToDate($c), 'value' => Derive::cdiMonthlyPct($days)->toFixed(), 'sourceRef' => 'DERIVED'];
            }
            $stored = self::loadValues('CDI_MENSAL', $start);

            return ['diff' => self::diffRows($stored, $rows), 'lastDate' => $rows === [] ? null : $rows[count($rows) - 1]['date']];
        }
        if ($code === 'TAXA_LEGAL') {
            // Retroativa de 03/1995 a 07/2024 (Tema 1368); de 08/2024 em diante vale a SGS 29543
            $start = LocalDate::maxDate(self::LEGAL_RATE_RETRO_START, $startMonth);
            $months = [];
            for ($c = LocalDate::comp($start); $c < LocalDate::comp(self::LEGAL_RATE_SGS_START); $c++) {
                $months[] = $c;
            }
            $values = self::legalRateByFormula($months);
            ksort($values);
            $rows = [];
            foreach ($values as $c => $v) {
                $rows[] = ['date' => LocalDate::compToDate($c), 'value' => $v->toFixed(), 'sourceRef' => 'DERIVED'];
            }
            $stored = self::loadValues('TAXA_LEGAL', $start, self::LEGAL_RATE_SGS_START);

            return ['diff' => self::diffRows($stored, $rows), 'lastDate' => $rows === [] ? null : $rows[count($rows) - 1]['date']];
        }

        return $empty;
    }

    /** Dependentes transitivos de `code`, em ordem topológica (IPCA_15 → IPCA_E → TAXA_LEGAL). @return list<string> */
    private static function dependentsOf(string $code): array
    {
        $edges = MonetaryIndexDependency::admin()->get(['indexCode', 'dependsOn'])
            ->map(static fn ($e) => ['indexCode' => $e->indexCode, 'dependsOn' => $e->dependsOn])->all();
        $closure = [];
        $queue = [$code];
        while ($queue !== []) {
            $current = array_shift($queue);
            foreach ($edges as $e) {
                if ($e['dependsOn'] === $current && ! isset($closure[$e['indexCode']])) {
                    $closure[$e['indexCode']] = true;
                    $queue[] = $e['indexCode'];
                }
            }
        }
        $ordered = [];
        $placed = [$code => true];
        while (count($ordered) < count($closure)) {
            $next = null;
            foreach (array_keys($closure) as $c) {
                if (isset($placed[$c])) {
                    continue;
                }
                $ready = true;
                foreach ($edges as $e) {
                    if ($e['indexCode'] === $c && isset($closure[$e['dependsOn']]) && ! isset($placed[$e['dependsOn']])) {
                        $ready = false;
                        break;
                    }
                }
                if ($ready) {
                    $next = $c;
                    break;
                }
            }
            if ($next === null) {
                break; // ciclo (não existe nas sementes)
            }
            $ordered[] = $next;
            $placed[$next] = true;
        }

        return $ordered;
    }

    /** Dependentes de `code` que também têm conector próprio, em ordem topológica. @return list<string> */
    public static function syncableDependents(string $code): array
    {
        return array_values(array_filter(self::dependentsOf($code), static fn ($c) => in_array($c, self::SYNCABLE_CODES, true)));
    }

    /** Recalcula e grava os dependentes de `code` (mesma transação) e marca STALE nas revisões. */
    private static function updateDependents(string $code, string $from, ?string $jobId): void
    {
        foreach (self::dependentsOf($code) as $dep) {
            $derived = self::recomputeDerived($dep, $from);
            if (! self::hasChanges($derived['diff'])) {
                continue;
            }
            $last = self::latest(array_values(array_filter([self::lastStoredDate($dep), $derived['lastDate']])));
            self::applyDiff($dep, $derived['diff'], $jobId, $last !== null ? LocalDate::lastOfMonth($last) : null);
            if ($derived['diff']['revised'] !== []) {
                Stale::markStale($dep, self::minRevised($derived['diff']));
            }
        }
    }

    // ---------- Jobs ----------

    private static function finishJob(string $jobId, string $status, array $counts, ?string $error): void
    {
        IndexSyncJob::admin()->where('id', $jobId)->update([
            'status' => $status,
            'finishedAt' => Dates::dbTimestamp(Carbon::now()),
            'rowsInserted' => $counts['inserted'],
            'rowsRevised' => $counts['revised'],
            'error' => $error,
        ]);
    }

    private static function finishFailed(string $jobId, Throwable $error): void
    {
        try {
            self::finishJob($jobId, 'FAILED', ['inserted' => 0, 'revised' => 0], self::jobErrorMessage($error));
        } catch (Throwable) {
        }
    }

    private static function statusOf(array $diff): string
    {
        return $diff['revised'] !== [] ? 'REVISED' : ($diff['inserted'] !== [] ? 'UPDATED' : 'NO_CHANGE');
    }

    /** Sincroniza uma série automática. Devolve false se o job falhou; a série continua com a última versão válida. */
    public static function syncSeries(string $code, string $trigger): bool
    {
        $idx = MonetaryIndex::admin()->find($code);
        if ($idx === null || ! isset(self::fetchers()[$code])) {
            return true;
        }
        $job = CalculationRuntime::routineWrite(static fn () => IndexSyncJob::admin()->create(['indexCode' => $code, 'trigger' => $trigger, 'status' => 'RUNNING']));
        try {
            $today = Dates::todayKey(Dates::APP_TIMEZONE);
            $firstDate = Dates::dbDateToKey($idx->firstDate);
            $covered = $idx->coveredThrough ? Dates::dbDateToKey($idx->coveredThrough) : null;
            $from = $covered !== null ? LocalDate::maxDate($firstDate, LocalDate::plusDays($covered, -$idx->revisionWindowDays)) : $firstDate;
            $periodicity = $idx->periodicity;
            // Mensais (exceto a Taxa Legal, completada pela retroativa na transação): a fonte que deixar
            // meses faltando em relação ao que está gravado é recusada e a alternativa é tentada.
            $storedDates = $periodicity === 'MONTHLY' && $code !== 'TAXA_LEGAL' ? array_column(self::loadValues($code, null), 'date') : null;
            // Descarta datas futuras (nunca usa projeções) e anteriores ao início da série
            $minDateAllowed = $code === 'TAXA_LEGAL' ? self::LEGAL_RATE_SGS_START : $from;
            $fetched = self::fetchWithFallback($code, $from, $today, $covered, static function (array $source) use ($minDateAllowed, $today, $code, $periodicity, $storedDates, $covered) {
                $accepted = [];
                foreach ($source['rows'] as $r) {
                    if (strcmp($r['date'], $minDateAllowed) >= 0 && strcmp($r['date'], $today) <= 0) {
                        $accepted[] = ['date' => $r['date'], 'value' => $r['value'], 'sourceRef' => $r['sourceRef'] ?? $source['sourceRef']];
                    }
                }
                // Carga inicial sem nenhum valor (ex.: `[]` ou 404 em todas as janelas): não é "sem alteração". A alternativa
                // é tentada e, se todas vierem vazias, o job falha; assim o backfill espera 10 min em vez de repetir a cada minuto.
                if ($covered === null && $accepted === []) {
                    throw new SeriesInvalid('A fonte não devolveu valores da série.');
                }
                usort($accepted, static fn ($a, $b) => strcmp($a['date'], $b['date']));
                self::validateRows($code, $periodicity, $accepted);
                if ($storedDates !== null) {
                    self::assertContinuous([...$storedDates, ...array_column($accepted, 'date')]);
                }

                return $accepted;
            });
            $payload = $fetched['payload'];
            $rows = $fetched['rows'];
            IndexSyncJob::admin()->where('id', $job->id)->update([
                'requestUrl' => Js::truthy($payload['requestUrl']) ? $payload['requestUrl'] : null,
                'payloadSha256' => $payload['payloadSha256'],
            ]);

            $outcome = Db::adminTx(static function () use ($code, $from, $today, $firstDate, $covered, $periodicity, $rows, $payload, $job, $fetched) {
                CalculationRuntime::assertRoutineOwnership();
                // TAXA_LEGAL também é derivada: a parte retroativa (até 07/2024) é recalculada antes
                $retro = null;
                if ($code === 'TAXA_LEGAL') {
                    $derived = self::recomputeDerived($code, $from);
                    if (self::hasChanges($derived['diff'])) {
                        $last = self::latest(array_values(array_filter([self::lastStoredDate($code), $derived['lastDate']])));
                        self::applyDiff($code, $derived['diff'], $job->id, LocalDate::lastOfMonth($last));
                        if ($derived['diff']['revised'] !== []) {
                            Stale::markStale($code, self::minRevised($derived['diff']));
                        }
                        $retro = $derived['diff'];
                    }
                }
                $coveredNow = $retro !== null ? self::coverageOfCode($code) : $covered;
                $firstDateUpdate = null;
                if ($periodicity === 'EVENT') {
                    // SGS 432: grava só as datas em que a meta muda; o 1º dia compara com a meta vigente na véspera
                    $before = MonetaryIndexValue::admin()->where('indexCode', $code)->where('refDate', '<', $from)->orderByDesc('refDate')->first(['value']);
                    $previous = $before?->value;
                    $changes = [];
                    foreach ($rows as $r) {
                        if ($previous === null || ! Dec::of($previous)->eq(Dec::of($r['value']))) {
                            $changes[] = $r;
                        }
                        $previous = $r['value'];
                    }
                    // Preserva mudanças anteriores que o SGS 432 deixar de devolver.
                    $diff = self::diffRows(self::loadValues($code, $from), $changes);
                    // A cobertura não recua: se a complementar (Copom) já cobriu até hoje e a SGS 432 ainda vai até ontem, fica a maior.
                    $lastDate = self::latest(array_values(array_filter([$coveredNow, $rows === [] ? null : $rows[count($rows) - 1]['date']])));
                } elseif ($periodicity === 'MONTHLY') {
                    $stored = self::loadValues($code, null);
                    $threshold = $code === 'TAXA_LEGAL' ? self::LEGAL_RATE_SGS_START : $from;
                    $storedFrom = array_values(array_filter($stored, static fn ($r) => strcmp($r['date'], $threshold) >= 0));
                    $diff = self::diffRows($storedFrom, $rows);
                    $dates = array_values(array_unique([...array_column($stored, 'date'), ...array_column($rows, 'date')]));
                    self::assertContinuous($dates);
                    usort($dates, 'strcmp');
                    $lastDate = $dates === [] ? null : $dates[count($dates) - 1];
                    // Se a fonte começa depois do início cadastrado, a série passa a começar na
                    // primeira competência publicada (evita INDEX_GAP permanente). A Taxa Legal tem a retroativa.
                    $firstStored = $dates[0] ?? null;
                    if ($stored === [] && $firstStored !== null && strcmp($firstStored, $firstDate) > 0 && $code !== 'TAXA_LEGAL') {
                        $firstDateUpdate = $firstStored;
                    }
                } else {
                    $diff = self::diffRows(self::loadValues($code, $from), $rows);
                    $stored = self::lastStoredDate($code);
                    $lastDate = self::latest(array_values(array_filter([$stored, $rows === [] ? null : $rows[count($rows) - 1]['date']])));
                }
                if ($fetched['complementary']) {
                    $diff = self::onlyNewDates($diff, $coveredNow);
                }
                // Fontes das linhas novas (o CDI complementar junta IPEADATA e B3)
                $newRefs = array_values(array_unique(array_column($diff['inserted'], 'sourceRef')));

                $newCoverage = $lastDate !== null ? self::coverageOf($periodicity, $lastDate, $today) : $coveredNow;
                $coverageChanged = $newCoverage !== null && $newCoverage !== $coveredNow;
                if ($firstDateUpdate !== null) {
                    MonetaryIndex::admin()->where('code', $code)->update(['firstDate' => $firstDateUpdate]);
                }
                if (self::hasChanges($diff) || $coverageChanged) {
                    self::applyDiff($code, $diff, $job->id, $newCoverage);
                    $staleFrom = self::staleFromDate($diff, $coveredNow);
                    if ($staleFrom !== null) {
                        Stale::markStale($code, $staleFrom);
                    }
                    self::updateDependents($code, $from, $job->id);
                }
                if ($retro !== null) {
                    array_push($diff['inserted'], ...$retro['inserted']);
                    array_push($diff['revised'], ...$retro['revised']);
                }

                // Conferência da Taxa Legal do Banco Central com a fórmula (diferença > 10⁻⁶ p.p.)
                $note = null;
                if ($fetched['fallback']) {
                    $note = ($fetched['behind'] ? 'Fonte principal atrasada' : 'Fonte principal com problema').'; dados obtidos de: '
                        .implode(' e ', array_map(self::sourceLabel(...), $newRefs !== [] ? $newRefs : [$payload['sourceRef']]))
                        .($fetched['complementary'] ? ' (só datas novas; revisões aguardam a fonte oficial)' : '')
                        .'.';
                }
                if ($code === 'TAXA_LEGAL' && $rows !== []) {
                    $formula = self::legalRateByFormula(array_map(static fn ($r) => LocalDate::comp($r['date']), $rows));
                    $different = [];
                    foreach ($rows as $r) {
                        $f = $formula[LocalDate::comp($r['date'])] ?? null;
                        if ($f !== null && Dec::of($r['value'])->sub($f)->abs()->gt('0.000001')) {
                            $different[] = Format::formatMonth($r['date']);
                        }
                    }
                    if ($different !== []) {
                        $note = 'Taxa Legal do Banco Central diferente da fórmula em '.implode(', ', $different).'.';
                    }
                }

                return ['diff' => $diff, 'note' => $note];
            });

            $diff = $outcome['diff'];
            self::finishJob($job->id, self::statusOf($diff), ['inserted' => count($diff['inserted']), 'revised' => count($diff['revised'])], $outcome['note']);

            return true;
        } catch (Throwable $error) {
            if (! ($error instanceof SeriesInvalid) && ! ($error instanceof SourceUnavailable)) {
                CalculationRuntime::logServerFailure('calc/sync:732', $error);
            }
            self::finishFailed($job->id, $error);

            return false;
        }
    }

    /**
     * Carga única do IPCA-E de 01/1992 a 04/2000 pela SGS 10764, seguida do recálculo dos dependentes (Taxa Legal retroativa). Devolve false se falhou.
     *
     * @param  Closure(): array<string, mixed>  $payload
     * @param  array{from: string, toExclusive: string}  $range
     */
    public static function loadSeedSeries(string $code, Closure $payload, array $range): bool
    {
        $job = CalculationRuntime::routineWrite(static fn () => IndexSyncJob::admin()->create(['indexCode' => $code, 'trigger' => 'BACKFILL', 'status' => 'RUNNING']));
        try {
            $result = $payload();
            IndexSyncJob::admin()->where('id', $job->id)->update(['requestUrl' => $result['requestUrl'], 'payloadSha256' => $result['payloadSha256']]);
            $rows = [];
            foreach ($result['rows'] as $r) {
                if (strcmp($r['date'], $range['from']) >= 0 && strcmp($r['date'], $range['toExclusive']) < 0) {
                    $rows[] = ['date' => $r['date'], 'value' => $r['value'], 'sourceRef' => $result['sourceRef']];
                }
            }
            usort($rows, static fn ($a, $b) => strcmp($a['date'], $b['date']));
            self::validateRows($code, 'MONTHLY', $rows);
            $expected = LocalDate::comp($range['toExclusive']) - LocalDate::comp($range['from']);
            if (count($rows) !== $expected || ($rows[0]['date'] ?? null) !== $range['from']) {
                throw new SeriesInvalid('Dados recebidos com meses faltando.');
            }
            self::assertContinuous(array_column($rows, 'date'));

            $diff = Db::adminTx(static function () use ($code, $range, $rows, $job) {
                CalculationRuntime::assertRoutineOwnership();
                $stored = self::loadValues($code, $range['from'], $range['toExclusive']);
                $d = self::diffRows($stored, $rows);
                if (self::hasChanges($d)) {
                    $all = self::loadValues($code, null);
                    self::assertContinuous([...array_column($all, 'date'), ...array_column($rows, 'date')]);
                    $last = self::latest(array_values(array_filter([$all === [] ? null : $all[count($all) - 1]['date'], $rows === [] ? null : $rows[count($rows) - 1]['date']])));
                    self::applyDiff($code, $d, $job->id, LocalDate::lastOfMonth($last));
                    if ($d['revised'] !== []) {
                        Stale::markStale($code, self::minRevised($d));
                    }
                    self::updateDependents($code, $range['from'], $job->id);
                }

                return $d;
            });
            self::finishJob($job->id, self::statusOf($diff), ['inserted' => count($diff['inserted']), 'revised' => count($diff['revised'])], null);

            return true;
        } catch (Throwable $error) {
            if (! ($error instanceof SeriesInvalid) && ! ($error instanceof SourceUnavailable)) {
                CalculationRuntime::logServerFailure('calc/sync:811', $error);
            }
            self::finishFailed($job->id, $error);

            return false;
        }
    }

    /**
     * Cadastro manual de um mês do IPC-FIPE: o mês precisa ser o seguinte ao último gravado. Grava com `sourceRef = 'MANUAL'`.
     * Com a série ainda vazia, recusa (`lastCompetence` nulo): a competência manual daria cobertura à série e a carga
     * histórica (a partir de 02/1939) nunca rodaria, deixando a série com meses faltando.
     *
     * @return array{ok: bool, lastCompetence?: ?string}
     */
    public static function addManualIpcFipe(string $competence, string $value): array
    {
        return Db::adminTx(static function () use ($competence, $value) {
            $last = self::lastStoredDate('IPC_FIPE');
            if ($last === null || LocalDate::comp($competence) !== LocalDate::comp($last) + 1) {
                return ['ok' => false, 'lastCompetence' => $last];
            }
            self::applyDiff('IPC_FIPE', ['inserted' => [['date' => $competence, 'value' => $value, 'sourceRef' => 'MANUAL']], 'revised' => []], null, LocalDate::lastOfMonth($competence));

            return ['ok' => true];
        });
    }
}
