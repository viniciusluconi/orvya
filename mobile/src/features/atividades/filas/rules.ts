import type { Activity, ActivityStatus, TaskList } from '../types';

/** Regras das filas da equipe e das listas de tarefas, iguais às do web. Nada aqui busca dados nem lê o relógio. */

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
