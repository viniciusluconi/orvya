import { ACTIVITY_TYPES, type ActivityTitleType } from '@orvya/shared';
import {
  addMonths,
  endOfMonth,
  endOfWeek,
  longDateLabel,
  monthLabel,
  monthOf,
  monthWeeksRange,
  rangeLabel,
  startOfMonth,
  startOfWeek,
} from '@/lib/calendar';
import { addDaysIso, isCivilDate, splitDateTime } from '@/lib/format';
import { isTimed, scheduleOf } from '../rules';
import type { Activity } from '../types';

/** Regras da agenda: período, filtros, textos e a posição dos horários. Nada aqui busca dados nem lê o relógio. */

export type AgendaView = 'lista' | 'semana' | 'mes';
export const VIEWS: { value: AgendaView; label: string }[] = [
  { value: 'lista', label: 'Lista' },
  { value: 'semana', label: 'Semana' },
  { value: 'mes', label: 'Mês' },
];

export type AgendaRole = 'RESPONSIBLE' | 'PARTICIPANT' | 'CREATOR';
export const ROLES: { value: AgendaRole; label: string }[] = [
  { value: 'RESPONSIBLE', label: 'Responsáveis' },
  { value: 'PARTICIPANT', label: 'Envolvidos' },
  { value: 'CREATOR', label: 'Quem criou' },
];

export type AgendaStatus = 'OPEN' | 'DONE' | 'CANCELED' | 'ALL';
export const STATUSES: { value: AgendaStatus; label: string }[] = [
  { value: 'OPEN', label: 'A concluir' },
  { value: 'DONE', label: 'Concluídas' },
  { value: 'CANCELED', label: 'Canceladas' },
  { value: 'ALL', label: 'Todas' },
];

export const TYPES: { value: ActivityTitleType; label: string }[] = [
  { value: 'TASK', label: 'Tarefas' },
  { value: 'EVENT', label: 'Eventos' },
  { value: 'DEADLINE', label: 'Prazos' },
  { value: 'HEARING', label: 'Audiências' },
];

export interface AgendaFilters {
  /** Vazio é todo o escritório. */
  people: string[];
  /** De que forma as pessoas escolhidas participam. */
  roles: AgendaRole[];
  types: ActivityTitleType[];
  status: AgendaStatus;
}

export const CLEARED: AgendaFilters = {
  people: [],
  roles: ROLES.map((role) => role.value),
  types: [...ACTIVITY_TYPES],
  status: 'OPEN',
};

/** Sem filtro além do padrão: o escritório todo, de todos os tipos, a concluir. */
export const isCleared = ({ people, types, status }: AgendaFilters) =>
  !people.length && types.length === CLEARED.types.length && status === CLEARED.status;

export interface AgendaState {
  view: AgendaView;
  /** Dia escolhido: a semana e o mês à vista são os dele. */
  day: string;
  /** Período próprio da lista: um dia só, ou o que veio de um atalho. */
  range: { from: string; to: string } | null;
  /** Todas as atrasadas, de qualquer data. */
  overdue: boolean;
  filters: AgendaFilters;
  /**
   * Aberta por um atalho (um link do web, um aviso): mostra o escritório todo, como o número contou, e o que muda
   * aqui não vira preferência.
   */
  visiting: boolean;
}

const isListOf = (value: unknown, allowed: readonly string[]) =>
  Array.isArray(value) && value.length > 0 && value.every((item) => allowed.includes(item as string));

/** Filtros guardados no aparelho. O que não for reconhecido volta ao padrão: todos e a concluir. */
export function savedFilters(saved: unknown): AgendaFilters {
  const { filters } = (saved ?? {}) as { filters?: Partial<AgendaFilters> };
  return {
    people: Array.isArray(filters?.people)
      ? filters.people.filter((id) => typeof id === 'string')
      : CLEARED.people,
    roles: isListOf(filters?.roles, CLEARED.roles) ? filters!.roles! : CLEARED.roles,
    types: isListOf(filters?.types, CLEARED.types) ? filters!.types! : CLEARED.types,
    status: STATUSES.find((option) => option.value === filters?.status)?.value ?? CLEARED.status,
  };
}

export interface AgendaParams {
  situacao?: string;
  visao?: string;
  de?: string;
  ate?: string;
  dia?: string;
}

/** O que o endereço pede (`/agenda?situacao=atrasadas`); `null` quando não pede nada. */
export function requestOf({ situacao, visao, de, ate, dia }: AgendaParams): Partial<AgendaState> | null {
  if (situacao === 'atrasadas') return { view: 'lista', overdue: true };
  if (de && ate && isCivilDate(de) && isCivilDate(ate) && de <= ate)
    return { view: 'lista', day: de, range: { from: de, to: ate } };
  const view = VIEWS.find((option) => option.value === visao)?.value;
  const day = dia && isCivilDate(dia) ? dia : undefined;
  return view || day ? { ...(view && { view }), ...(day && { day }) } : null;
}

/** Período à vista; `null` nas atrasadas, que valem em qualquer data. */
export function rangeOf({ view, day, range, overdue }: AgendaState) {
  if (overdue) return null;
  if (view === 'semana') return { from: startOfWeek(day), to: endOfWeek(day) };
  if (view === 'mes') return monthWeeksRange(monthOf(day));
  return range ?? { from: startOfMonth(monthOf(day)), to: endOfMonth(monthOf(day)) };
}

/** Consulta de GET /activities, com os mesmos parâmetros do web. */
export function queryOf(state: AgendaState) {
  const { filters, overdue } = state;
  const range = rangeOf(state);
  // O servidor filtra pelo dia de Brasília. Em outro fuso, um horário perto da meia-noite cai no dia ao lado: vem um dia
  // a mais de cada lado, e `byDay` tira o que sobra.
  const margin = range && splitDateTime(`${range.from}T03:00:00.000Z`).time !== '00:00' ? 1 : 0;
  return {
    view: 'calendar',
    from: range && addDaysIso(range.from, -margin),
    to: range && addDaysIso(range.to, margin),
    status: overdue ? 'OVERDUE' : filters.status === 'ALL' ? null : filters.status,
    types: filters.types.length < CLEARED.types.length ? filters.types.join(',') : null,
    people: filters.people.join(',') || null,
    roles:
      filters.people.length && filters.roles.length < CLEARED.roles.length ? filters.roles.join(',') : null,
  };
}

/** Período anterior ou seguinte: uma semana, um mês ou, com período próprio, o mesmo número de dias. */
export function stepped(state: AgendaState, direction: 1 | -1, today: string): Partial<AgendaState> {
  const { view, day, range } = state;
  if (view === 'semana') return { day: addDaysIso(day, 7 * direction) };
  if (view === 'lista' && range) {
    const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 + 1;
    const next = {
      from: addDaysIso(range.from, days * direction),
      to: addDaysIso(range.to, days * direction),
    };
    return { range: next, day: next.from };
  }
  return { day: dayInMonth(addMonths(monthOf(day), direction), today) };
}

/** Dia em que um mês abre: hoje, no mês atual; nos outros, o primeiro. */
export const dayInMonth = (month: string, today: string) =>
  month === monthOf(today) ? today : startOfMonth(month);

export function periodLabel(state: AgendaState, today: string): string {
  const range = rangeOf(state);
  if (!range) return 'Atividades atrasadas';
  if (state.view === 'semana' || (state.view === 'lista' && state.range)) {
    if (range.from !== range.to) return rangeLabel(range.from, range.to);
    return range.from === today ? `Hoje, ${longDateLabel(today)}` : longDateLabel(range.from);
  }
  return monthLabel(monthOf(state.day));
}

/** Atividades de cada dia, na ordem do servidor, só dos dias do período. */
export function byDay(items: Activity[], range: ReturnType<typeof rangeOf>): Map<string, Activity[]> {
  const days = new Map<string, Activity[]>();
  for (const item of items) {
    const { day } = scheduleOf(item);
    if (!day || (range && (day < range.from || day > range.to))) continue;
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return days;
}

const HALF_HOUR = 30;
const END_OF_DAY = 24 * 60;
/** Atividades por hora na grade; as demais ficam no atalho para a lista do dia, como no web. */
const PER_HOUR = 4;

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

export interface Slot {
  activity: Activity;
  /** Onde o bloco começa e termina na grade, em minutos desde a meia-noite. */
  start: number;
  end: number;
  /** Coluna entre as que se sobrepõem. */
  column: number;
  columns: number;
}

/**
 * Posição de cada horário na grade do dia. Os que se sobrepõem dividem a largura, até `most` começando na mesma hora; quando
 * passam disso, aparecem só os primeiros (`crowded`), e os demais são contados.
 */
export function layoutDay(
  items: Activity[],
  most = PER_HOUR,
  crowded = most,
): { slots: Slot[]; hidden: { hour: number; count: number }[] } {
  const perHour = new Map<number, number>();
  const shown = (hour: number) => (perHour.get(hour)! > most ? crowded : most);
  const timed = items
    .filter(isTimed)
    .map((activity) => {
      const { start: from, end: to } = scheduleOf(activity);
      // O bloco nunca fica menor que meia hora: o que começa depois das 23:30 sobe um pouco, para caber até a meia-noite.
      const start = Math.min(minutesOf(from), END_OF_DAY - HALF_HOUR);
      const end = to ? minutesOf(to) : start + 60;
      // Termina depois da meia-noite: vai até o fim do dia.
      return {
        activity,
        start,
        end: end < start ? END_OF_DAY : Math.min(END_OF_DAY, Math.max(end, start + HALF_HOUR)),
      };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .map((item) => {
      const hour = Math.floor(item.start / 60);
      const order = (perHour.get(hour) ?? 0) + 1;
      perHour.set(hour, order);
      return { ...item, hour, order };
    })
    .filter(({ hour, order }) => order <= shown(hour));

  const slots: Slot[] = [];
  let group: Slot[] = [];
  /** Fim da última atividade de cada coluna do grupo. */
  let ends: number[] = [];
  const close = () => {
    group.forEach((slot) => slots.push({ ...slot, columns: ends.length }));
    group = [];
    ends = [];
  };
  for (const { hour: _hour, order: _order, ...item } of timed) {
    if (group.length && item.start >= Math.max(...ends)) close();
    const free = ends.findIndex((end) => end <= item.start);
    const column = free < 0 ? ends.length : free;
    ends[column] = item.end;
    group.push({ ...item, column, columns: 0 });
  }
  close();
  return {
    slots,
    hidden: [...perHour]
      .filter(([, count]) => count > most)
      .map(([hour, count]) => ({ hour, count: count - crowded })),
  };
}

/** Horário tocado na grade, de 15 em 15 minutos. */
export function clockAt(minutes: number): string {
  const rounded = Math.max(0, Math.min(END_OF_DAY - 15, Math.round(minutes / 15) * 15));
  return `${String(Math.floor(rounded / 60)).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
}
