import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { useAction } from '../useAction';
import type { Tag } from './tags';

/** Exclui uma etiqueta, com a pergunta do web: ela sai de todos os registros. */
export function useTagRemoval() {
  const { busy, run } = useAction();
  const remove = async (tag: Tag): Promise<boolean> => {
    const confirmed = await confirm({
      title: 'Excluir etiqueta',
      message: `Excluir “${tag.name}”? Ela sai de todos os contatos, processos e atendimentos.`,
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (!confirmed) return false;
    return run(
      { loading: 'Excluindo etiqueta…', done: 'Etiqueta excluída.' },
      () => api.del(`/tags/${tag.id}`),
      ['tags'],
    );
  };
  return { busy, remove };
}
