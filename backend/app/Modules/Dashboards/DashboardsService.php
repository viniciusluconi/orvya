<?php

namespace App\Modules\Dashboards;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Core\Support\MatterAccess;
use App\Models\Activity;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Team;
use App\Modules\Activities\ActivityUtils;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/** Indicadores: agregados do escritório, por responsável e pessoais (dashboards.service.ts). */
class DashboardsService
{
    public const DASHBOARD_PERIODS = ['week', 'month', 'next30', 'last30', 'last90', 'year'];

    private const TYPES = ['TASK', 'EVENT', 'DEADLINE', 'HEARING'];

    /** America/Sao_Paulo (UTC-3 fixo); as colunas timestamp guardam UTC e os agrupamentos SQL convertem para Brasília. */
    private const OFFSET = 3 * 3600000;

    private const DAY = 86400000;

    private const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

    /** Início do dia (00:00 de Brasília) como instante UTC, em milissegundos. */
    private static function spDayStartMs(?int $ms = null): int
    {
        $ms ??= Js::now();

        return (int) floor(($ms - self::OFFSET) / self::DAY) * self::DAY + self::OFFSET;
    }

    private static function spIso(int $ms): string
    {
        return gmdate('Y-m-d', (int) floor(($ms - self::OFFSET) / 1000));
    }

    private static function isoToDate(string $iso): Carbon
    {
        return ActivityUtils::pureDate($iso);
    }

    private static function at(int $ms): Carbon
    {
        return Carbon::createFromTimestampMsUTC($ms);
    }

    /** Dados UTC de `new Date(ms - OFFSET)`: [ano, mês 0-11, dia da semana]. */
    private static function local(int $todayMs): array
    {
        $seconds = (int) floor(($todayMs - self::OFFSET) / 1000);

        return [(int) gmdate('Y', $seconds), (int) gmdate('n', $seconds) - 1, (int) gmdate('w', $seconds)];
    }

    private static function monthStart(int $year, int $month): int
    {
        return gmmktime(0, 0, 0, $month + 1, 1, $year) * 1000 + self::OFFSET;
    }

    /** `key` (AAAA-MM) e `label` (mes/AA) de um mês relativo; `$month` aceita valores fora de 0-11. @return array{0: string, 1: string} */
    private static function monthKey(int $year, int $month): array
    {
        $seconds = gmmktime(0, 0, 0, $month + 1, 1, $year);

        return [gmdate('Y-m', $seconds), self::MONTHS[(int) gmdate('n', $seconds) - 1].'/'.substr(gmdate('Y', $seconds), 2)];
    }

    private static function pct(int $cur, int $prev): int|float
    {
        return $prev === 0 ? ($cur === 0 ? 0 : 100) : Money::round((($cur - $prev) / $prev) * 1000) / 10;
    }

    /** @return array{from: int, to: int, label: string} */
    public static function periodRange(string $p, ?int $nowMs = null): array
    {
        $today = self::spDayStartMs($nowMs);
        [$year, $month, $weekday] = self::local($today);

        switch ($p) {
            case 'week':
                $dow = ($weekday + 6) % 7; // segunda = 0
                $from = $today - $dow * self::DAY;

                return ['from' => $from, 'to' => $from + 7 * self::DAY, 'label' => 'Esta semana'];
            case 'month':
                return ['from' => self::monthStart($year, $month), 'to' => self::monthStart($year, $month + 1), 'label' => 'Este mês'];
            case 'next30':
                return ['from' => $today, 'to' => $today + 31 * self::DAY, 'label' => 'Próximos 30 dias'];
            case 'last30':
                return ['from' => $today - 30 * self::DAY, 'to' => $today + self::DAY, 'label' => 'Últimos 30 dias'];
            case 'last90':
                return ['from' => $today - 90 * self::DAY, 'to' => $today + self::DAY, 'label' => 'Últimos 90 dias'];
            default:
                return ['from' => self::monthStart($year, 0), 'to' => self::monthStart($year + 1, 0), 'label' => 'Este ano'];
        }
    }

    /** Nomes de usuários e, com a chave `team:<id>`, das equipes ("Equipe X"). @return array<string, string> */
    private function names(): array
    {
        $names = [];
        $members = Membership::admin()->where('tenantId', Ctx::tenantId())->where('isCustomerPortal', false)->with('user:id,name,email')->get(['userId', 'status', 'acceptedAt', 'inviteName']);
        foreach ($members as $m) {
            // Convite pendente ou cancelado: o convidado não aceitou, e sua identidade global segue fora do escritório.
            $unaccepted = $m->status === 'INVITED' || ($m->status === 'INACTIVE' && ! $m->acceptedAt);
            $names[$m->userId] = $unaccepted ? ($m->inviteName ?? $m->user->email) : $m->user->name;
        }
        foreach (Team::query()->get(['id', 'name']) as $team) {
            $names["team:{$team->id}"] = "Equipe {$team->name}";
        }

        return $names;
    }

    /** Agrega por responsável e tipo (groupBy do Prisma). @return list<object> */
    private function grouped(Closure $where): array
    {
        return Activity::query()->where($where)->select('responsibleId', 'responsibleTeamId', 'type', Database::raw('count(*) as n'))->groupBy('responsibleId', 'responsibleTeamId', 'type')->toBase()->get()->all();
    }

    /** @param list<object> $rows @param array<string, string> $names @return list<array<string, mixed>> */
    private function byResponsible(array $rows, array $names): array
    {
        $map = [];
        foreach ($rows as $r) {
            if ($r->type === 'RECORD') {
                continue;
            }
            $key = $r->responsibleId ?? "team:{$r->responsibleTeamId}";
            $map[$key] ??= ['userId' => $key, 'name' => $names[$key] ?? ($r->responsibleId ? 'Usuário removido' : 'Equipe removida'), 'TASK' => 0, 'EVENT' => 0, 'DEADLINE' => 0, 'HEARING' => 0, 'total' => 0];
            $map[$key][$r->type] += (int) $r->n;
            $map[$key]['total'] += (int) $r->n;
        }
        $list = array_values($map);
        $collator = collator_create('en');
        usort($list, static fn (array $a, array $b) => ($b['total'] <=> $a['total']) ?: collator_compare($collator, $a['name'], $b['name']));

        return $list;
    }

    /** @param list<object> $rows @return array<string, int> */
    private function totals(array $rows): array
    {
        $t = ['TASK' => 0, 'EVENT' => 0, 'DEADLINE' => 0, 'HEARING' => 0, 'total' => 0];
        foreach ($rows as $r) {
            if ($r->type === 'RECORD') {
                continue;
            }
            $t[$r->type] += (int) $r->n;
            $t['total'] += (int) $r->n;
        }

        return $t;
    }

    /** Atividades em aberto cuja data (prazo/vencimento ou início) cai no intervalo [from, to). */
    private function openInRange(?int $from, int $to): Closure
    {
        $dFrom = $from !== null ? self::isoToDate(self::spIso($from)) : null;
        $dTo = self::isoToDate(self::spIso($to));
        $start = $from !== null ? self::at($from) : null;
        $end = self::at($to);
        $member = Ctx::member();

        return static function ($q) use ($dFrom, $dTo, $start, $end, $member) {
            $q->where('status', 'OPEN')->where('type', '!=', 'RECORD')->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($member))
                ->where(static function ($or) use ($dFrom, $dTo, $start, $end) {
                    $or->where(static function ($w) use ($dFrom, $dTo) {
                        if ($dFrom) {
                            $w->where('dueDate', '>=', $dFrom);
                        }
                        $w->where('dueDate', '<', $dTo);
                    })->orWhere(static function ($w) use ($start, $end) {
                        $w->whereNull('dueDate');
                        if ($start) {
                            $w->where('startAt', '>=', $start);
                        }
                        $w->where('startAt', '<', $end);
                    });
                });
        };
    }

    private function matterClientFilter(?string $clientId): Closure
    {
        return static function ($q) use ($clientId) {
            if (Js::truthy($clientId)) {
                $q->whereHas('parties', static fn ($p) => $p->where('contactId', $clientId)->where('isClient', true));
            }
        };
    }

    /** Conta por balde mensal/semanal: `visible` e `client` já trazem seus valores. @return array<string, int> */
    private static function buckets(array $rows, int $length): array
    {
        $by = [];
        foreach ($rows as $row) {
            $by[substr((string) $row->bucket, 0, $length)] = (int) $row->n;
        }

        return $by;
    }

    // ------------------------------------------------------------------ Visão geral

    /** @param array{period?: int, clientId?: string} $q */
    public function overview(array $q): array
    {
        $today = self::spDayStartMs();
        $overdueWhere = $this->openInRange(null, $today);
        $names = $this->names();
        $overdueRows = $this->grouped($overdueWhere);

        $days = in_array(Js::number($q['period'] ?? null), [30, 60, 90], true) ? (int) Js::number($q['period']) : 30;
        $since = self::at($today - $days * self::DAY);
        $clientId = $q['clientId'] ?? null;
        $mWhere = fn ($w) => $w->where('status', 'ACTIVE')->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->where($this->matterClientFilter($clientId));
        $activeCount = Matter::query()->where($mWhere)->count();
        $withMovement = Matter::query()->where($mWhere)->whereHas('movements', static fn ($m) => $m->where('occurredAt', '>=', $since))->count();
        $byType = Matter::query()->where($mWhere)->select('type', Database::raw('count(*) as n'))->groupBy('type')->toBase()->pluck('n', 'type');

        $tenantId = Ctx::tenantId();
        $clientSql = Js::truthy($clientId) ? 'AND EXISTS (SELECT 1 FROM "MatterParty" p WHERE p."matterId" = mv."matterId" AND p."contactId" = ? AND p."isClient")' : '';
        $clientBinding = Js::truthy($clientId) ? [$clientId] : [];
        [$year, $month, $weekday] = self::local($today);
        $weekFrom = $today - 7 * 11 * self::DAY - (($weekday + 6) % 7) * self::DAY;
        $monthFrom = self::monthStart($year, $month - 11);
        [$visibleSql, $visibleBindings] = MatterAccess::visibleMatterSql(Ctx::member());
        [$weekly, $monthly] = Db::tx(static function () use ($tenantId, $visibleSql, $visibleBindings, $weekFrom, $monthFrom, $clientSql, $clientBinding) {
            $sql = static fn (string $unit) => "SELECT date_trunc('$unit', mv.\"occurredAt\" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo') AS bucket, count(*)::bigint AS n
                FROM \"Movement\" mv JOIN \"Matter\" m ON m.id = mv.\"matterId\" AND m.\"deletedAt\" IS NULL
                WHERE mv.\"tenantId\" = ? AND $visibleSql AND mv.\"occurredAt\" >= ? $clientSql
                GROUP BY 1";

            return [
                Db::app()->select($sql('week'), [$tenantId, ...$visibleBindings, self::at($weekFrom), ...$clientBinding]),
                Db::app()->select($sql('month'), [$tenantId, ...$visibleBindings, self::at($monthFrom), ...$clientBinding]),
            ];
        });
        $wBy = self::buckets($weekly, 10);
        $mBy = self::buckets($monthly, 7);
        $weeks = [];
        for ($i = 0; $i < 12; $i++) {
            $d = gmdate('Y-m-d', (int) floor(($weekFrom - self::OFFSET + $i * 7 * self::DAY) / 1000));
            $weeks[] = ['key' => $d, 'label' => substr($d, 8, 2).'/'.substr($d, 5, 2), 'count' => $wBy[$d] ?? 0];
        }
        $months = [];
        for ($i = 0; $i < 12; $i++) {
            [$key, $label] = self::monthKey($year, $month - 11 + $i);
            $months[] = ['key' => $key, 'label' => $label, 'count' => $mBy[$key] ?? 0];
        }

        // Processos e casos ativos ao fim de cada um dos 3 últimos meses (mês corrente = agora), com variação % sobre o mês anterior.
        $counts = [];
        foreach ([3, 2, 1, 0] as $i) {
            $end = $i === 0 ? Js::now() : self::monthStart($year, $month - $i + 1);
            $counts[] = $this->activeAt($end, $clientId);
        }
        $series = [];
        for ($i = 2; $i >= 0; $i--) {
            $count = $counts[3 - $i];
            [$key, $label] = self::monthKey($year, $month - $i);
            $series[] = ['key' => $key, 'label' => $label, 'count' => $count, 'variation' => self::pct($count, $counts[2 - $i])];
        }

        return [
            'updatedAt' => Js::isoFromMs(Js::now()),
            'overdue' => ['totals' => $this->totals($overdueRows), 'byResponsible' => $this->byResponsible($overdueRows, $names)],
            'movement' => ['periodDays' => $days, 'active' => $activeCount, 'withMovement' => $withMovement, 'withoutMovement' => $activeCount - $withMovement, 'weekly' => $weeks, 'monthly' => $months],
            'matters' => [
                'months' => $series,
                'current' => $counts[3],
                'variation' => self::pct($counts[3], $counts[2]),
                'lawsuits' => (int) ($byType['LAWSUIT'] ?? 0),
                'cases' => (int) ($byType['CASE'] ?? 0),
            ],
        ];
    }

    private function activeAt(int $endMs, ?string $clientId): int
    {
        $end = self::at($endMs);

        return Matter::query()->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->where('createdAt', '<', $end)
            ->whereNot(static fn ($w) => $w->where('status', 'CLOSED')->where(static fn ($or) => $or->where('closedAt', '<=', $end)->orWhere(static fn ($o) => $o->whereNull('closedAt')->where('updatedAt', '<=', $end))))
            ->where($this->matterClientFilter($clientId))->count();
    }

    // ------------------------------------------------------------------ Gestão estratégica

    /** @param array{period: string, responsibleIds?: list<string>} $q */
    public function strategic(array $q): array
    {
        $names = $this->names();
        $range = self::periodRange($q['period']);
        $resp = ! empty($q['responsibleIds']) ? $q['responsibleIds'] : null;
        $actResp = $resp ? ActivityUtils::responsibleWhere($resp) : null;
        $tenantId = Ctx::tenantId();
        $member = Ctx::member();
        $from = self::at($range['from']);
        $to = self::at($range['to']);

        $toDoRows = $this->grouped(fn ($w) => $w->where($this->openInRange($range['from'], $range['to']))->when($actResp, static fn ($x) => $x->where($actResp)));
        $doneRows = $this->grouped(static fn ($w) => $w->where('status', 'DONE')->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($member))->where('completedAt', '>=', $from)->where('completedAt', '<', $to)->when($actResp, static fn ($x) => $x->where($actResp)));
        // Processo de equipe conta para a equipe (uma linha por equipe); o filtro por usuários inclui as equipes deles.
        $activeRows = Matter::query()->where('status', 'ACTIVE')->where(ActivityUtils::visibleMatterWhere($member))
            ->when($resp, static fn ($x) => $x->where(static fn ($w) => $w->whereIn('responsibleId', $resp)
                ->orWhereIn('responsibleTeamId', Database::table('TeamMember')->whereIn('userId', $resp)->select('teamId'))))
            ->select('responsibleId', 'responsibleTeamId', Database::raw('count(*) as n'))->groupBy('responsibleId', 'responsibleTeamId')->toBase()->get()->all();
        [$visibleSql, $visibleBindings] = MatterAccess::visibleMatterSql($member);
        $respPlaceholders = $resp ? implode(',', array_fill(0, count($resp), '?')) : '';
        $respMatterSql = static fn (string $alias) => "($alias\"responsibleId\" IN ($respPlaceholders) OR $alias\"responsibleTeamId\" IN (SELECT tm.\"teamId\" FROM \"TeamMember\" tm WHERE tm.\"userId\" IN ($respPlaceholders)))";
        $movRows = Db::tx(static fn () => Db::app()->select(
            'SELECT m."responsibleId", m."responsibleTeamId", count(*)::bigint AS n
             FROM "Movement" mv JOIN "Matter" m ON m.id = mv."matterId" AND m."deletedAt" IS NULL
             WHERE mv."tenantId" = ? AND '.$visibleSql.' AND mv."occurredAt" >= ? AND mv."occurredAt" < ?'.($resp ? ' AND '.$respMatterSql('m.') : '').'
             GROUP BY 1, 2',
            [$tenantId, ...$visibleBindings, $from, $to, ...($resp ?? []), ...($resp ?? [])],
        ));
        $teamIds = array_values(array_unique(array_filter([...array_map(static fn ($r) => $r->responsibleTeamId, $activeRows), ...array_map(static fn ($r) => $r->responsibleTeamId, $movRows)])));
        $teamNames = $teamIds !== [] ? Team::query()->whereIn('id', $teamIds)->pluck('name', 'id')->all() : [];
        $who = static fn ($r) => $r->responsibleTeamId
            ? ['userId' => $r->responsibleTeamId, 'name' => 'Equipe '.($teamNames[$r->responsibleTeamId] ?? 'removida')]
            : ['userId' => $r->responsibleId, 'name' => $names[$r->responsibleId] ?? 'Usuário removido'];
        $items = array_map(static fn ($r) => $who($r) + ['count' => (int) $r->n], $movRows);
        usort($items, static fn (array $a, array $b) => $b['count'] <=> $a['count']);
        $movement = ['insufficient' => count($activeRows) < 3, 'minimum' => 3, 'items' => $items];
        $activeTotal = array_sum(array_map(static fn ($r) => (int) $r->n, $activeRows));
        $distribution = array_map(static fn ($r) => $who($r) + [
            'count' => (int) $r->n,
            'pct' => $activeTotal ? Money::round(((int) $r->n / $activeTotal) * 1000) / 10 : 0,
        ], $activeRows);
        usort($distribution, static fn (array $a, array $b) => $b['count'] <=> $a['count']);

        // Processos cadastrados e encerrados — últimos 6 meses.
        [$year, $month] = self::local(self::spDayStartMs());
        $from6 = self::at(self::monthStart($year, $month - 5));
        [$matterSql, $matterBindings] = MatterAccess::visibleMatterSql($member, 'Matter');
        [$createdRows, $closedRows] = Db::tx(static function () use ($tenantId, $matterSql, $matterBindings, $from6, $resp, $respMatterSql) {
            $respSql = $resp ? 'AND '.$respMatterSql('') : '';
            $sql = static fn (string $column) => "SELECT date_trunc('month', \"$column\" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo') AS bucket, count(*)::bigint AS n FROM \"Matter\"
                WHERE \"tenantId\" = ? AND $matterSql AND \"$column\" >= ? $respSql GROUP BY 1";
            $bindings = [$tenantId, ...$matterBindings, $from6, ...($resp ?? []), ...($resp ?? [])];

            return [Db::app()->select($sql('createdAt'), $bindings), Db::app()->select($sql('closedAt'), $bindings)];
        });
        $cBy = self::buckets($createdRows, 7);
        $clBy = self::buckets($closedRows, 7);
        $createdClosed = [];
        for ($i = 0; $i < 6; $i++) {
            [$key, $label] = self::monthKey($year, $month - 5 + $i);
            $createdClosed[] = ['key' => $key, 'label' => $label, 'created' => $cBy[$key] ?? 0, 'closed' => $clBy[$key] ?? 0];
        }

        return [
            'updatedAt' => Js::isoFromMs(Js::now()),
            'period' => ['key' => $q['period'], 'label' => $range['label'], 'from' => Js::isoFromMs($range['from']), 'to' => Js::isoFromMs($range['to'])],
            'movementByResponsible' => $movement,
            'toDoByResponsible' => ['totals' => $this->totals($toDoRows), 'items' => $this->byResponsible($toDoRows, $names)],
            'activeMattersByResponsible' => ['total' => $activeTotal, 'items' => $distribution],
            'doneByResponsible' => ['totals' => $this->totals($doneRows), 'items' => $this->byResponsible($doneRows, $names)],
            'mattersCreatedClosed' => $createdClosed,
        ];
    }

    // ------------------------------------------------------------------ Indicadores pessoais

    public function personal(): array
    {
        $userId = Ctx::userId();
        $tenantId = Ctx::tenantId();
        [$year, $month] = self::local(self::spDayStartMs());
        $from = self::at(self::monthStart($year, $month - 11));
        [$visibleSql, $visibleBindings] = MatterAccess::visibleActivitySql(Ctx::member(), 'Activity');
        $rows = Db::tx(static fn () => Db::app()->select(
            'SELECT date_trunc(\'month\', "completedAt" AT TIME ZONE \'UTC\' AT TIME ZONE \'America/Sao_Paulo\') AS bucket, "type", count(*)::bigint AS n FROM "Activity"
             WHERE "tenantId" = ? AND "deletedAt" IS NULL AND "status" = \'DONE\' AND "completedAt" >= ?
               AND ("responsibleId" = ? OR ("completedById" = ? AND "responsibleTeamId" IN (SELECT "teamId" FROM "TeamMember" WHERE "tenantId" = ? AND "userId" = ?)))
               AND '.$visibleSql.'
             GROUP BY 1, 2',
            [$tenantId, $from, $userId, $userId, $tenantId, $userId, ...$visibleBindings],
        ));
        $months = [];
        for ($i = 0; $i < 12; $i++) {
            [$key, $label] = self::monthKey($year, $month - 11 + $i);
            $row = ['key' => $key, 'label' => $label, 'TASK' => 0, 'EVENT' => 0, 'DEADLINE' => 0, 'HEARING' => 0, 'total' => 0];
            foreach ($rows as $r) {
                if (substr((string) $r->bucket, 0, 7) === $key) {
                    $row[$r->type] = ($row[$r->type] ?? 0) + (int) $r->n;
                    $row['total'] += (int) $r->n;
                }
            }
            $months[] = $row;
        }
        $totals = ['TASK' => 0, 'EVENT' => 0, 'DEADLINE' => 0, 'HEARING' => 0, 'total' => 0];
        foreach ($months as $m) {
            foreach ([...self::TYPES, 'total'] as $t) {
                $totals[$t] += $m[$t];
            }
        }

        return ['updatedAt' => Js::isoFromMs(Js::now()), 'months' => $months, 'totals' => $totals];
    }

    // ------------------------------------------------------------------ Análise de atividades

    /** @param array{period: string, responsibleIds?: list<string>} $q */
    public function activities(array $q): array
    {
        $names = $this->names();
        $range = self::periodRange($q['period']);
        $resp = ! empty($q['responsibleIds']) ? ActivityUtils::responsibleWhere($q['responsibleIds']) : null;
        [$year, $month] = self::local(self::spDayStartMs());
        $doneFrom = self::monthStart($year, $month - 2);
        $member = Ctx::member();
        $doneStart = self::at($doneFrom);
        $toDo = $this->grouped(fn ($w) => $w->where($this->openInRange($range['from'], $range['to']))->when($resp, static fn ($x) => $x->where($resp)));
        $done = $this->grouped(static fn ($w) => $w->where('status', 'DONE')->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($member))->where('completedAt', '>=', $doneStart)->when($resp, static fn ($x) => $x->where($resp)));

        return [
            'updatedAt' => Js::isoFromMs(Js::now()),
            'period' => ['key' => $q['period'], 'label' => $range['label'], 'from' => Js::isoFromMs($range['from']), 'to' => Js::isoFromMs($range['to'])],
            'toDo' => ['totals' => $this->totals($toDo), 'byResponsible' => $this->byResponsible($toDo, $names)],
            'done' => ['from' => Js::isoFromMs($doneFrom), 'totals' => $this->totals($done), 'byResponsible' => $this->byResponsible($done, $names)],
        ];
    }

    // ------------------------------------------------------------------ Onboarding (heurísticas dos checklists)

    public function onboardingStatus(): array
    {
        $userId = Ctx::userId();
        $tenantId = Ctx::tenantId();
        [$visibleSql, $visibleBindings] = MatterAccess::visibleMatterSql(Ctx::member(), 'Matter');
        // Uma leitura com EXISTS interrompe cada busca no primeiro registro encontrado.
        // A transação mantém RLS; os predicados explícitos preservam os escopos de escritório e usuário.
        $status = Db::tx(static fn () => Db::app()->selectOne(
            'SELECT
                EXISTS(SELECT 1 FROM "Matter" WHERE "tenantId" = ? AND '.$visibleSql.' AND "isImportant") AS "hasImportantMatter",
                EXISTS(SELECT 1 FROM "LawsuitMonitor" WHERE "tenantId" = ?) AS "hasMonitor",
                EXISTS(SELECT 1 FROM "Activity" WHERE "tenantId" = ? AND "createdById" = ?) AS "hasActivity",
                EXISTS(SELECT 1 FROM "Activity" a JOIN "KanbanColumn" c ON c.id = a."kanbanColumnId"
                  WHERE a."tenantId" = ? AND a."deletedAt" IS NULL AND c.position > 0) AS "hasMovedCard",
                EXISTS(SELECT 1 FROM "Contact" WHERE "tenantId" = ? AND "deletedAt" IS NULL) AS "hasContact",
                EXISTS(SELECT 1 FROM "Matter" WHERE "tenantId" = ? AND '.$visibleSql.') AS "hasMatter",
                EXISTS(SELECT 1 FROM "Document" WHERE "tenantId" = ? AND "deletedAt" IS NULL) AS "hasDocument",
                EXISTS(SELECT 1 FROM "PublicationSearch" WHERE "tenantId" = ?) AS "hasPublicationSearch",
                EXISTS(SELECT 1 FROM "Publication" WHERE "tenantId" = ? AND status IN (\'ASSIGNED\', \'REJECTED\')) AS "hasTreatedPublication",
                EXISTS(SELECT 1 FROM "Membership" WHERE "tenantId" = ? AND NOT "isCustomerPortal" OFFSET 1) AS "hasInvitedUser",
                EXISTS(SELECT 1 FROM "Activity" WHERE "tenantId" = ? AND status = \'DONE\' AND "completedById" = ?) AS "hasCompletedActivity",
                false AS "hasFilteredKanban"',
            [$tenantId, ...$visibleBindings, $tenantId, $tenantId, $userId, $tenantId, $tenantId, $tenantId, ...$visibleBindings, $tenantId, $tenantId, $tenantId, $tenantId, $tenantId, $userId],
        ));

        return (array) $status;
    }
}
