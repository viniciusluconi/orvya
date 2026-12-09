import { useEffect, useRef, useState } from 'react';
import { useToast } from '@orvya/ui';
import { errorMessage } from './api';

/** Seleção explícita de todos os resultados dos filtros atuais, com cancelamento ao mudar a seleção. */
export function useAllResultsSelection<T extends { id: string }>({
  scope,
  selected,
  onChange,
  loadAll,
}: {
  scope: unknown;
  selected: string[];
  onChange: (ids: string[]) => void;
  loadAll: (signal: AbortSignal) => Promise<T[]>;
}) {
  const key = JSON.stringify(scope);
  const latest = useRef({ key, selected });
  latest.current = { key, selected };
  const request = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [snapshot, setSnapshot] = useState<{ key: string; rows: T[] } | null>(null);
  const toast = useToast();
  useEffect(() => {
    request.current?.abort();
    setLoading(false);
    return () => {
      request.current?.abort();
    };
  }, [key, selected]);

  const selectAll = async () => {
    if (request.current && !request.current.signal.aborted) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    const id = toast.loading('Selecionando todos os resultados…');
    try {
      const rows = await loadAll(controller.signal);
      // Filtros ou seleção mudaram no meio: a seleção antiga é descartada sem aviso de conclusão.
      if (controller.signal.aborted || latest.current.key !== key || latest.current.selected !== selected) {
        toast.dismiss(id);
        return;
      }
      const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
      setSnapshot({ key, rows: unique });
      onChange(unique.map((row) => row.id));
      toast.success(
        `${unique.length} ${unique.length === 1 ? 'resultado selecionado' : 'resultados selecionados'}.`,
        { id },
      );
    } catch (error) {
      if (controller.signal.aborted) toast.dismiss(id);
      else toast.error(errorMessage(error), { id });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  };
  return { selectAll, loading, rows: snapshot?.key === key ? snapshot.rows : [] };
}
