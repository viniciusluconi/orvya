import * as Clipboard from 'expo-clipboard';
import { useToast } from '@/components/Toast';
import { openExternalLink } from '@/lib/links';

/** Abre um endereço no aplicativo do aparelho; sem um que sirva (iPad sem telefone, iPhone sem email), copia o texto. */
export function useOpenOrCopy() {
  const toast = useToast();
  return async (url: string, text: string, copied = 'Copiado') => {
    try {
      await openExternalLink(url);
    } catch {
      // Nem abriu nem copiou: o texto fica no aviso, para a pessoa anotar.
      const done = await Clipboard.setStringAsync(text).catch(() => false);
      if (done) toast.info(copied, { description: text });
      else toast.error('Não foi possível abrir nem copiar.', { description: text });
    }
  };
}
