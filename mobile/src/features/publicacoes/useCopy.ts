import * as Clipboard from 'expo-clipboard';
import { useToast } from '@/components/Toast';

/** Copia um texto e avisa: `copy(numero, 'Número do processo copiado.')`. */
export function useCopy() {
  const toast = useToast();
  return async (text: string, done: string) => {
    const copied = await Clipboard.setStringAsync(text).catch(() => false);
    if (copied) toast.success(done);
    else toast.error('Não foi possível copiar. Selecione o texto e copie manualmente.');
  };
}
