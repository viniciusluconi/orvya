import { useState } from 'react';
import { useForm } from '@/components/FormScreen';
import { useToast } from '@/components/Toast';
import { useRecordContext } from '@/features/comum/context';
import { creationError } from '@/features/financeiro/charges';
import { useMe } from '@/lib/auth';
import { isOffline } from '@/lib/errors';
import { useRefreshAreas } from '@/lib/refresh';
import type { FeeLinks } from './rules';

/** Vínculos de um formulário novo: o registro de onde a pessoa partiu e ela mesma como responsável. */
export function useOpeningLinks(): FeeLinks {
  const me = useMe();
  const { matter, consultation, contact } = useRecordContext();
  return {
    link: matter
      ? { id: matter.id, label: matter.label || 'Processo', kind: 'MATTER' }
      : consultation
        ? { id: consultation.id, label: consultation.label || 'Atendimento', kind: 'CONSULTATION' }
        : null,
    client: contact ? { id: contact.id, label: contact.label || 'Cliente' } : null,
    responsibleId: me.user.id,
  };
}

/** Campo da tela → nomes que o servidor usa nos erros. */
const ERRORS_OF: Record<keyof FeeLinks, string[]> = {
  link: ['matterId', 'consultationId'],
  client: ['clientId'],
  responsibleId: ['responsibleId'],
};

/** Formulário com vínculos e linhas de valor. Alterar um campo tira só o erro dele, e não os das outras linhas. */
export function useFeeForm<L extends object, V extends FeeLinks & { items: L[] }>(initial: V) {
  const form = useForm(initial);
  /** Valores da abertura, para enviar só o que mudou. */
  const [opened] = useState(initial);
  const { values, errors, set, setErrors } = form;
  const change = (patch: Partial<V>, corrected: string[]) => {
    set(patch);
    setErrors(Object.fromEntries(Object.entries(errors).filter(([path]) => !corrected.includes(path))));
  };
  return {
    ...form,
    opened,
    setLinks: (patch: Partial<FeeLinks>) =>
      change(
        patch as Partial<V>,
        (Object.keys(patch) as (keyof FeeLinks)[]).flatMap((field) => ERRORS_OF[field]),
      ),
    setLine: (index: number, patch: Partial<L>) =>
      change(
        {
          items: values.items.map((line, other) => (other === index ? { ...line, ...patch } : line)),
        } as Partial<V>,
        // Na criação o erro traz a linha; na edição, que tem uma só, o servidor manda o campo sozinho.
        Object.keys(patch).flatMap((field) => [`items.${index}.${field}`, field]),
      ),
    removeLine: (index: number) => {
      set({ items: values.items.filter((_, other) => other !== index) } as Partial<V>);
      // Os erros apontam para a posição da linha, que acabou de mudar: a próxima conferência os refaz.
      setErrors(Object.fromEntries(Object.entries(errors).filter(([path]) => !path.startsWith('items.'))));
    },
    errorOf: (index: number, field: keyof L & string) => errors[`items.${index}.${field}`] ?? errors[field],
  };
}

/** Grava e atualiza as telas. Um lançamento novo sem resposta do servidor pode ter sido criado: as listas buscam de novo. */
export function useSaveFee(creating: boolean) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  return async (send: () => Promise<unknown>, done: string) => {
    try {
      await send();
    } catch (error) {
      if (!creating || !isOffline(error)) throw error;
      void refresh('billing');
      throw creationError(error);
    }
    void refresh('billing');
    toast.success(done);
  };
}
