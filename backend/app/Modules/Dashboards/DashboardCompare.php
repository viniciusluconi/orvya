<?php

namespace App\Modules\Dashboards;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Shared\Money;
use App\Core\Support\Reports;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\Team;
use App\Models\TeamMember;
use App\Modules\Activities\ActivityUtils;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/**
 * Painel comparativo (Relatórios › Business Intelligence › Comparativo): período livre, comparado ao período anterior de
 * mesma duração (variação %), com corte por responsável e equipe e exportação em CSV e XLSX.
 *
 * Cada indicador conta só o que a pessoa vê (atividades, processos, andamentos e atendimentos visíveis) e é atribuído ao
 * responsável do registro: o usuário ou, quando o registro é de uma equipe, a equipe. O corte por pessoas inclui as
 * equipes delas; o corte por equipes inclui os membros delas, como na Gestão estratégica.
 */
class DashboardCompare
{
    public const METRICS = [
        'activitiesDone' => 'Atividades concluídas',
        'deadlinesDone' => 'Prazos cumpridos',
        'activitiesCreated' => 'Atividades criadas',
        'mattersCreated' => 'Processos cadastrados',
        'mattersClosed' => 'Processos encerrados',
        'movements' => 'Andamentos',
        'consultationsCreated' => 'Atendimentos abertos',
    ];

    /** Um ano e um dia: o bastante para comparar um ano com o anterior sem varrer a base inteira. */
    public const MAX_DAYS = 366;

    private const TZ = 'America/Sao_Paulo';

    /**
     * @param  array{from?: string, to?: string, userIds?: list<string>, teamIds?: list<string>}  $q
     * @return array<string, mixed>
     */
    public function compare(array $q): array
    {
        $today = Carbon::now(self::TZ)->startOfDay();
        $from = Carbon::parse($q['from'] ?? $today->copy()->startOfMonth()->toDateString(), self::TZ)->startOfDay();
        $to = Carbon::parse($q['to'] ?? $today->toDateString(), self::TZ)->startOfDay();
        if ($to->lt($from)) {
            throw Errors::field('to', 'A data final vem depois da inicial.');
        }
        $days = (int) $from->diffInDays($to) + 1;
        if ($days > self::MAX_DAYS) {
            throw Errors::field('to', 'Escolha um período de até '.self::MAX_DAYS.' dias.');
        }
        $prevTo = $from->copy()->subDay();
        $prevFrom = $prevTo->copy()->subDays($days - 1);
        $users = array_values(array_unique($q['userIds'] ?? []));
        $teams = array_values(array_unique($q['teamIds'] ?? []));
        $scope = $this->scope($users, $teams);

        $current = $this->counts($from, $to->copy()->addDay(), $scope);
        $previous = $this->counts($prevFrom, $from, $scope);
        $names = $this->names();
        $metrics = [];
        $rows = [];
        foreach (self::METRICS as $key => $label) {
            $cur = array_sum($current[$key]);
            $prev = array_sum($previous[$key]);
            $metrics[] = ['key' => $key, 'label' => $label, 'current' => $cur, 'previous' => $prev, 'variation' => self::variation($cur, $prev)];
            foreach ([$current[$key], $previous[$key]] as $i => $byWho) {
                foreach ($byWho as $who => $n) {
                    $rows[$who] ??= ['key' => $who, 'name' => $names[$who] ?? (str_starts_with($who, 'team:') ? 'Equipe removida' : ($who === '' ? 'Sem responsável' : 'Usuário removido')), 'values' => []];
                    $rows[$who]['values'][$key] ??= ['current' => 0, 'previous' => 0];
                    $rows[$who]['values'][$key][$i === 0 ? 'current' : 'previous'] += $n;
                }
            }
        }
        $rows = array_values(array_map(static function (array $row) {
            foreach (array_keys(self::METRICS) as $key) {
                $row['values'][$key] ??= ['current' => 0, 'previous' => 0];
            }

            return $row;
        }, $rows));
        $sum = static fn (array $row) => array_sum(array_map(static fn ($v) => $v['current'], $row['values']));
        usort($rows, static fn (array $a, array $b) => ($sum($b) <=> $sum($a)) ?: strcmp($a['name'], $b['name']));

        return [
            'period' => ['from' => $from->toDateString(), 'to' => $to->toDateString(), 'days' => $days],
            'previous' => ['from' => $prevFrom->toDateString(), 'to' => $prevTo->toDateString()],
            'metrics' => $metrics,
            'rows' => $rows,
        ];
    }

    /** A mesma comparação em planilha: uma linha por responsável, com o total no topo. @param array<string, mixed> $q */
    public function export(array $q, string $format): array
    {
        $data = $this->compare($q);
        $columns = [['key' => 'name', 'header' => 'Responsável', 'width' => 32]];
        foreach (self::METRICS as $key => $label) {
            $columns[] = ['key' => "$key.current", 'header' => "$label (atual)", 'width' => 18, 'type' => 'number'];
            $columns[] = ['key' => "$key.previous", 'header' => "$label (anterior)", 'width' => 18, 'type' => 'number'];
            $columns[] = ['key' => "$key.variation", 'header' => "$label (variação %)", 'width' => 18, 'type' => 'number'];
        }
        $line = static function (string $name, array $values) {
            $out = ['name' => $name];
            foreach (array_keys(self::METRICS) as $key) {
                $v = $values[$key];
                $variation = self::variation($v['current'], $v['previous']);
                $out["$key.current"] = $v['current'];
                $out["$key.previous"] = $v['previous'];
                $out["$key.variation"] = $variation;
            }

            return $out;
        };
        $total = [];
        foreach ($data['metrics'] as $m) {
            $total[$m['key']] = ['current' => $m['current'], 'previous' => $m['previous']];
        }
        $lines = [$line('Total', $total), ...array_map(static fn ($r) => $line($r['name'], $r['values']), $data['rows'])];
        $name = "comparativo-{$data['period']['from']}-a-{$data['period']['to']}";
        if ($format === 'xlsx') {
            return ['buf' => Reports::buildXlsx('Comparativo', $columns, $lines), 'name' => "$name.xlsx"];
        }
        // CSV para o Excel em português: BOM, ponto e vírgula e vírgula decimal.
        $fh = fopen('php://temp', 'r+');
        fwrite($fh, "\xEF\xBB\xBF");
        fputcsv($fh, array_column($columns, 'header'), ';', '"', '');
        foreach ($lines as $l) {
            fputcsv($fh, array_map(static fn ($c) => self::csvCell($l[$c['key']] ?? null), $columns), ';', '"', '');
        }
        rewind($fh);
        $buf = (string) stream_get_contents($fh);
        fclose($fh);

        return ['buf' => $buf, 'name' => "$name.csv"];
    }

    /**
     * Célula do CSV: número com vírgula decimal; texto (o nome do responsável) com fórmula neutralizada, como nas demais
     * exportações (`SuperadminUtil::csvCell`): "=1+1" vira "'=1+1". Número negativo continua número.
     */
    private static function csvCell(mixed $v): string
    {
        if ($v === null) {
            return '';
        }
        if (is_int($v) || is_float($v)) {
            return str_replace('.', ',', (string) $v);
        }
        $s = (string) $v;

        return preg_match('/^[=+\-@\t\r\n]/', $s) && ! preg_match('/^[+-]?\d[\d.,]*$/D', $s) ? "'".$s : $s;
    }

    /** Variação % do período sobre o anterior; sem base (anterior zero e atual maior), null. */
    public static function variation(int $cur, int $prev): int|float|null
    {
        if ($prev === 0) {
            return $cur === 0 ? 0 : null;
        }

        return Money::round((($cur - $prev) / $prev) * 1000) / 10;
    }

    /**
     * Corte por responsável: usuários escolhidos (e as equipes deles) e equipes escolhidas (e os membros delas).
     *
     * @param  list<string>  $users
     * @param  list<string>  $teams
     * @return array{users: list<string>, teams: list<string>}|null
     */
    private function scope(array $users, array $teams): ?array
    {
        if ($users === [] && $teams === []) {
            return null;
        }
        $teamsOfUsers = $users === [] ? [] : TeamMember::query()->whereIn('userId', $users)->pluck('teamId')->all();
        $membersOfTeams = $teams === [] ? [] : TeamMember::query()->whereIn('teamId', $teams)->pluck('userId')->all();

        return ['users' => array_values(array_unique([...$users, ...$membersOfTeams])), 'teams' => array_values(array_unique([...$teams, ...$teamsOfUsers]))];
    }

    /** @param array{users: list<string>, teams: list<string>}|null $scope */
    private static function scoped(Builder $q, ?array $scope, string $prefix = '', bool $teams = true): Builder
    {
        if ($scope === null) {
            return $q;
        }

        return $q->where(static function ($w) use ($scope, $prefix, $teams) {
            $w->whereIn($prefix.'responsibleId', $scope['users'] ?: ['']);
            if ($teams) {
                $w->orWhereIn($prefix.'responsibleTeamId', $scope['teams'] ?: ['']);
            }
        });
    }

    /**
     * Contagem de cada indicador no intervalo [início, fim), por responsável (`userId` ou `team:<id>`).
     *
     * @param  array{users: list<string>, teams: list<string>}|null  $scope
     * @return array<string, array<string, int>>
     */
    private function counts(Carbon $start, Carbon $end, ?array $scope): array
    {
        $member = Ctx::member();
        $a = $start->copy()->utc();
        $b = $end->copy()->utc();
        $group = static function (Builder $q, string $prefix = ''): array {
            $out = [];
            foreach ($q->select($prefix.'responsibleId as r', $prefix.'responsibleTeamId as t', Database::raw('count(*) as n'))->groupBy($prefix.'responsibleId', $prefix.'responsibleTeamId')->toBase()->get() as $row) {
                $who = $row->r ?? ($row->t ? "team:{$row->t}" : '');
                $out[$who] = ($out[$who] ?? 0) + (int) $row->n;
            }

            return $out;
        };
        $activities = static fn () => self::scoped(Activity::query()->whereNull('deletedAt')->where('type', '!=', 'RECORD')->where(ActivityUtils::visibleActivityWhere($member)), $scope);
        $matters = static fn () => self::scoped(Matter::query()->where(ActivityUtils::visibleMatterWhere($member)), $scope);
        $visibleMatters = Matter::query()->select('id')->where(ActivityUtils::visibleMatterWhere($member));
        $movements = self::scoped(Movement::query()->join('Matter as m', 'm.id', '=', 'Movement.matterId')->whereIn('Movement.matterId', $visibleMatters)
            ->where('Movement.occurredAt', '>=', $a)->where('Movement.occurredAt', '<', $b), $scope, 'm.');
        $consultations = self::scoped(Consultation::query()->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($member))
            ->where('createdAt', '>=', $a)->where('createdAt', '<', $b), $scope, '', false);
        $byConsultation = [];
        foreach ($consultations->select('responsibleId as r', Database::raw('count(*) as n'))->groupBy('responsibleId')->toBase()->get() as $row) {
            $byConsultation[$row->r ?? ''] = (int) $row->n;
        }

        return [
            'activitiesDone' => $group($activities()->where('status', 'DONE')->where('completedAt', '>=', $a)->where('completedAt', '<', $b)),
            'deadlinesDone' => $group($activities()->where('type', 'DEADLINE')->where('status', 'DONE')->where('completedAt', '>=', $a)->where('completedAt', '<', $b)),
            'activitiesCreated' => $group($activities()->where('createdAt', '>=', $a)->where('createdAt', '<', $b)),
            'mattersCreated' => $group($matters()->where('createdAt', '>=', $a)->where('createdAt', '<', $b)),
            'mattersClosed' => $group($matters()->where('status', 'CLOSED')->where('closedAt', '>=', $a)->where('closedAt', '<', $b)),
            'movements' => $group($movements, 'm.'),
            'consultationsCreated' => $byConsultation,
        ];
    }

    /** Nomes de usuários e equipes ("Equipe X"), com chave `team:<id>`. @return array<string, string> */
    private function names(): array
    {
        $names = [];
        foreach (Membership::admin()->where('tenantId', Ctx::tenantId())->where('isCustomerPortal', false)->with('user:id,name,email')->get(['userId', 'status', 'acceptedAt', 'inviteName']) as $m) {
            $unaccepted = $m->status === 'INVITED' || ($m->status === 'INACTIVE' && ! $m->acceptedAt);
            $names[$m->userId] = $unaccepted ? ($m->inviteName ?? $m->user->email) : $m->user->name;
        }
        foreach (Team::query()->get(['id', 'name']) as $team) {
            $names["team:{$team->id}"] = "Equipe {$team->name}";
        }

        return $names;
    }
}
