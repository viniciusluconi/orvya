import type { ToastApi, ToastId } from '@orvya/ui';

/**
 * Feedback único para cópia, inclusive quando o navegador nega a permissão. Com `toastId`, conclui o
 * aviso "processando" que buscou o texto (ex.: um link gerado pela API).
 */
export async function copyText(
  text: string,
  toast: Pick<ToastApi, 'success' | 'error'>,
  message = 'Copiado.',
  toastId?: ToastId,
) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message, { id: toastId });
    return true;
  } catch {
    toast.error('Não foi possível copiar. Selecione o texto e copie manualmente.', { id: toastId });
    return false;
  }
}
