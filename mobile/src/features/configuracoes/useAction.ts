import { useRef, useState } from 'react';
import { useToast } from '@/components/Toast';
import { useRefreshAreas, type Area } from '@/lib/refresh';

interface ActionTexts {
  loading: string;
  done: string;
}

/**
 * Ação de um toque só (excluir, desativar, reenviar): avisa o andamento e o resultado, atualiza as áreas e não repete com
 * dois toques. `run` devolve `true` quando o servidor aceitou.
 */
export function useAction() {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const running = useRef(false);
  /** Um aviso só: o da falha dura mais que uma nova tentativa, e ao lado do resultado dela confundiria. */
  const notice = useRef<number>(undefined);
  const [busy, setBusy] = useState(false);

  const run = async (
    texts: ActionTexts,
    request: () => Promise<unknown>,
    areas: Area[],
  ): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    const id = toast.loading(texts.loading, { id: notice.current });
    notice.current = id;
    try {
      await request();
      toast.success(texts.done, { id });
      void refresh(...areas);
      return true;
    } catch (error) {
      toast.error(error, { id });
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { busy, run };
}
