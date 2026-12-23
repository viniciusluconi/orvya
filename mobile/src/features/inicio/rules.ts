import type { Href } from 'expo-router';
import type { Activity, ActivityStatus, TaskList } from '@/features/atividades/types';
import { startOfWeek } from '@/lib/calendar';
import { addDaysIso, splitDateTime } from '@/lib/format';

/** Regras do Início, iguais às do web. Nada aqui busca dados nem lê o relógio. */

/** Dia até 12h, tarde até 18h, noite no restante. */
export const greetingAt = (hour: number) =>
  hour >= 5 && hour < 12 ? 'Bom dia' : hour >= 12 && hour < 18 ? 'Boa tarde' : 'Boa noite';

/** Como a pessoa é chamada na saudação: a primeira palavra do apelido ou, sem ele, do nome. */
export const firstNameOf = (user: { name: string; nickname: string | null }) =>
  (user.nickname || user.name).trim().split(/\s+/)[0];

/** Agenda em lista num período. */
export const agendaBetween = (from: string, to: string): Href => ({
  pathname: '/agenda',
  params: { visao: 'lista', de: from, ate: to },
});

/** Processos pela data do último andamento, com os filtros no formato do web. */
const mattersByMovement = (
  status: 'ALL' | 'ACTIVE',
  kind: 'LAST_MOVEMENT' | 'NO_MOVEMENT',
  from: string,
  to: string,
): Href => ({
  pathname: '/processos',
  params: { filtros: JSON.stringify({ status, lastMovement: { kind, from, to } }) },
});

export const mattersMovedOn = (today: string) => mattersByMovement('ALL', 'LAST_MOVEMENT', today, today);
export const mattersStoppedFor = (days: number, today: string) =>
  mattersByMovement('ACTIVE', 'NO_MOVEMENT', addDaysIso(today, -days), today);

export interface ActivityGroup {
  key: string;
  title: string;
  items: Activity[];
  /** O grupo pode continuar nas próximas páginas: a quantidade ainda não é a final. */
  partial: boolean;
  /** Começa recolhido. */
  collapsed?: boolean;
  /** Texto no lugar das linhas, quando o grupo aparece mesmo vazio. */
  empty?: string;
}

export const countLabel = ({ items, partial }: ActivityGroup) =>
  `${items.length.toLocaleString('pt-BR')}${partial ? '+' : ''}`;

/** Atividades por situação. O servidor ordena por ela, então só o último grupo pode continuar. */
function byStatus(items: Activity[], hasMore: boolean) {
  const last = items[items.length - 1]?.status;
  const group = (status: ActivityStatus, title: string): ActivityGroup => ({
    key: status,
    title,
    items: items.filter((item) => item.status === status),
    partial: hasMore && status === last,
    collapsed: status !== 'OPEN',
  });
  return {
    open: group('OPEN', 'Em aberto'),
    closed: [group('DONE', 'Concluídas'), group('CANCELED', 'Canceladas')].filter(
      ({ items: closed }) => closed.length > 0,
    ),
  };
}

/** Grupos do Início. O do dia aparece mesmo sem nada em aberto, como no web. */
export function homeGroups(items: Activity[], hasMore: boolean, title: string): ActivityGroup[] {
  if (!items.length) return [];
  const { open, closed } = byStatus(items, hasMore);
  return [{ ...open, title }, ...closed];
}

/** Grupo das tarefas de uma fila que ainda esperam responsável. */
export const WAITING = 'WAITING';

/**
 * Grupos de uma lista de tarefas. Nas filas da equipe, as que esperam responsável vêm primeiro, num grupo próprio, e não
 * se repetem no das outras.
 */
export function taskGroups(
  items: Activity[],
  hasMore: boolean,
  { isQueue, unassignedCount }: Pick<TaskList, 'isQueue' | 'unassignedCount'>,
): ActivityGroup[] {
  if (!items.length) return [];
  const { open, closed } = byStatus(items, hasMore);
  if (!isQueue) return [open, ...closed].filter((group) => group.items.length > 0);
  const waiting = open.items.filter((item) => !item.responsibleId);
  const taken = open.items.filter((item) => item.responsibleId);
  return [
    {
      key: WAITING,
      title: 'Sem responsável',
      items: waiting,
      partial: open.partial && waiting.length < unassignedCount,
      empty: 'Nenhuma tarefa sem responsável.',
    },
    ...(taken.length ? [{ ...open, title: 'Com responsável', items: taken }] : []),
    ...closed,
  ];
}

/** Filtros das atividades de uma visão. Fora de uma lista de tarefas valem as do dia e as atrasadas em aberto. */
export function activityFilters(params: Record<string, string>, today: string) {
  const day = params.list
    ? { types: 'TASK', taskListId: params.list }
    : { from: today, to: today, includeOverdue: true };
  return {
    ...day,
    mine: params.mine === 'true' || undefined,
    unassigned: params.unassigned === 'true' || undefined,
  };
}

/** Envelopes concluídos hoje e nesta semana, de domingo a sábado, no fuso do escritório. */
export function countCompleted(envelopes: { completedAt: string | null }[], today: string) {
  const days = envelopes.map(({ completedAt }) => splitDateTime(completedAt).date);
  const weekStart = startOfWeek(today);
  return {
    today: days.filter((day) => day === today).length,
    week: days.filter((day) => day && day >= weekStart && day <= today).length,
  };
}

/** Aviso do fim do modo um a um. */
export function runDoneText(scope: 'today' | 'overdue', total: number) {
  const which = scope === 'today' ? 'de hoje' : total === 1 ? 'atrasada' : 'atrasadas';
  return total === 1
    ? `Pronto: você passou pela atividade ${which}.`
    : `Pronto: você passou pelas ${total.toLocaleString('pt-BR')} atividades ${which}.`;
}
