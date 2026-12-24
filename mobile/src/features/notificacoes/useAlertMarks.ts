import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { MenuIcon } from '@/components/Menu';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { plural } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import type { AlertFilter } from './filters';
import { iphone } from './iphone';
import type { AlertRow } from './types';

type Changes = ReadonlyMap<string, AlertRow>;
const NONE: Changes = new Map();
/** Pedidos ao mesmo tempo nas ações de várias notificações. */
const PARALLEL = 4;

/** Lista do servidor com as notificações alteradas aqui no mesmo lugar, já na nova situação. */
export function withChanges(rows: AlertRow[], changes: Changes): AlertRow[] {
  if (!changes.size) return rows;
  const listed = new Set(rows.map((row) => row.id));
  const merged = rows.map((row) => {
    const change = changes.get(row.id);
    // Um novo andamento renova o mesmo aviso, com outra data e não lido: aí vale o que o servidor mandou.
    return change?.createdAt === row.createdAt
      ? { ...row, readAt: change.readAt, important: change.important }
      : row;
  });
  const left = [...changes.values()].filter((row) => !listed.has(row.id));
  return left.length ? [...merged, ...left].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : merged;
}

const requests = {
  // A data vista na tela vai junto: o servidor não marca como lido o andamento que chegou depois dela.
  read: ({ id, createdAt }: AlertRow) => api.post(`/alerts/${id}/read`, { createdAt }),
  unread: ({ id }: AlertRow) => api.post(`/alerts/${id}/unread`),
  important: ({ id }: AlertRow) => api.patch(`/alerts/${id}/important`, { important: true }),
  ordinary: ({ id }: AlertRow) => api.patch(`/alerts/${id}/important`, { important: false }),
};
export type AlertAction = keyof typeof requests;

export const ACTION_LABELS: Record<AlertAction, { one: string; many: string }> = {
  read: { one: 'Marcar como lida', many: 'Marcar como lidas' },
  unread: { one: 'Marcar como não lida', many: 'Marcar como não lidas' },
  important: { one: 'Marcar como importante', many: 'Marcar como importantes' },
  ordinary: { one: 'Remover dos importantes', many: 'Remover dos importantes' },
};

/** Desenho de cada ação nos menus. */
export const ACTION_ICONS: Record<AlertAction, MenuIcon> = {
  read: 'envelope-open',
  unread: 'envelope',
  important: 'star',
  ordinary: 'times-circle',
};

/** A ação muda alguma coisa nesta notificação. */
export const applies = (action: AlertAction, { readAt, important }: AlertRow) =>
  ({ read: !readAt, unread: !!readAt, important: !important, ordinary: important })[action];

type Mark = Partial<Pick<AlertRow, 'readAt' | 'important'>>;
const markOf = (action: AlertAction): Mark => {
  if (action === 'read') return { readAt: new Date().toISOString() };
  return action === 'unread' ? { readAt: null } : { important: action === 'important' };
};

/**
 * Lida, não lida e importante. A notificação muda na hora e continua no lugar até a aba ou o filtro (`scope`) mudar, mesmo
 * que saia da lista do servidor, para desfazer com outro toque; se a API recusar, volta como estava.
 */
export function useAlertMarks(rows: AlertRow[], scope: string) {
  const client = useQueryClient();
  const toast = useToast();
  const [changes, setChanges] = useState(NONE);
  const [current, setCurrent] = useState(scope);
  const [busy, setBusy] = useState(false);
  const pending = useRef(new Set<string>());
  if (current !== scope) {
    setCurrent(scope);
    setChanges(NONE);
  }

  const refresh = () => client.invalidateQueries({ queryKey: ['alerts'] });
  const reset = () => setChanges(NONE);

  const apply = async (action: AlertAction, row: AlertRow) => {
    const mark = markOf(action);
    // Leitura e importância são independentes: uma não espera a outra, e a recusa de uma não desfaz a outra.
    const key = `${row.id}:${Object.keys(mark)[0]}`;
    if (pending.current.has(key)) return;
    pending.current.add(key);
    setChanges((map) => new Map(map).set(row.id, { ...(map.get(row.id) ?? row), ...mark }));
    try {
      await requests[action](row);
      if (action === 'read') void iphone.dismiss(row.id);
      void refresh();
    } catch (error) {
      const before: Mark = 'readAt' in mark ? { readAt: row.readAt } : { important: row.important };
      setChanges((map) => {
        const changed = map.get(row.id);
        return changed ? new Map(map).set(row.id, { ...changed, ...before }) : map;
      });
      toast.error(error);
    } finally {
      pending.current.delete(key);
    }
  };

  /** A mesma ação em várias. Devolve as que falharam, que continuam selecionadas. */
  const applyAll = async (action: AlertAction, chosen: AlertRow[]): Promise<string[]> => {
    const targets = chosen.filter((row) => applies(action, row));
    if (busy || !targets.length) return [];
    setBusy(true);
    let sent = 0;
    const progress = () => `${ACTION_LABELS[action].many}… ${sent} de ${targets.length}`;
    const id = toast.loading(progress());
    const failed: string[] = [];
    let reason: unknown;
    const run = async (row: AlertRow) => {
      try {
        await requests[action](row);
        if (action === 'read') void iphone.dismiss(row.id);
      } catch (error) {
        failed.push(row.id);
        reason ??= error;
      }
      sent += 1;
      toast.loading(progress(), { id });
    };
    for (let start = 0; start < targets.length; start += PARALLEL)
      await Promise.all(targets.slice(start, start + PARALLEL).map(run));
    const done = targets.length - failed.length;
    const message = `${done} de ${plural(targets.length, 'registro processado', 'registros processados')}.`;
    if (!failed.length) toast.success(message, { id });
    else if (done)
      toast.warning(message, {
        id,
        description: `${errorMessage(reason)} Os registros com falha continuam selecionados.`,
      });
    else toast.error(reason, { id });
    reset();
    setBusy(false);
    void refresh();
    return failed;
  };

  /** Todas da aba aberta, de uma vez. */
  const markAll = async (read: boolean, filter: Pick<AlertFilter, 'important' | 'category'>) => {
    if (busy) return;
    setBusy(true);
    const id = toast.loading(
      read ? 'Marcando notificações como lidas…' : 'Marcando notificações como não lidas…',
    );
    try {
      await api.post(read ? '/alerts/read-all' : '/alerts/unread-all', filter);
      toast.success(read ? 'Notificações marcadas como lidas.' : 'Notificações marcadas como não lidas.', {
        id,
      });
      reset();
      void refresh();
    } catch (error) {
      toast.error(error, { id });
    } finally {
      setBusy(false);
    }
  };

  return {
    items: withChanges(rows, changes),
    busy,
    reset,
    refresh,
    apply,
    applyAll,
    markAll,
    toggleRead: (row: AlertRow) => {
      haptics.tap();
      void apply(row.readAt ? 'unread' : 'read', row);
    },
    toggleImportant: (row: AlertRow) => {
      haptics.tap();
      void apply(row.important ? 'ordinary' : 'important', row);
    },
  };
}
