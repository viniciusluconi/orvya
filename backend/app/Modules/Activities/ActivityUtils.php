<?php

namespace App\Modules\Activities;

use App\Core\Context\MemberCtx;
use App\Models\Activity;
use App\Models\KanbanBoard;
use App\Models\TeamMember;
use Closure;
use Illuminate\Support\Carbon;

/**
 * Datas, recorrência e visibilidade das atividades (activity-utils.ts).
 * Os filtros devolvem Closure para `->where($filtro)`, equivalentes aos objetos `where` do Prisma.
 * O escritório opera em America/Sao_Paulo (UTC-3 fixo desde 2019); datas puras são gravadas como meia-noite UTC.
 */
final class ActivityUtils
{
    public const SP_OFFSET_MS = 3 * 3600 * 1000;

    public const ALERT_CATEGORY_OF = ['TASK' => 'TASK', 'EVENT' => 'CALENDAR', 'DEADLINE' => 'CALENDAR', 'HEARING' => 'CALENDAR'];

    public const PREF_KEY_OF = ['TASK' => 'tasks', 'EVENT' => 'events', 'DEADLINE' => 'deadlines', 'HEARING' => 'hearings'];

    /** Data local (SP) de um instante: 'YYYY-MM-DD'. */
    public static function spDateOf(Carbon $date): string
    {
        return $date->copy()->utc()->subMilliseconds(self::SP_OFFSET_MS)->format('Y-m-d');
    }

    public static function spToday(?Carbon $now = null): string
    {
        return self::spDateOf($now ?? Carbon::now());
    }

    /** 'YYYY-MM-DD' para meia-noite UTC (coluna date). */
    public static function pureDate(string $iso): Carbon
    {
        return Carbon::parse(substr($iso, 0, 10).'T00:00:00.000Z')->utc();
    }

    public static function isoOf(?Carbon $date): ?string
    {
        return $date ? $date->copy()->utc()->format('Y-m-d') : null;
    }

    public static function addDaysIso(string $iso, int $days): string
    {
        return self::pureDate($iso)->addDays($days)->format('Y-m-d');
    }

    /** Início do dia local (SP) como instante UTC. */
    public static function spDayStart(string $iso): Carbon
    {
        return self::pureDate($iso)->addMilliseconds(self::SP_OFFSET_MS);
    }

    /**
     * Instante em que o alerta interno vence: antecedência sobre o início ou sobre as 8h (SP) da data.
     * Toda gravação que altera início, data ou antecedência precisa regravar `alertAt` com este cálculo.
     *
     * @param array{startAt?: ?Carbon, dueDate?: ?Carbon, alertAmount?: ?int, alertUnit?: ?string} $a
     */
    public static function computeAlertAt(array $a): ?Carbon
    {
        if (($a['alertAmount'] ?? null) === null) {
            return null;
        }
        $base = $a['startAt'] ?? null;
        if (! $base && ! empty($a['dueDate'])) {
            $base = self::spDayStart(self::isoOf($a['dueDate']))->addHours(8);
        }
        if (! $base) {
            return null;
        }

        return $base->copy()->subMilliseconds($a['alertAmount'] * (($a['alertUnit'] ?? null) === 'HOURS' ? 3600000 : 86400000));
    }

    /** Próxima segunda-feira (estritamente após hoje). */
    public static function nextMondayIso(?string $todayIso = null): string
    {
        $todayIso ??= self::spToday();
        $dow = (int) self::pureDate($todayIso)->format('w');
        $add = ((8 - $dow) % 7) ?: 7;

        return self::addDaysIso($todayIso, $add);
    }

    private static function addMonthsClamped(Carbon $base, int $months): Carbon
    {
        return $base->copy()->utc()->addMonthsNoOverflow($months);
    }

    /**
     * Instantes das ocorrências (exceto a primeira) de uma série recorrente a partir de `start`, até `limit` (inclusive).
     *
     * @return list<Carbon>
     */
    public static function occurrencesAfter(Carbon $start, string $rule, Carbon $limit, int $max = 400): array
    {
        $out = [];
        if ($rule === 'WEEKDAYS') {
            $cur = $start->copy();
            while (count($out) < $max) {
                $cur = $cur->copy()->addDays(1);
                $dow = (int) $cur->copy()->utc()->subMilliseconds(self::SP_OFFSET_MS)->format('w');
                if ($dow === 0 || $dow === 6) {
                    continue;
                }
                if ($cur->gt($limit)) {
                    break;
                }
                $out[] = $cur;
            }

            return $out;
        }
        for ($n = 1; $n <= $max; $n++) {
            $d = match ($rule) {
                'DAILY' => $start->copy()->addDays($n),
                'WEEKLY' => $start->copy()->addDays($n * 7),
                'BIWEEKLY' => $start->copy()->addDays($n * 14),
                'MONTHLY' => self::addMonthsClamped($start, $n),
                'QUARTERLY' => self::addMonthsClamped($start, 3 * $n),
                'SEMIANNUAL' => self::addMonthsClamped($start, 6 * $n),
                'YEARLY' => self::addMonthsClamped($start, 12 * $n),
                default => null,
            };
            if ($d === null) {
                return $out;
            }
            if ($d->gt($limit)) {
                break;
            }
            $out[] = $d;
        }

        return $out;
    }

    /** Filtro de processos/casos visíveis ao membro (Permissions::canViewMatter). */
    public static function visibleMatterWhere(MemberCtx $m): Closure
    {
        return static function ($q) use ($m) {
            $q->whereNull('deletedAt');
            self::applyMatterRule($q, $m);
        };
    }

    private static function applyMatterRule($q, MemberCtx $m): void
    {
        if ($m->profile === 'COORDINATOR' && $m->isAdmin) {
            return;
        }
        $q->where(static function ($w) use ($m) {
            $w->where('visibility', 'PUBLIC')->orWhere('createdById', $m->userId)->orWhere('responsibleId', $m->userId);
            if ($m->teamIds !== []) {
                $w->orWhere(static fn ($t) => $t->where('visibility', 'TEAM')->whereIn('teamId', $m->teamIds));
            }
        });
    }

    /** Atividades de que os usuários respondem: diretamente ou por uma equipe responsável. @param list<string> $userIds */
    public static function responsibleWhere(array $userIds): Closure
    {
        return static fn ($q) => $q->whereIn('responsibleId', $userIds)
            ->orWhereHas('responsibleTeam', static fn ($t) => $t->whereHas('members', static fn ($m) => $m->whereIn('userId', $userIds)));
    }

    /** Atividades de que o membro responde (ele mesmo ou uma de suas equipes). */
    public static function myResponsibleWhere(MemberCtx $m): Closure
    {
        return static function ($q) use ($m) {
            $q->where('responsibleId', $m->userId);
            if ($m->teamIds !== []) {
                $q->orWhereIn('responsibleTeamId', $m->teamIds);
            }
        };
    }

    /**
     * Quem responde pela atividade: o usuário responsável ou os membros da equipe responsável.
     *
     * @return list<string>
     */
    public static function responsibleUserIds(?string $responsibleId, ?string $responsibleTeamId = null): array
    {
        if ($responsibleId) {
            return [$responsibleId];
        }
        if (! $responsibleTeamId) {
            return [];
        }

        return TeamMember::query()->where('teamId', $responsibleTeamId)->pluck('userId')->all();
    }

    /** Item sem processo é público, com processo segue o processo; o desvinculado de processo restrito excluído segue restrito. */
    private static function applyMatterLink($q, MemberCtx $m): void
    {
        $q->where(static fn ($w) => $w->whereNull('matterId')->whereNull('restrictedMatterId'))
            ->orWhere(static fn ($w) => $w->whereNull('matterId')->whereHas('restrictedMatter', static fn ($r) => self::applyMatterRule($r, $m)))
            ->orWhereHas('matter', self::visibleMatterWhere($m));
    }

    /** Atendimentos visíveis: mesma regra dos documentos. */
    public static function visibleConsultationWhere(MemberCtx $m): Closure
    {
        return static fn ($q) => self::applyMatterLink($q, $m);
    }

    private static function applyConsultationLink($q, MemberCtx $m): void
    {
        $q->where(static fn ($w) => $w->whereNull('consultationId')->orWhereHas('consultation', self::visibleConsultationWhere($m)));
    }

    /** Atividades visíveis: sem processo ou com processo visível, e sem atendimento oculto. */
    public static function visibleActivityWhere(MemberCtx $m): Closure
    {
        return static function ($q) use ($m) {
            $q->where(static fn ($w) => self::applyMatterLink($w, $m));
            self::applyConsultationLink($q, $m);
        };
    }

    /** Documentos visíveis: mesma regra das atividades. */
    public static function visibleDocumentWhere(MemberCtx $m): Closure
    {
        return self::visibleActivityWhere($m);
    }

    /** Envelopes visíveis: quem não pode ver um dos documentos não vê o envelope. */
    public static function visibleEnvelopeDocumentsWhere(MemberCtx $m): Closure
    {
        return static function ($q) use ($m) {
            $visible = static fn ($d) => $d->whereNull('deletedAt')->where(self::visibleDocumentWhere($m));
            $q->whereHas('document', $visible)
                ->whereDoesntHave('documents', static fn ($link) => $link->whereDoesntHave('document', $visible));
        };
    }

    /**
     * Honorários e despesas visíveis. Quem tem o módulo financeiro fica isento:
     * a fatura e os lançamentos reúnem todos os itens do cliente.
     */
    public static function visibleBillingWhere(MemberCtx $m): Closure
    {
        return static function ($q) use ($m) {
            if ($m->canAccessFinancial) {
                return;
            }
            $q->where(static fn ($w) => $w->whereNull('matterId')->orWhereHas('matter', self::visibleMatterWhere($m)));
            self::applyConsultationLink($q, $m);
        };
    }

    public static function activityLink(string $id, string $type): string
    {
        return ($type === 'TASK' ? '/app/workspace' : '/app/calendar')."?activity=$id";
    }

    /** Coluna "A Fazer" do quadro padrão; sem ela, a primeira coluna que não conclui. @param iterable<object> $columns */
    public static function pickDefaultKanbanColumn(iterable $columns): ?object
    {
        $key = static fn (string $name) => strtolower(trim((string) preg_replace('/\p{Mn}/u', '', (string) \Normalizer::normalize($name, \Normalizer::FORM_D))));
        $fallback = null;
        foreach ($columns as $column) {
            if ($key($column->name) === 'a fazer') {
                return $column;
            }
            if ($fallback === null && $column->mapsToStatus !== 'DONE') {
                $fallback = $column;
            }
        }

        return $fallback;
    }

    /**
     * Posição padrão no CRM de uma atividade nova: fim da coluna "A Fazer" do quadro padrão do escritório.
     *
     * @return array{kanbanBoardId?: string, kanbanColumnId?: string, kanbanPosition?: int}
     */
    public static function defaultKanbanPlacement(?string $tenantId = null): array
    {
        $board = KanbanBoard::query()
            ->when($tenantId, static fn ($q) => $q->where('tenantId', $tenantId))
            ->with(['columns' => static fn ($q) => $q->orderBy('position')])
            ->orderByDesc('isDefault')->orderBy('createdAt')->first();
        $column = $board ? self::pickDefaultKanbanColumn($board->columns) : null;
        if (! $board || ! $column) {
            return [];
        }
        $max = Activity::query()->where('kanbanColumnId', $column->id)->whereNull('deletedAt')->max('kanbanPosition');

        return ['kanbanBoardId' => $board->id, 'kanbanColumnId' => $column->id, 'kanbanPosition' => ($max ?? -1) + 1];
    }

    /** Posições seguidas no fim da coluna padrão para criar várias atividades em sequência. */
    public static function defaultKanbanPlacements(?string $tenantId = null): Closure
    {
        $first = null;
        $offset = 0;

        return static function () use (&$first, &$offset, $tenantId) {
            $first ??= self::defaultKanbanPlacement($tenantId);
            if (empty($first['kanbanColumnId'])) {
                return [];
            }
            $placement = $first;
            $placement['kanbanPosition'] += $offset++;

            return $placement;
        };
    }
}
