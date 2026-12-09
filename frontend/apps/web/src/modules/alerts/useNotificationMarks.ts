import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import type { AlertRow } from './types';

/** Lista do servidor com as notificações alteradas no mesmo lugar, já na nova situação. */
function withChanges(rows: AlertRow[], changed: ReadonlyMap<string, AlertRow>): AlertRow[] {
  if (!changed.size) return rows;
  const listed = new Set(rows.map((row) => row.id));
  const merged = rows.map((row) => {
    const change = changed.get(row.id);
    return change ? { ...row, readAt: change.readAt, important: change.important } : row;
  });
  const left = [...changed.values()].filter((row) => !listed.has(row.id));
  return left.length ? [...merged, ...left].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : merged;
}

/**
 * Bolinha (lida ou não lida), importante e abertura das notificações, no painel do sino e na página Notificações. A
 * notificação muda na hora e continua no lugar, na nova situação, mesmo que saia da lista do servidor, até `reset` (o
 * painel fecha, a aba, o filtro ou a página mudam), para desfazer com outro clique; se a API recusar, volta como estava.
 */
export function useNotificationMarks(rows: AlertRow[]) {
  const qc = useQueryClient();
  const toast = useToast();
  const [changed, setChanged] = useState<ReadonlyMap<string, AlertRow>>(() => new Map());
  const pending = useRef(new Set<string>());
  const items = useMemo(() => withChanges(rows, changed), [rows, changed]);
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['alerts'] }), [qc]);
  const reset = useCallback(() => setChanged((map) => (map.size ? new Map() : map)), []);

  const change = async (
    a: AlertRow,
    patch: Partial<Pick<AlertRow, 'readAt' | 'important'>>,
    request: () => Promise<unknown>,
  ) => {
    if (pending.current.has(a.id)) return;
    pending.current.add(a.id);
    setChanged((map) => new Map(map).set(a.id, { ...a, ...patch }));
    try {
      await request();
      await refresh();
    } catch (error) {
      setChanged((map) => new Map(map).set(a.id, a));
      toast.error(errorMessage(error));
    } finally {
      pending.current.delete(a.id);
    }
  };
  const markRead = (a: AlertRow) =>
    change(a, { readAt: new Date().toISOString() }, () =>
      api.post(`/alerts/${a.id}/read`, { createdAt: a.createdAt }),
    );

  return {
    items,
    refresh,
    reset,
    toggleRead: (a: AlertRow) =>
      void (a.readAt
        ? change(a, { readAt: null }, () => api.post(`/alerts/${a.id}/unread`, { createdAt: a.createdAt }))
        : markRead(a)),
    toggleImportant: (a: AlertRow) =>
      void change(a, { important: !a.important }, () =>
        api.patch(`/alerts/${a.id}/important`, { important: !a.important }),
      ),
    /** Com vínculo, marca como lida e leva a ele (`go`); sem vínculo, só fica lida, no lugar, como pela bolinha. */
    open: (a: AlertRow, go: (link: string) => void) => {
      if (!a.link) {
        if (!a.readAt) void markRead(a);
        return;
      }
      if (!a.readAt)
        void api
          .post(`/alerts/${a.id}/read`, { createdAt: a.createdAt })
          .then(refresh)
          .catch((error) => toast.error(errorMessage(error)));
      go(a.link);
    },
  };
}
