<?php

namespace App\Modules\Workspace;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Casts\DecimalValue;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Enums;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Expense;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\Movement;
use App\Modules\Activities\ActivityUtils;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/** Widgets da Área de trabalho (lógica de workspace.controller.ts). */
class WorkspaceService
{
    /** Atividades por rodada do modo prazo: o bastante para um dia de trabalho sem carregar a agenda inteira. */
    private const RUN_LIMIT = 200;

    /** Compromissos em aberto: a mesma base dos cards e do calendário da Área de trabalho, para os números baterem. @param list<string>|null $responsibleIds */
    private static function openCommitments(MemberCtx $m, ?array $responsibleIds = null): Closure
    {
        return static function ($q) use ($m, $responsibleIds) {
            $q->whereNull('deletedAt')->where('status', 'OPEN')->where('type', '!=', 'RECORD')->where(ActivityUtils::visibleActivityWhere($m));
            if (! empty($responsibleIds)) {
                $q->where(ActivityUtils::responsibleWhere($responsibleIds));
            }
        };
    }

    /** O dia do compromisso é o prazo ou, sem prazo, o início no horário de Brasília. `to` não entra no intervalo. */
    private static function commitmentsBetween(?string $from, string $to): Closure
    {
        return static function ($q) use ($from, $to) {
            $q->where(static function ($or) use ($from, $to) {
                $or->where(static function ($w) use ($from, $to) {
                    if ($from !== null) {
                        $w->where('dueDate', '>=', ActivityUtils::pureDate($from));
                    }
                    $w->where('dueDate', '<', ActivityUtils::pureDate($to));
                })->orWhere(static function ($w) use ($from, $to) {
                    $w->whereNull('dueDate');
                    if ($from !== null) {
                        $w->where('startAt', '>=', ActivityUtils::spDayStart($from));
                    }
                    $w->where('startAt', '<', ActivityUtils::spDayStart($to));
                });
            });
        };
    }

    /**
     * Fila do modo prazo (um a um) a partir dos cartões "Hoje" e "Atrasados": as mesmas atividades que o número do
     * cartão conta, em ordem de data (a mais antiga primeiro nos atrasados), com o processo ou o atendimento que fica
     * atrás de cada uma.
     *
     * @return array{items: list<array<string, mixed>>, total: int}
     */
    public function run(string $scope): array
    {
        $today = ActivityUtils::spToday();
        $between = $scope === 'today' ? self::commitmentsBetween($today, ActivityUtils::addDaysIso($today, 1)) : self::commitmentsBetween(null, $today);
        $query = Activity::query()->where(self::openCommitments(Ctx::member()))->where($between);
        $total = (clone $query)->count();
        $rows = $query->orderByRaw('coalesce("dueDate", ("startAt" AT TIME ZONE \'UTC\' AT TIME ZONE \'America/Sao_Paulo\')::date) ASC')
            ->orderByRaw('"startAt" ASC NULLS LAST')->orderBy('id')->limit(self::RUN_LIMIT)
            ->get(['id', 'type', 'title', 'dueDate', 'startAt', 'matterId', 'consultationId']);

        return [
            'total' => $total,
            'items' => $rows->map(static fn (Activity $a) => [
                'id' => $a->id, 'type' => $a->type, 'title' => $a->title, 'dueDate' => $a->dueDate, 'startAt' => $a->startAt,
                'matterId' => $a->matterId, 'consultationId' => $a->consultationId,
            ])->all(),
        ];
    }

    /** Resumo de compromissos e novos andamentos. @param array{responsibleIds?: list<string>} $q */
    public function summary(array $q): array
    {
        $m = Ctx::member();
        $today = ActivityUtils::spToday();
        $tomorrow = ActivityUtils::addDaysIso($today, 1);
        $responsibleIds = $q['responsibleIds'] ?? [];
        $activities = self::openCommitments($m, $responsibleIds);
        $matters = static function ($w) use ($m, $responsibleIds) {
            $w->where(ActivityUtils::visibleMatterWhere($m));
            if ($responsibleIds !== []) {
                $w->whereIn('responsibleId', $responsibleIds);
            }
        };
        $countActivities = static fn (?string $from, string $to) => Activity::query()->where($activities)->where(self::commitmentsBetween($from, $to))->count();
        $dayStart = ActivityUtils::spDayStart($today);
        $dayEnd = ActivityUtils::spDayStart($tomorrow);
        /**
         * Processos ativos com andamento ocorrido (`occurredAt`) nos últimos `days` dias — a mesma data usada pelo filtro
         * "Sem andamentos" da lista de processos, para o número do card bater com a lista aberta pelo link. Pela data de
         * inserção, andamentos importados de uma vez caíam todos na janela de 30 dias e igualavam os cards de 30 e 60.
         */
        $active = static fn () => Matter::query()->where($matters)->where('status', 'ACTIVE');
        $movedSince = static fn (int $days) => $active()->whereHas('movements', static fn ($mv) => $mv->where('occurredAt', '>=', ActivityUtils::spDayStart(ActivityUtils::addDaysIso($today, -$days)))->where('occurredAt', '<', $dayEnd))->count();
        $activeMatters = $active()->count();

        return [
            'commitments' => [
                'today' => $countActivities($today, $tomorrow),
                'overdue' => $countActivities(null, $today),
                'next7Days' => $countActivities($tomorrow, ActivityUtils::addDaysIso($today, 8)),
            ],
            'matters' => [
                'newMovementsToday' => Matter::query()->where($matters)->whereHas('movements', static fn ($mv) => $mv->where('createdAt', '>=', $dayStart)->where('createdAt', '<', $dayEnd))->count(),
                'withoutMovements30dActive' => $activeMatters - $movedSince(30),
                'withoutMovements60dActive' => $activeMatters - $movedSince(60),
            ],
        ];
    }

    /** Compromissos em aberto por dia do mês, para os marcadores do calendário. @param array{month: string} $q */
    public function calendar(array $q): array
    {
        $first = "{$q['month']}-01";
        $end = ActivityUtils::isoOf(ActivityUtils::pureDate($first)->addMonthNoOverflow());
        $rows = Activity::query()->where(self::openCommitments(Ctx::member()))->where(self::commitmentsBetween($first, $end))->get(['dueDate', 'startAt']);
        $days = [];
        foreach ($rows as $row) {
            $day = ActivityUtils::isoOf($row->dueDate) ?? ActivityUtils::spDateOf($row->startAt);
            $days[$day] = ($days[$day] ?? 0) + 1;
        }
        // Chaves em ordem de data: a consulta não tem ORDER BY, e a ordem das linhas não pode vazar para a resposta.
        ksort($days, SORT_STRING);

        return ['days' => Js::obj($days)];
    }

    /** @return array{from: string, to: string} */
    private function periodRange(string $period, string $today): array
    {
        $dow = (int) ActivityUtils::pureDate($today)->format('w');
        $monday = ActivityUtils::addDaysIso($today, $dow === 0 ? -6 : 1 - $dow);

        return match ($period) {
            'TODAY' => ['from' => $today, 'to' => $today],
            'MONTH' => ['from' => substr($today, 0, 8).'01', 'to' => ActivityUtils::pureDate($today)->endOfMonth()->format('Y-m-d')],
            'NEXT_WEEK' => ['from' => ActivityUtils::addDaysIso($monday, 7), 'to' => ActivityUtils::addDaysIso($monday, 13)],
            default => ['from' => $monday, 'to' => ActivityUtils::addDaysIso($monday, 6)],
        };
    }

    /** Contadores e barras por tipo; sem filtro mantém as atribuições do usuário. @param array<string, mixed> $q */
    public function myActivities(array $q): array
    {
        $m = Ctx::member();
        $today = ActivityUtils::spToday();
        ['from' => $from, 'to' => $to] = $this->periodRange($q['period'], $today);
        $responsibleIds = $q['responsibleIds'] ?? [];
        $base = static function ($w) use ($m, $q, $responsibleIds) {
            $w->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($m));
            if ($responsibleIds !== []) {
                $w->where(ActivityUtils::responsibleWhere($responsibleIds));
            } elseif ($q['scope'] !== 'ALL') {
                $w->where(static fn ($or) => $or->where(ActivityUtils::myResponsibleWhere($m))->orWhereHas('participants', static fn ($p) => $p->where('userId', $m->userId)));
            }
        };
        $group = static fn ($query) => $query->select('type', DB::raw('count(*) as n'))->groupBy('type')->toBase()->pluck('n', 'type');
        $done = $group(Activity::query()->where($base)->where('dueDate', '>=', ActivityUtils::pureDate($from))->where('dueDate', '<=', ActivityUtils::pureDate($to))->where('status', 'DONE'));
        $open = $group(Activity::query()->where($base)->where('status', 'OPEN')->where('dueDate', '>=', ActivityUtils::pureDate($from > $today ? $from : $today))->where('dueDate', '<=', ActivityUtils::pureDate($to)));
        $overdue = $group(Activity::query()->where($base)->where('status', 'OPEN')->where('dueDate', '<', ActivityUtils::pureDate($today)));
        $byType = array_map(static fn (string $t) => ['type' => $t, 'concluded' => (int) ($done[$t] ?? 0), 'overdue' => (int) ($overdue[$t] ?? 0), 'open' => (int) ($open[$t] ?? 0)], Enums::ACTIVITY_TYPES);
        $sum = static fn (string $k) => array_sum(array_column($byType, $k));

        return ['period' => $q['period'], 'from' => $from, 'to' => $to, 'concluded' => $sum('concluded'), 'overdue' => $sum('overdue'), 'open' => $sum('open'), 'byType' => $byType, 'updatedAt' => Js::isoFromMs(Js::now())];
    }

    /** Estatísticas do escritório (atendimentos ativos, a faturar, documentos/históricos dos últimos 30 dias). */
    public function statistics(): array
    {
        $member = Ctx::member();
        $seeMoney = Permissions::can($member, 'honoraries.access') && FeatureAccess::enabled('billing', Ctx::tenantId());
        $since = Carbon::now()->subMilliseconds(30 * 86400000);
        $money = static fn ($sum) => DecimalValue::normalize((string) ($sum ?? 0));
        $billing = ActivityUtils::visibleBillingWhere($member);

        return [
            'activeConsultations' => Consultation::query()->whereNull('deletedAt')->where('status', 'ACTIVE')->where(ActivityUtils::visibleConsultationWhere($member))->count(),
            'honorariesToBill' => $seeMoney ? $money(Honorary::query()->whereNull('deletedAt')->where('status', 'TO_BILL')->whereNull('billId')->where($billing)->sum('value')) : null,
            'expensesToBill' => $seeMoney ? $money(Expense::query()->whereNull('deletedAt')->whereNull('billId')->whereIn('status', ['TO_REIMBURSE', 'TO_BILL'])->where($billing)->sum('value')) : null,
            'documents30d' => Document::query()->whereNull('deletedAt')->where('createdAt', '>=', $since)->where(ActivityUtils::visibleDocumentWhere($member))->count(),
            'movements30d' => Movement::query()->where('createdAt', '>=', $since)->whereHas('matter', ActivityUtils::visibleMatterWhere($member))->count(),
            'updatedAt' => Js::isoFromMs(Js::now()),
        ];
    }

    /** Lembretes: HOJE / AMANHÃ / FUTUROS (próximos 5) das atividades em aberto do usuário. */
    public function reminders(): array
    {
        $m = Ctx::member();
        $today = ActivityUtils::spToday();
        $tomorrow = ActivityUtils::addDaysIso($today, 1);
        $base = static fn () => Activity::query()->whereNull('deletedAt')->where('status', 'OPEN')->where(ActivityUtils::visibleActivityWhere($m))
            ->where(static fn ($or) => $or->where(ActivityUtils::myResponsibleWhere($m))->orWhereHas('participants', static fn ($p) => $p->where('userId', $m->userId)))
            ->with('matter:id,title')->orderBy('dueDate')->orderBy('allDay', 'desc')->orderByRaw('"startAt" ASC NULLS FIRST');
        $columns = ['id', 'type', 'title', 'dueDate', 'startAt', 'endAt', 'allDay', 'responsibleId', 'responsibleTeamId', 'matterId'];
        $out = static fn ($rows) => $rows->map(static function (Activity $r) {
            $row = $r->toArray();
            unset($row['matterId']);

            return array_merge($row, ['dueDate' => ActivityUtils::isoOf($r->dueDate)]);
        })->all();

        return [
            'today' => $out($base()->where('dueDate', ActivityUtils::pureDate($today))->limit(20)->get($columns)),
            'tomorrow' => $out($base()->where('dueDate', ActivityUtils::pureDate($tomorrow))->limit(20)->get($columns)),
            'future' => $out($base()->where('dueDate', '>', ActivityUtils::pureDate($tomorrow))->limit(5)->get($columns)),
        ];
    }

    /** Processos e casos recentes/importantes visíveis ao usuário. */
    public function matters(): mixed
    {
        return Matter::query()->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->where('status', 'ACTIVE')
            ->orderBy('isImportant', 'desc')->orderBy('updatedAt', 'desc')->limit(5)
            ->get(['id', 'title', 'type', 'cnjNumber', 'isImportant', 'updatedAt', 'lastMovementAt', 'responsibleId']);
    }
}
