import type { Toasts } from '@/components/Toast';
import { openForm } from '@/features/comum/context';
import { ApiError } from '@/lib/errors';
import { fieldOf, labelOf } from './form';
import type { Activity } from './types';

/**
 * Aviso da mudança que o servidor recusou fora do formulário. O servidor confere a atividade inteira, e a recusa pode ser
 * de outro campo: a tarefa criada por uma publicação pode não ter lista, e sem ela nem a data muda. "Obrigatório",
 * sozinho, não diria o que falta nem onde resolver.
 */
export function toastRefusal(
  toast: Toasts,
  error: unknown,
  { id, type }: Pick<Activity, 'id' | 'type'>,
  toastId: number,
) {
  if (error instanceof ApiError && error.code === 'VERSION_CONFLICT')
    return toast.error(
      'Esta atividade foi alterada por outra pessoa. Confira a versão atual e tente de novo.',
      { id: toastId },
    );
  const missing =
    error instanceof ApiError && type !== 'RECORD'
      ? Object.entries(error.fieldErrors)
          .filter(([, message]) => message === 'Obrigatório')
          .map(([path]) => labelOf(type, fieldOf(path)))
      : [];
  if (!missing.length) return toast.error(error, { id: toastId });
  return toast.error(`Antes, falta preencher: ${missing.join(', ')}.`, {
    id: toastId,
    action: { label: 'Editar', onPress: () => openForm(`/atividades/${id}/editar`) },
  });
}
