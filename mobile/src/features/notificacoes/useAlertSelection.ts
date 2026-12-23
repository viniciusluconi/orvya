import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { plural } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import type { CursorPage } from '@/lib/lists';
import type { AlertFilter } from './filters';
import type { AlertRow } from './types';

type Picked = ReadonlyMap<string, AlertRow>;
const byId = (rows: AlertRow[]): Picked => new Map(rows.map((row) => [row.id, row]));

/** Escolha de várias notificações. "Todas" vale para o filtro inteiro, como no web, e não só para o que já apareceu. */
export function useAlertSelection({
  rows,
  total,
  hasMore,
  filter,
}: {
  /** Notificações na tela. */
  rows: AlertRow[];
  /** Quantas o filtro tem no servidor. */
  total: number | undefined;
  hasMore: boolean;
  filter: AlertFilter;
}) {
  const toast = useToast();
  /** `null` fora da seleção. */
  const [picked, setPicked] = useState<Picked | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController>(null);
  useEffect(() => () => request.current?.abort(), []);

  const collect = async () => {
    const mine = new AbortController();
    request.current = mine;
    setBusy(true);
    const id = toast.loading('Selecionando todos os resultados…');
    try {
      const found: AlertRow[] = [];
      let cursor: string | undefined;
      do {
        const page = await api.get<CursorPage<AlertRow>>(
          '/alerts',
          { ...filter, limit: 100, cursor },
          { signal: mine.signal },
        );
        found.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      const all = byId([...rows, ...found]);
      setPicked(all);
      toast.success(`${plural(all.size, 'registro selecionado', 'registros selecionados')}.`, { id });
    } catch (error) {
      if (mine.signal.aborted) toast.dismiss(id);
      else toast.error(error, { id });
    } finally {
      setBusy(false);
    }
  };

  const count = picked?.size ?? 0;
  const everything = count > 0 && count >= Math.max(total ?? 0, rows.length);
  const shown = byId(rows);
  return {
    active: !!picked,
    /** Procurando as que ainda não apareceram. */
    busy,
    count,
    everything,
    // A linha na tela vale mais do que a cópia guardada ao escolher.
    chosen: picked ? [...picked.values()].map((row) => shown.get(row.id) ?? row) : [],
    has: (id: string) => !!picked?.has(id),
    start: () => setPicked(new Map()),
    stop: () => {
      request.current?.abort();
      setPicked(null);
    },
    toggle: (row: AlertRow) => {
      haptics.selection();
      setPicked((current) => {
        const next = new Map(current);
        if (!next.delete(row.id)) next.set(row.id, row);
        return next;
      });
    },
    toggleAll: () => {
      if (everything) setPicked(new Map());
      else if (hasMore) void collect();
      else setPicked(byId(rows));
    },
    /** Depois de uma ação: sai da seleção ou, se alguma falhou, continua só com as que falharam. */
    keep: (ids: string[]) =>
      setPicked((current) =>
        current && ids.length ? new Map([...current].filter(([id]) => ids.includes(id))) : null,
      ),
  };
}
