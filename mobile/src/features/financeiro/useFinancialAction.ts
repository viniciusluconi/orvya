import { router, type Href } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useToast } from '@/components/Toast';
import { ApiError, isOffline } from '@/lib/errors';
import { useRefreshAreas } from '@/lib/refresh';
import { neutralError } from './charges';

interface FinancialAction<T> {
  /** Aviso enquanto envia ("Registrando baixa…"). */
  loading: string;
  /** Aviso depois de gravar ("Baixa registrada."). */
  done: string;
  send: () => Promise<T>;
  /** Com a resposta, antes de as telas buscarem os dados novos. */
  onDone?: (saved: T) => void;
}

/** Recusa que a pessoa resolve em outra tela: a cobrança só sai com o CPF ou CNPJ do cliente. */
export function wayOut(error: unknown) {
  const contactId =
    error instanceof ApiError && error.code === 'CONTACT_MISSING_DOCUMENT' && error.details?.contactId;
  if (typeof contactId !== 'string') return undefined;
  return {
    label: 'Completar cadastro',
    onPress: () => router.push(`/contatos/${contactId}/editar` as Href),
  };
}

/**
 * Alterações que mexem com dinheiro: uma por vez, porque o servidor não reconhece um pedido repetido, com o aviso do web e a
 * atualização de tudo o que mostra valores. `run` devolve se gravou.
 */
export function useFinancialAction() {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const running = useRef(false);
  /** Um aviso só: o da falha dura mais que uma nova tentativa, e ao lado do resultado dela confundiria. */
  const notice = useRef<number>(undefined);
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T>({ loading, done, send, onDone }: FinancialAction<T>): Promise<boolean> => {
      if (running.current) return false;
      running.current = true;
      setBusy(true);
      const id = toast.loading(loading, { id: notice.current });
      notice.current = id;
      try {
        const saved = await send();
        toast.success(done, { id });
        onDone?.(saved);
        void refresh('financial');
        return true;
      } catch (error) {
        const refusal = error instanceof ApiError ? error : null;
        toast.error(Object.values(refusal?.fieldErrors ?? {})[0] ?? neutralError(error), {
          id,
          action: wayOut(error),
        });
        // O registro mudou por outro lado, ou a gravação chegou ao servidor e a resposta se perdeu: a tela passa a mostrar a
        // situação atual.
        if (isOffline(error) || refusal?.status === 409 || refusal?.status === 404) void refresh('financial');
        return false;
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [toast, refresh],
  );
  return { busy, run };
}

export type FinancialActions = ReturnType<typeof useFinancialAction>;
