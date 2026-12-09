import { Card as CalendarCard } from '@orvya/ui/shadcn/card';
import { Tooltip } from '@orvya/ui';
import { Banner } from '@orvya/ui';
import { combineDateTime, splitDateTime, todayIso, isCivilDate } from '@/lib/format';
import { Permissions } from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { DEFAULT_PAGE_SIZE, Pagination } from '@orvya/ui';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ACTIVITY_STATUS_LABEL, ACTIVITY_TYPE_LABEL, ACTIVITY_TYPES, type ActivityType } from '@orvya/shared';
import {
  Icon,
  Button,
  Checkbox,
  Chip,
  Dropdown,
  EmptyState,
  FilterButton,
  FilterChips,
  FilterPanel,
  FilterSection,
  PageHeader,
  PeriodNav,
  RadioGroup,
  Skeleton,
  Segmented,
  useToast,
  useConfirm,
} from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { useMembers } from '@/lib/lookups';
import {
  TYPE_COLOR,
  invalidateActivities,
  whenLabel,
  type Activity,
  type Page,
} from '@/modules/activities/api';
import { ActivityList } from '@/modules/activities/ActivityList';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';

import { AddActionButton } from '@/components/AddButton';
/* Classes compartilhadas da agenda (doc 01 §3.4; doc 02 §4.17; screenshot 12). */
/** Fundo claro com a cor do tipo da atividade (`--type-color`) e faixa à esquerda. */
/** Borda ao redor da grade da semana e do mês; o cabeçalho com a data e as setas fica de fora. */
const gridFrame = 'overflow-hidden rounded-none border border-border';
const typeTint =
  'border-l-[3px] border-l-[var(--type-color)] bg-[color-mix(in_srgb,var(--type-color)_15%,var(--background))]';
/** Atividade sem horário (linha "Dia todo" e mês). */
/** Hover das atividades: mantém o fundo da cor do tipo, um pouco mais escuro. */
const chipHover =
  'hover:brightness-[0.97] hover:bg-[color-mix(in_srgb,var(--type-color)_15%,var(--background))] hover:text-foreground dark:hover:bg-muted/50';
const chipEv = cn(
  'block h-auto w-full justify-start overflow-hidden rounded-sm px-2 py-0.5 text-left text-xs text-ellipsis whitespace-nowrap text-foreground md:text-sm',
  chipHover,
  typeTint,
);
/**
 * Atividade no mês e no "Dia todo" do dia e da semana: etiqueta de cantos levemente arredondados (6 px, desde 28/11/2026;
 * antes, pílula), sem a faixa lateral, com texto menor.
 */
const chipPill = cn(chipEv, 'flex items-center gap-1 rounded-md border-l-0 py-1 text-xs md:text-xs');
const strike = 'text-muted-foreground line-through';
/** Concluída/cancelada aparece só riscada na grade: o texto oculto leva a situação ao nome acessível. */
const statusNote = (a: { status: keyof typeof ACTIVITY_STATUS_LABEL }) =>
  a.status !== 'OPEN' ? <span className="sr-only">{` (${ACTIVITY_STATUS_LABEL[a.status]})`}</span> : null;
const activityTitle = 'activity-title calendar-activity-title min-w-0 truncate text-xs';
/** Horário ao lado do título nas atividades com hora marcada. */
function ActivityTime({ a }: { a: Activity }) {
  return (
    <span className="shrink-0 self-center text-xs leading-none font-normal tabular">
      {whenLabel(a).slice(11, 16)}
    </span>
  );
}
/** Coluna das horas à esquerda da grade. */
const gutter =
  'relative w-11 flex-none px-1 py-2 text-center text-sm leading-[1.2] text-muted-foreground md:w-14';
/** No celular a grade da semana rola na horizontal: a coluna das horas fica presa à esquerda, acima das atividades. */
const stickyGutter = 'max-md:sticky max-md:left-0 max-md:z-[5] max-md:bg-background';

type View = 'list' | 'week' | 'month';
const VIEW_LABEL: Record<View, string> = { list: 'Lista', week: 'Semana', month: 'Mês' };
const HOUR_PX = 60;
const DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
const isoAdd = (iso: string, n: number) =>
  new Date(d0(iso).getTime() + n * 86400000).toISOString().slice(0, 10);
const spNow = () => {
  const p = splitDateTime(new Date().toISOString());
  return new Date(`${p.date}T${p.time}:00Z`);
};
const todaySp = todayIso;
const dow = (iso: string) => d0(iso).getUTCDay();
const startOfWeek = (iso: string) => isoAdd(iso, -dow(iso));
const startOfMonth = (iso: string) => `${iso.slice(0, 8)}01`;
const endOfMonth = (iso: string) => {
  const d = d0(iso);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};
const addMonths = (iso: string, n: number) => {
  const d = d0(startOfMonth(iso));
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 10);
};
const longDate = (iso: string) =>
  `${Number(iso.slice(8, 10))} de ${MONTHS[Number(iso.slice(5, 7)) - 1]} de ${iso.slice(0, 4)}`;
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** Minutos desde a meia-noite (SP) de um instante. */
const minutesOf = (iso: string) => {
  const [hours, minutes] = splitDateTime(iso).time.split(':').map(Number);
  return hours * 60 + minutes;
};
const spInstant = (dateIso: string, minutes: number) =>
  combineDateTime(
    dateIso,
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
  );
const isTimed = (a: Activity) => (a.type === 'EVENT' || a.type === 'HEARING') && !!a.startAt && !a.allDay;

function rangeOf(view: View, date: string) {
  if (view === 'week') return { from: startOfWeek(date), to: isoAdd(startOfWeek(date), 6) };
  if (view === 'month')
    return { from: startOfWeek(startOfMonth(date)), to: isoAdd(startOfWeek(endOfMonth(date)), 6) };
  return { from: startOfMonth(date), to: endOfMonth(date) };
}

export default function CalendarPage() {
  const me = useMe();
  const perms = usePerms();
  const quickAdd = useQuickAdd();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const { members } = useMembers();
  const [params, setParams] = useSearchParams();
  // Sem visão na URL, a agenda abre sempre "Por semana".
  const view = (
    ['week', 'month', 'list'].includes(params.get('view') ?? '') ? params.get('view') : 'week'
  ) as View;
  const date = isCivilDate(params.get('date') ?? '') ? params.get('date')! : todaySp();
  const overdueMode = params.get('status') === 'OVERDUE';
  const setParam = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    if ('date' in patch || 'view' in patch) {
      p.delete('from');
      p.delete('to');
    }
    if (['date', 'view', 'filters', 'status'].some((key) => key in patch)) p.delete('calendar.page');
    for (const [k, v] of Object.entries(patch)) v === null ? p.delete(k) : p.set(k, v);
    setParams(p, { replace: true });
  };

  // Apenas filtros aplicados ficam na URL; os popovers continuam com rascunho local.
  const defaults = {
    people: [] as string[],
    roles: ['RESPONSIBLE', 'PARTICIPANT', 'CREATOR'],
    types: [...ACTIVITY_TYPES],
    status: 'OPEN',
  };
  let applied = defaults;
  try {
    const parsed = JSON.parse(params.get('filters') ?? 'null');
    if (
      parsed &&
      Array.isArray(parsed.people) &&
      parsed.people.length <= 200 &&
      parsed.people.every((id: unknown) => typeof id === 'string' && id.length <= 100) &&
      Array.isArray(parsed.roles) &&
      parsed.roles.every((role: string) => defaults.roles.includes(role)) &&
      Array.isArray(parsed.types) &&
      parsed.types.every((type: ActivityType) => (ACTIVITY_TYPES as readonly string[]).includes(type)) &&
      ['OPEN', 'DONE', 'CANCELED', 'ALL'].includes(parsed.status)
    )
      applied = parsed;
  } catch {
    /* URL inválida usa os filtros padrão. */
  }
  const { people, roles, types, status } = applied;

  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const hasCustomRange = view === 'list' && isCivilDate(from) && isCivilDate(to) && from <= to;
  const range = hasCustomRange ? { from, to } : rangeOf(view, date);
  const filters = {
    view: 'calendar',
    from: overdueMode ? undefined : range.from,
    to: overdueMode ? undefined : range.to,
    types: types.length && types.length < 4 ? types.join(',') : undefined,
    status: overdueMode ? 'OVERDUE' : status === 'ALL' ? undefined : status,
    people: people.length ? people.join(',') : undefined,
    roles: people.length && roles.length < 3 ? roles.join(',') : undefined,
  };
  const listQ = useQuery({
    queryKey: ['activities', 'calendar', filters],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Page<Activity>>('/activities', filters, { signal }),
  });
  const anyQ = useQuery({
    queryKey: ['activities', 'any'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Page<Activity>>('/activities', { limit: 1 }, { signal }),
    staleTime: 60_000,
  });
  const items = listQ.data?.items ?? [];
  const byDay = useMemo(() => {
    const m = new Map<string, Activity[]>();
    for (const a of items) if (a.dueDate) m.set(a.dueDate, [...(m.get(a.dueDate) ?? []), a]);
    return m;
  }, [items]);

  const open = (id: string) => setParam({ activity: id });
  const move = (dir: -1 | 1) => {
    const next = view === 'week' ? isoAdd(date, 7 * dir) : addMonths(date, dir);
    setParam({ date: next });
  };
  const pendingMoves = useRef(new Set<string>());
  const reschedule = async (a: Activity, body: Record<string, unknown>) => {
    if (
      perms.readOnly ||
      !perms.member ||
      !Permissions.canEditActivity(perms.member, a) ||
      pendingMoves.current.has(a.id)
    )
      return;
    if (a.recurrenceParentId || a.recurrenceRule) {
      quickAdd(a.type, { editId: a.id });
      return;
    }
    pendingMoves.current.add(a.id);
    try {
      if (a.type === 'DEADLINE' || a.type === 'HEARING') {
        const next = { ...a, ...body } as Activity;
        if (
          !(await confirm({
            title: `Reagendar ${ACTIVITY_TYPE_LABEL[a.type].toLowerCase()}`,
            message: `${a.title}. De ${whenLabel(a)} para ${whenLabel(next)}.`,
            confirmLabel: 'Reagendar',
          }))
        )
          return;
      }
      await api.patch(`/activities/${a.id}/quick`, body);
      invalidateActivities(qc);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      pendingMoves.current.delete(a.id);
    }
  };

  const title = overdueMode
    ? 'Atividades atrasadas'
    : hasCustomRange && from === to
      ? date === todaySp()
        ? `Hoje, ${longDate(date)}`
        : longDate(date)
      : view === 'week' || hasCustomRange
        ? `${shortDate(range.from)} – ${shortDate(range.to)}/${range.to.slice(0, 4)}`
        : `${MONTHS[Number(date.slice(5, 7)) - 1]} de ${date.slice(0, 4)}`;

  const addItems = ACTIVITY_TYPES.map((t) => ({
    label: ACTIVITY_TYPE_LABEL[t],
    onClick: () => quickAdd(t, { date }),
    hidden: !perms.canCreateActivity(t),
  }));
  const activeMembers = members.filter((m) => m.status === 'ACTIVE');
  const peopleLabel =
    people.length === 1 && people[0] === me.user.id
      ? 'minhas atribuições'
      : people
          .map((id) =>
            id === me.user.id ? 'eu' : (members.find((m) => m.userId === id)?.name ?? 'pessoa removida'),
          )
          .join(', ');
  const typeLabel = types.map((t) => TYPE_PLURAL[t]).join(', ');

  if (anyQ.data && anyQ.data.total === 0)
    return (
      <>
        {listQ.data && listQ.data.total !== undefined && listQ.data.total > items.length && (
          <Banner tone="warning">
            Exibindo {items.length} de {listQ.data.total} atividades. Reduza o período ou aplique filtros para
            consultar as demais.
          </Banner>
        )}
        <PageHeader title="Agenda" />
        <EmptyState
          illustration="calendar"
          title="Gerencie todas as atividades do seu escritório"
          action={
            <Dropdown
              trigger={(tp) => (
                <Button icon={<Icon name="plus" />} {...tp}>
                  Adicionar atividade
                </Button>
              )}
              items={addItems}
            />
          }
        />
      </>
    );

  return (
    <>
      <PageHeader
        title="Agenda"
        actions={
          <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2 max-sm:gap-x-2">
            <Dropdown
              align="end"
              trigger={(tp) => <AddActionButton text="Adicionar atividade" {...tp} />}
              items={addItems}
            />
          </div>
        }
      />

      {/* Uma coluna só (desde 29/11/2026, à noite; antes, controles numa coluna à esquerda): na primeira linha a
          visualização (Lista, Semana, Mês), o "Filtrar" (só ícone; atribuição, pessoas e situação) e o "Exibir" (tipos de
          atividade); ao lado, o período entre as setas; abaixo, os selos dos filtros ativos e as atividades. */}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-3" role="group" aria-label="Controles da agenda">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented<View>
              ariaLabel="Visualização da agenda"
              value={view}
              onChange={(v) => setParam({ view: v, status: null })}
              options={(Object.keys(VIEW_LABEL) as View[]).map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
            />
            <FilterButton
              title="Filtros da agenda"
              panelClassName="max-h-[min(760px,88dvh,var(--radix-popover-content-available-height))]"
              count={0}
            >
              {(close) => (
                <CalendarFiltersPanel
                  part="filter"
                  members={activeMembers}
                  meId={me.user.id}
                  value={{ people, roles, types, status }}
                  onCancel={close}
                  onApply={(next) => {
                    // Mudar tipos ou situação sai da visão "atrasadas"; mudar só as pessoas a mantém.
                    const narrowed = next.status !== status || next.types.join() !== types.join();
                    setParam({
                      filters: JSON.stringify({ ...applied, ...next }),
                      ...(narrowed ? { status: null } : {}),
                    });
                    close();
                  }}
                />
              )}
            </FilterButton>
            <FilterButton label="Exibir" title="Tipos de atividade exibidos" count={0}>
              {(close) => (
                <CalendarFiltersPanel
                  part="show"
                  members={activeMembers}
                  meId={me.user.id}
                  value={{ people, roles, types, status }}
                  onCancel={close}
                  onApply={(next) => {
                    // Mudar tipos ou situação sai da visão "atrasadas"; mudar só as pessoas a mantém.
                    const narrowed = next.status !== status || next.types.join() !== types.join();
                    setParam({
                      filters: JSON.stringify({ ...applied, ...next }),
                      ...(narrowed ? { status: null } : {}),
                    });
                    close();
                  }}
                />
              )}
            </FilterButton>
            {/* O período entre as setas fica ao lado do "Exibir" (desde 05/12/2026; antes, numa linha própria acima do calendário). */}
            <PeriodNav
              className="[&_[data-slot=button]]:size-7 [&_[data-slot=button]]:min-w-7 [&_[data-slot=button]]:text-muted-foreground [&_[data-slot=button]:hover]:bg-transparent! [&_[data-slot=button]:hover]:text-foreground pointer-coarse:[&_[data-slot=button]]:size-9 [&_[data-slot=button]_[data-symbol]]:size-6!"
              label={title.charAt(0).toLocaleUpperCase('pt-BR') + title.slice(1)}
              onPrevious={() => move(-1)}
              onNext={() => move(1)}
              disabled={overdueMode}
            />
          </div>
          <FilterChips className="items-center">
            {people.length > 0 && (
              <Chip
                filter
                onRemove={() =>
                  setParam({ filters: JSON.stringify({ ...applied, people: [], roles: defaults.roles }) })
                }
              >{`Pessoas: ${peopleLabel}`}</Chip>
            )}
            {types.length < ACTIVITY_TYPES.length && (
              <Chip
                filter
                onRemove={() =>
                  setParam({
                    filters: JSON.stringify({ ...applied, types: [...ACTIVITY_TYPES] }),
                    status: null,
                  })
                }
              >{`Exibir: ${typeLabel}`}</Chip>
            )}
            {status !== 'ALL' && (
              <Chip
                filter
                onRemove={() =>
                  setParam({ filters: JSON.stringify({ ...applied, status: 'ALL' }), status: null })
                }
              >{`Situação: ${STATUS_LABEL[status] ?? status}`}</Chip>
            )}
            {overdueMode && (
              <Button variant="link" size="sm" onClick={() => setParam({ status: null })}>
                Limpar filtro de atrasadas
              </Button>
            )}
          </FilterChips>
        </div>

        <section className="min-w-0" aria-label="Calendário">
          <CalendarCard
            className={cn(
              'min-w-0 gap-0 overflow-hidden rounded-none border-0 pt-0 shadow-none ring-0',
              view === 'list' && 'py-0',
            )}
            aria-label="Calendário"
          >
            {listQ.isError ? (
              <ErrorCard error={listQ.error} onRetry={() => listQ.refetch()} />
            ) : listQ.isLoading ? (
              <div className="p-4">
                <Skeleton height={40} count={6} />
              </div>
            ) : view === 'week' ? (
              <TimeGrid
                days={Array.from({ length: 7 }, (_, i) => isoAdd(range.from, i))}
                byDay={byDay}
                onOpen={open}
                onReschedule={reschedule}
                onCreate={(d, time) => quickAdd('EVENT', { date: d, time })}
              />
            ) : view === 'month' ? (
              <MonthGrid
                date={date}
                byDay={byDay}
                onOpen={open}
                onDay={(d) => setParam({ view: 'week', date: d })}
                onReschedule={reschedule}
              />
            ) : (
              <ListView key={JSON.stringify(filters)} items={items} onOpen={open} />
            )}
          </CalendarCard>
        </section>
      </div>
    </>
  );
}

/** Atividades por dia na visão mensal (desde 29/11/2026; antes, 4): as demais ficam no link "+ N atividades". */
const MONTH_DAY_MAX = 3;
const ROLES = ['RESPONSIBLE', 'PARTICIPANT', 'CREATOR'];
const TYPE_PLURAL: Record<ActivityType, string> = {
  TASK: 'Tarefas',
  EVENT: 'Eventos',
  DEADLINE: 'Prazos',
  HEARING: 'Audiências',
  RECORD: 'Registros',
};
const STATUS_OPTIONS = [
  { value: 'OPEN', label: 'A concluir' },
  { value: 'DONE', label: 'Concluídas' },
  { value: 'CANCELED', label: 'Canceladas' },
  { value: 'ALL', label: 'Todas' },
];
const STATUS_LABEL: Record<string, string> = Object.fromEntries(
  STATUS_OPTIONS.map((o) => [o.value, o.label]),
);

interface CalendarFilters {
  people: string[];
  roles: string[];
  types: ActivityType[];
  status: string;
}

/** Painel único dos filtros da agenda: atribuição, pessoas, tipos e situação, aplicados juntos (o mesmo `FilterButton` das listagens). */
function CalendarFiltersPanel({
  part,
  members,
  meId,
  value,
  onApply,
  onCancel,
}: {
  part: 'filter' | 'show';
  members: { userId: string; name: string }[];
  meId: string;
  value: CalendarFilters;
  onApply: (next: CalendarFilters) => void;
  onCancel: () => void;
}) {
  const [p, setP] = useState(value.people);
  const [r, setR] = useState(value.roles);
  const [t, setT] = useState(value.types);
  const [st, setSt] = useState(value.status);
  const toggle = <T,>(arr: T[], v: T, on: boolean) => (on ? [...arr, v] : arr.filter((x) => x !== v));
  return (
    <FilterPanel
      className={part === 'show' ? 'w-[360px]' : 'w-[600px]'}
      onCancel={onCancel}
      onApply={() =>
        onApply({
          people: p,
          roles: r.length ? r : ROLES,
          types: t.length ? t : [...ACTIVITY_TYPES],
          status: st,
        })
      }
    >
      {part === 'filter' && (
        <>
          <FilterSection title="Atribuição">
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <Checkbox
                label="Responsáveis"
                checked={r.includes('RESPONSIBLE')}
                onCheckedChange={(checked) => setR(toggle(r, 'RESPONSIBLE', checked === true))}
              />
              <Checkbox
                label="Envolvidos"
                checked={r.includes('PARTICIPANT')}
                onCheckedChange={(checked) => setR(toggle(r, 'PARTICIPANT', checked === true))}
              />
              <Checkbox
                label="Quem criou"
                checked={r.includes('CREATOR')}
                onCheckedChange={(checked) => setR(toggle(r, 'CREATOR', checked === true))}
              />
            </div>
          </FilterSection>
          <FilterSection
            title="Pessoas"
            action={
              <Button
                variant="link"
                type="button"
                onClick={() => setP([meId])}
                className="text-left whitespace-normal"
              >
                Desmarcar as outras
              </Button>
            }
          >
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 max-sm:grid-cols-1">
              <Checkbox
                label="Todas as pessoas"
                checked={!p.length}
                onCheckedChange={(checked) => setP(checked === true ? [] : [meId])}
              />
              {members.map((m) => (
                <Checkbox
                  key={m.userId}
                  label={m.userId === meId ? `${m.name} (eu)` : m.name}
                  checked={p.includes(m.userId)}
                  onCheckedChange={(checked) => setP(toggle(p, m.userId, checked === true))}
                />
              ))}
            </div>
          </FilterSection>
        </>
      )}
      {part === 'show' && (
        <FilterSection title="Tipos de atividade">
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {ACTIVITY_TYPES.map((x) => (
              <Checkbox
                key={x}
                label={TYPE_PLURAL[x]}
                checked={t.includes(x)}
                onCheckedChange={(checked) => setT(checked === true ? [...t, x] : t.filter((y) => y !== x))}
              />
            ))}
          </div>
        </FilterSection>
      )}
      {part === 'filter' && (
        <FilterSection title="Status">
          <RadioGroup ariaLabel="Status" value={st} onChange={setSt} options={STATUS_OPTIONS} />
        </FilterSection>
      )}
    </FilterPanel>
  );
}

interface Placed {
  a: Activity;
  top: number;
  height: number;
  col: number;
  cols: number;
}

/** Distribui eventos sobrepostos em colunas lado a lado. */
function layoutDay(list: Activity[]): Placed[] {
  const evs = list
    .filter(isTimed)
    .map((a) => {
      const start = minutesOf(a.startAt!);
      const endRaw = a.endAt ? minutesOf(a.endAt) : start + 60;
      const end =
        a.endAt && a.endAt.slice(0, 10) !== a.startAt!.slice(0, 10) && endRaw < start
          ? 24 * 60
          : Math.max(endRaw, start + 30);
      return { a, start, end };
    })
    .sort((x, y) => x.start - y.start || y.end - x.end);
  const out: Placed[] = [];
  let group: typeof evs = [];
  let groupEnd = -1;
  const flush = () => {
    const colsEnd: number[] = [];
    const placed = group.map((e) => {
      let c = colsEnd.findIndex((end) => end <= e.start);
      if (c < 0) {
        c = colsEnd.length;
        colsEnd.push(e.end);
      } else colsEnd[c] = e.end;
      return { e, c };
    });
    for (const { e, c } of placed)
      out.push({
        a: e.a,
        top: (e.start / 60) * HOUR_PX,
        height: Math.max(22, ((e.end - e.start) / 60) * HOUR_PX - 2),
        col: c,
        cols: colsEnd.length,
      });
    group = [];
  };
  for (const e of evs) {
    if (e.start >= groupEnd && group.length) flush();
    group.push(e);
    groupEnd = Math.max(groupEnd, e.end);
  }
  if (group.length) flush();
  return out;
}

/** Limita cada hora de início separadamente, preservando os horários reais na grade. */
function limitHourlyActivities(list: Activity[]) {
  const counts = new Map<number, number>();
  const visible = list
    .filter(isTimed)
    .sort((a, b) => minutesOf(a.startAt!) - minutesOf(b.startAt!))
    .filter((a) => {
      const hour = Math.floor(minutesOf(a.startAt!) / 60);
      const count = (counts.get(hour) ?? 0) + 1;
      counts.set(hour, count);
      return count <= 4;
    });
  return {
    visible,
    overflow: [...counts]
      .filter(([, count]) => count > 4)
      .map(([hour, count]) => ({ hour, count: count - 4 })),
  };
}

function useDayListHref() {
  const [params] = useSearchParams();
  return (day: string) => {
    const next = new URLSearchParams(params);
    next.set('view', 'list');
    next.set('date', day);
    next.set('from', day);
    next.set('to', day);
    next.delete('calendar.page');
    return { search: `?${next}` };
  };
}

function TimeGrid({
  days,
  byDay,
  onOpen,
  onReschedule,
  onCreate,
}: {
  days: string[];
  byDay: Map<string, Activity[]>;
  onOpen: (id: string) => void;
  onReschedule: (a: Activity, body: Record<string, unknown>) => void;
  onCreate: (date: string, time?: string) => void;
}) {
  const perms = usePerms();
  const canMove = (activity: Activity) =>
    !perms.readOnly &&
    !!perms.member &&
    Permissions.canEditActivity(perms.member, activity) &&
    activity.status === 'OPEN';
  const dayListHref = useDayListHref();
  const hourlyByDay = new Map(days.map((day) => [day, limitHourlyActivities(byDay.get(day) ?? [])]));
  const [now, setNow] = useState(spNow());
  const today = todaySp();
  const drag = useRef<{ a: Activity; offsetMin: number } | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(spNow()), 60_000);
    return () => clearInterval(t);
  }, []);
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  const multi = days.length > 1;
  // Com rolagem horizontal (celular), a semana abre com o dia de hoje logo após a coluna das horas.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const frame = scroller.current;
    const column = frame?.querySelector<HTMLElement>('[data-today]');
    if (!frame || !column || frame.scrollWidth <= frame.clientWidth) return;
    const gutterWidth = frame.querySelector<HTMLElement>('[data-gutter]')?.offsetWidth ?? 0;
    frame.scrollLeft +=
      column.getBoundingClientRect().left - frame.getBoundingClientRect().left - gutterWidth;
  }, [days[0], today]);
  // A grade rola dentro da moldura (desde 29/11/2026), com a linha dos dias e a do dia todo presas no topo. Ao abrir e
  // ao trocar de semana, a rolagem põe o horário atual no centro da área visível das horas.
  // A barra de rolagem só aparece enquanto a grade rola e some 1 s depois da última rolagem (desde 29/11/2026).
  const [scrolling, setScrolling] = useState(false);
  const scrollIdle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (scrollIdle.current) clearTimeout(scrollIdle.current);
    },
    [],
  );
  const onGridScroll = () => {
    setScrolling(true);
    if (scrollIdle.current) clearTimeout(scrollIdle.current);
    scrollIdle.current = setTimeout(() => setScrolling(false), 1000);
  };
  const pinned = useRef<HTMLDivElement>(null);
  const hours = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const frame = scroller.current;
    if (!frame || !hours.current) return;
    const current = spNow();
    const minutes = current.getUTCHours() * 60 + current.getUTCMinutes();
    const top = pinned.current?.offsetHeight ?? 0;
    frame.scrollTop = Math.max(
      0,
      hours.current.offsetTop + (minutes / 60) * HOUR_PX - top - (frame.clientHeight - top) / 2,
    );
  }, [days[0]]);

  const dropOnColumn = (e: DragEvent<HTMLDivElement>, day: string) => {
    e.preventDefault();
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const minutes = Math.max(
      0,
      Math.min(24 * 60 - 15, Math.round(((y / HOUR_PX) * 60 - d.offsetMin) / 15) * 15),
    );
    if (isTimed(d.a)) {
      const dur = d.a.endAt ? new Date(d.a.endAt).getTime() - new Date(d.a.startAt!).getTime() : 3600000;
      const startAt = spInstant(day, minutes);
      onReschedule(d.a, { startAt, endAt: new Date(new Date(startAt).getTime() + dur).toISOString() });
    } else onReschedule(d.a, { dueDate: day });
  };

  return (
    // No celular as sete colunas ficariam com ~44 px: a grade ganha largura mínima e rola também na horizontal dentro da moldura.
    // `relative`: textos ocultos (sr-only, absolutos) dentro da grade ficam presos à moldura em vez de alargar a página.
    <div
      ref={scroller}
      data-scrolling={scrolling || undefined}
      onScroll={onGridScroll}
      className="auto-hide-scrollbar relative h-[max(20rem,calc(100dvh-20rem))] overflow-auto overscroll-contain"
    >
      <div className={cn('flex flex-col', multi && 'max-md:min-w-[calc(2.75rem+7*6.5rem)]')}>
        <div ref={pinned} className="sticky top-0 z-[6] bg-background">
          {/* Linha dos dias sem bordas (desde 29/11/2026): a moldura e as divisórias começam na linha do dia todo. */}
          {multi && (
            <div className="flex border-x border-transparent">
              <div data-gutter className={cn(gutter, stickyGutter)} />
              {days.map((d) => (
                <div
                  key={d}
                  data-today={d === today || undefined}
                  className="flex flex-1 flex-col items-center py-2 text-sm text-muted-foreground"
                >
                  <span>{DOW[dow(d)]}</span>
                  <span
                    aria-current={d === today ? 'date' : undefined}
                    className="inline-flex size-6 items-center justify-center rounded-full text-base font-normal text-foreground"
                  >
                    {Number(d.slice(8, 10))}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="flex border border-border">
            <div className={cn(gutter, stickyGutter, 'text-xs')}>Dia todo</div>
            {days.map((d) => {
              const allDay = (byDay.get(d) ?? []).filter((a) => !isTimed(a));
              return (
                <div
                  key={d}
                  className="flex min-h-11 min-w-0 flex-1 flex-col gap-1 border-l border-border p-1"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const x = drag.current;
                    drag.current = null;
                    if (x && !isTimed(x.a)) onReschedule(x.a, { dueDate: d });
                  }}
                >
                  {allDay.slice(0, 4).map((a) => (
                    <Tooltip key={a.id} content={`${ACTIVITY_TYPE_LABEL[a.type]}: ${a.title}`}>
                      <ShadButton
                        variant={null}
                        draggable={canMove(a)}
                        onDragStart={() => (drag.current = { a, offsetMin: 0 })}
                        className={cn(chipPill, a.status !== 'OPEN' && strike)}
                        style={{ ['--type-color' as string]: TYPE_COLOR[a.type] } as CSSProperties}
                        onClick={() => onOpen(a.id)}
                      >
                        <span className={activityTitle}>{a.title}</span>
                        {statusNote(a)}
                      </ShadButton>
                    </Tooltip>
                  ))}
                  {allDay.length > 4 && (
                    <Link
                      to={dayListHref(d)}
                      className="block truncate text-xs text-primary-action hover:underline"
                      aria-label={`Ver mais ${allDay.length - 4} ${allDay.length === 5 ? 'atividade' : 'atividades'} de ${longDate(d)}`}
                    >
                      + {allDay.length - 4} {allDay.length === 5 ? 'atividade' : 'atividades'}
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {/* As 24 horas rolam abaixo das linhas presas dos dias e do dia todo. */}
        <div ref={hours} className="relative border-x border-b border-border">
          <div className="relative flex" style={{ height: 24 * HOUR_PX }}>
            <div className={cn(gutter, stickyGutter, 'p-0')}>
              {Array.from({ length: 24 }, (_, h) => (
                <div
                  key={h}
                  className="absolute inset-x-0 -translate-y-1/2 text-sm text-muted-foreground"
                  style={{ top: h * HOUR_PX }}
                >
                  {h ? `${String(h).padStart(2, '0')}:00` : ''}
                </div>
              ))}
            </div>
            {days.map((d) => (
              <Tooltip key={d} content="Clique duas vezes para adicionar um evento">
                <div
                  className="relative min-w-0 flex-1 border-l border-border"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => dropOnColumn(e, d)}
                  onDoubleClick={(e) => {
                    if (e.target !== e.currentTarget) return;
                    const minutes = Math.max(
                      0,
                      Math.min(
                        1425,
                        Math.round(
                          ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR_PX) * 4,
                        ) * 15,
                      ),
                    );
                    onCreate(
                      d,
                      `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
                    );
                  }}
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <div
                      key={h}
                      className="pointer-events-none absolute inset-x-0 border-t border-border"
                      style={{ top: h * HOUR_PX }}
                    />
                  ))}
                  {d === today && (
                    <div
                      className="pointer-events-none absolute inset-x-0 z-[2] border-t border-foreground"
                      style={{ top: (nowMin / 60) * HOUR_PX }}
                      aria-hidden
                    >
                      <span className="absolute -top-1 -left-1 size-[7px] rounded-full bg-foreground" />
                    </div>
                  )}
                  {layoutDay(hourlyByDay.get(d)!.visible).map((p) => (
                    <Tooltip
                      key={p.a.id}
                      content={`${ACTIVITY_TYPE_LABEL[p.a.type]}: ${p.a.title} — ${whenLabel(p.a)}`}
                    >
                      <ShadButton
                        variant={null}
                        draggable={canMove(p.a)}
                        onDragStart={(e) => {
                          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                          drag.current = { a: p.a, offsetMin: ((e.clientY - rect.top) / HOUR_PX) * 60 };
                        }}
                        onClick={() => onOpen(p.a.id)}
                        className={cn(
                          'absolute z-[1] flex flex-col items-stretch justify-start overflow-hidden text-left whitespace-normal hover:z-[3] focus-visible:z-[3]',
                          chipHover,
                          typeTint,
                          'rounded-md border-l-0 px-2 py-1 text-xs text-foreground',
                          p.a.status !== 'OPEN' && strike,
                        )}
                        style={
                          {
                            top: p.top,
                            height: p.height,
                            left: `calc(${(p.col / p.cols) * 100}% + 2px)`,
                            width: `calc(${100 / p.cols}% - 4px)`,
                            ['--type-color' as string]: TYPE_COLOR[p.a.type],
                          } as CSSProperties
                        }
                      >
                        {/* Com altura para duas linhas, o título que não cabe ao lado da hora desce e usa a largura toda. */}
                        <span
                          className={cn(
                            'flex w-full min-w-0 items-center gap-1 whitespace-nowrap',
                            p.height >= 40 && 'flex-wrap gap-y-0.5',
                          )}
                        >
                          <ActivityTime a={p.a} /> <span className={activityTitle}>{p.a.title}</span>
                        </span>
                        {statusNote(p.a)}
                      </ShadButton>
                    </Tooltip>
                  ))}
                  {hourlyByDay.get(d)!.overflow.map(({ hour, count }) => (
                    <Link
                      key={hour}
                      to={dayListHref(d)}
                      className="absolute inset-x-1 z-[4] truncate bg-background px-1 text-xs text-primary-action hover:underline"
                      style={{ top: (hour + 1) * HOUR_PX - 20 }}
                      aria-label={`Ver mais ${count} ${count === 1 ? 'atividade' : 'atividades'} de ${longDate(d)}, às ${hour}:00`}
                    >
                      + {count} {count === 1 ? 'atividade' : 'atividades'}
                    </Link>
                  ))}
                </div>
              </Tooltip>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function MonthGrid({
  date,
  byDay,
  onOpen,
  onDay,
  onReschedule,
}: {
  date: string;
  byDay: Map<string, Activity[]>;
  onOpen: (id: string) => void;
  onDay: (d: string) => void;
  onReschedule: (a: Activity, body: Record<string, unknown>) => void;
}) {
  const perms = usePerms();
  const canMove = (activity: Activity) =>
    !perms.readOnly &&
    !!perms.member &&
    Permissions.canEditActivity(perms.member, activity) &&
    activity.status === 'OPEN';
  const dayListHref = useDayListHref();
  const start = startOfWeek(startOfMonth(date));
  const end = isoAdd(startOfWeek(endOfMonth(date)), 6);
  const weeks = Math.round((d0(end).getTime() - d0(start).getTime()) / 86400000 + 1) / 7;
  const month = date.slice(0, 7);
  const today = todaySp();
  const drag = useRef<Activity | null>(null);
  return (
    <div className={cn('grid grid-cols-[repeat(7,minmax(0,1fr))]', gridFrame)}>
      {DOW.map((d) => (
        <div
          key={d}
          className="mt-0 border-b border-border p-2 text-center text-sm font-medium text-muted-foreground"
        >
          {d}
        </div>
      ))}
      {Array.from({ length: weeks * 7 }, (_, i) => {
        const d = isoAdd(start, i);
        const list = byDay.get(d) ?? [];
        return (
          // Altura fixa, com ou sem atividades (desde 29/11/2026): exatamente o número do dia (28 px), as 3 atividades
          // (26 px cada) e o "+ N atividades" (16 px), com 4 px entre eles, 4 px de padding em cima e embaixo e a borda de
          // 1 px: 4 + 28 + 4 × 4 + 3 × 26 + 16 + 4 + 1 = 147 px.
          <div
            key={d}
            className={cn(
              'flex h-[147px] min-w-0 flex-col gap-1 overflow-hidden border-r border-b border-border p-1 max-sm:h-auto max-sm:min-h-16 max-sm:items-center [&:nth-child(7n)]:border-r-0 [&:nth-last-child(-n+7)]:border-b-0',
              d.slice(0, 7) !== month && 'bg-muted/40',
            )}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const a = drag.current;
              drag.current = null;
              if (!a || a.dueDate === d) return;
              if (isTimed(a)) onReschedule(a, { startAt: spInstant(d, minutesOf(a.startAt!)) });
              else onReschedule(a, { dueDate: d });
            }}
          >
            <ShadButton
              variant="ghost"
              size="icon-sm"
              className="no-fill size-7 min-w-7 shrink-0 self-end rounded-full p-0 max-sm:self-center"
              onClick={() => onDay(d)}
              aria-current={d === today ? 'date' : undefined}
              aria-label={`Ver ${longDate(d)}`}
            >
              {Number(d.slice(8, 10))}
            </ShadButton>
            {/* No celular a célula tem ~50 px: em vez das pílulas ilegíveis, um ponto por atividade (cor do tipo) que abre
                a lista do dia. */}
            {list.length > 0 && (
              <Link
                to={dayListHref(d)}
                className="flex min-h-6 w-full flex-wrap items-center justify-center gap-1 rounded-sm sm:hidden"
                aria-label={`Ver ${list.length} ${list.length === 1 ? 'atividade' : 'atividades'} de ${longDate(d)}`}
              >
                {list.slice(0, 3).map((a) => (
                  <span
                    key={a.id}
                    aria-hidden
                    className={cn(
                      'size-2 shrink-0 rounded-full bg-[var(--type-color)]',
                      a.status !== 'OPEN' && 'opacity-40',
                    )}
                    style={{ ['--type-color' as string]: TYPE_COLOR[a.type] } as CSSProperties}
                  />
                ))}
                {list.length > 3 && (
                  <span aria-hidden className="text-[11px] leading-none text-muted-foreground">
                    +{list.length - 3}
                  </span>
                )}
              </Link>
            )}
            {list.slice(0, MONTH_DAY_MAX).map((a) => (
              <Tooltip key={a.id} content={`${ACTIVITY_TYPE_LABEL[a.type]}: ${a.title}`}>
                <ShadButton
                  variant={null}
                  draggable={canMove(a)}
                  onDragStart={() => (drag.current = a)}
                  className={cn(chipPill, 'h-6.5 shrink-0 max-sm:hidden', a.status !== 'OPEN' && strike)}
                  style={{ ['--type-color' as string]: TYPE_COLOR[a.type] } as CSSProperties}
                  onClick={() => onOpen(a.id)}
                >
                  {isTimed(a) && (
                    <>
                      <ActivityTime a={a} />{' '}
                    </>
                  )}
                  <span className={activityTitle}>{a.title}</span>
                  {statusNote(a)}
                </ShadButton>
              </Tooltip>
            ))}
            {list.length > MONTH_DAY_MAX && (
              <Link
                to={dayListHref(d)}
                className="block truncate text-xs text-primary-action hover:underline max-sm:hidden"
                aria-label={`Ver mais ${list.length - MONTH_DAY_MAX} ${list.length === MONTH_DAY_MAX + 1 ? 'atividade' : 'atividades'} de ${longDate(d)}`}
              >
                + {list.length - MONTH_DAY_MAX}{' '}
                {list.length === MONTH_DAY_MAX + 1 ? 'atividade' : 'atividades'}
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ListView({ items, onOpen }: { items: Activity[]; onOpen: (id: string) => void }) {
  // Mesma paginação da lista de Processos (30, 60 ou 100 por página). O período já vem inteiro da API, então a página é
  // recortada aqui; filtros e período novos remontam a lista (key no pai) e voltam à primeira página.
  const [params, setParams] = useSearchParams();
  const rawSize = Number(params.get('calendar.size'));
  const pageSize = [30, 60, 100].includes(rawSize) ? rawSize : DEFAULT_PAGE_SIZE;
  const rawPage = Number(params.get('calendar.page'));
  const page =
    Number.isSafeInteger(rawPage) && rawPage > 0
      ? Math.min(rawPage, Math.max(1, Math.ceil(items.length / pageSize)))
      : 1;
  const update = (next: number, size = pageSize) =>
    setParams(
      (previous) => {
        const copy = new URLSearchParams(previous);
        if (next === 1) copy.delete('calendar.page');
        else copy.set('calendar.page', String(next));
        if (size === DEFAULT_PAGE_SIZE) copy.delete('calendar.size');
        else copy.set('calendar.size', String(size));
        return copy;
      },
      { replace: true },
    );
  if (!items.length)
    return <EmptyState compact filtered illustration="calendar" title="Nenhuma atividade encontrada" />;
  const pageItems = items.slice((page - 1) * pageSize, page * pageSize);
  const groups = new Map<string, Activity[]>();
  for (const a of pageItems)
    groups.set(a.dueDate ?? 'sem-data', [...(groups.get(a.dueDate ?? 'sem-data') ?? []), a]);
  return (
    <div className="flex flex-col [&_.transition-opacity_[class~='group/avatar']]:border-2 [&_.transition-opacity_[class~='group/avatar']]:border-background [&_.transition-opacity_[class~='group/avatar']]:font-normal [&_.size-8_[data-slot=avatar-fallback]]:text-xs!">
      {[...groups.entries()].map(([day, list]) => (
        <section key={day}>
          {/* Separador de dia no desenho do cabeçalho das listas (09/12/2026): caixa alta de 12 px no cinza do texto
              secundário, com a linha abaixo que o accordion usa — sem ser um accordion, o grupo não recolhe. */}
          <h3 className="m-0 border-b border-border pt-4 pb-2.5 text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
            {day === 'sem-data' ? 'Sem data' : `${DOW[dow(day)]}, ${longDate(day)}`}
          </h3>
          <ActivityList plain embedded items={list} onOpen={onOpen} />
        </section>
      ))}
      <Pagination
        page={page}
        pageSize={pageSize}
        total={items.length}
        onPage={update}
        onPageSize={(size) => update(1, size)}
      />
    </div>
  );
}
