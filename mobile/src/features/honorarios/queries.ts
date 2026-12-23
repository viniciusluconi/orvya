import { useQuery } from '@tanstack/react-query';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { useCursorList, type CursorPage } from '@/lib/lists';
import { useRefreshAreas } from '@/lib/refresh';
import type {
  BillingSummary,
  ContactExpense,
  ContactHonorary,
  Expense,
  ExpenseType,
  Fee,
  FeeKind,
  Honorary,
} from './types';

export interface FeeQuery {
  q?: string;
  status?: string | null;
  kind?: ExpenseType;
  matterId?: string;
}

export const useFees = <K extends FeeKind>(kind: K, filters: FeeQuery) =>
  useCursorList<K extends 'honoraries' ? Honorary : Expense>({
    queryKey: ['billing', kind, 'list', filters],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<K extends 'honoraries' ? Honorary : Expense>>(
        `/${kind}`,
        { ...filters, limit: 30, cursor },
        { signal },
      ),
  });

export const useFee = <K extends FeeKind>(kind: K, id: string | undefined) =>
  useQuery({
    queryKey: ['billing', kind, 'item', id],
    queryFn: ({ signal }) =>
      api.get<K extends 'honoraries' ? Honorary : Expense>(`/${kind}/${id}`, undefined, { signal }),
    enabled: !!id,
  });

/** Totais do escritório ou, com `clientId`, de um cliente. */
export const useBillingSummary = (clientId?: string) =>
  useQuery({
    queryKey: ['billing', 'summary', clientId ?? null],
    queryFn: ({ signal }) => api.get<BillingSummary>('/billing/summary', { clientId }, { signal }),
  });

/** Honorários ou despesas de um contato. O servidor manda a lista inteira, com o saldo do cliente em cada despesa. */
export const useContactFees = <K extends FeeKind>(contactId: string, kind: K) =>
  useCursorList<K extends 'honoraries' ? ContactHonorary : ContactExpense>({
    queryKey: ['contacts', 'related', contactId, kind],
    fetchPage: async (_cursor, signal) => ({
      items: await api.get<(K extends 'honoraries' ? ContactHonorary : ContactExpense)[]>(
        `/contacts/${contactId}/related/${kind}`,
        undefined,
        { signal },
      ),
      nextCursor: null,
    }),
  });

const REMOVAL = {
  honoraries: {
    question: 'Deseja excluir este honorário?',
    running: 'Excluindo honorário…',
    done: 'O honorário foi excluído.',
  },
  CLIENT_EXPENSE: {
    question: 'Deseja excluir esta despesa?',
    running: 'Excluindo despesa…',
    done: 'A despesa foi excluída.',
  },
  ADVANCE: {
    question: 'Deseja excluir este adiantamento?',
    running: 'Excluindo adiantamento…',
    done: 'O adiantamento foi excluído.',
  },
};

/** Exclui depois de perguntar. Devolve `true` quando excluiu. */
export function useRemoveFee() {
  const toast = useToast();
  const refresh = useRefreshAreas();
  return async (kind: FeeKind, fee: Pick<Fee, 'id' | 'description' | 'kind'>): Promise<boolean> => {
    const texts = REMOVAL[kind === 'honoraries' ? kind : (fee.kind as ExpenseType)];
    const agreed = await confirm({
      title: texts.question,
      message: fee.description,
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (!agreed) return false;
    const id = toast.loading(texts.running);
    try {
      await api.del(`/${kind}/${fee.id}`);
      toast.success(texts.done, { id });
      return true;
    } catch (error) {
      toast.error(error, { id });
      return false;
    } finally {
      // Também na recusa: ela costuma dizer que o item mudou desde que a lista foi carregada.
      void refresh('billing');
    }
  };
}
