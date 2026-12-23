import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Share } from 'react-native';
import { useToast } from '@/components/Toast';
import { openFile } from '@/lib/files';
import { openExternalLink } from '@/lib/links';
import { chargeError } from './api';

/** Segunda via: copiar os códigos e o link, abrir o boleto e a página de pagamento, e mandar para o cliente. */
export function useSecondCopy(accountId: string) {
  const toast = useToast();
  const [opening, setOpening] = useState(false);
  return {
    /** Gerando o PDF. */
    opening,
    copy: async (text: string, done: string) => {
      try {
        await Clipboard.setStringAsync(text);
        toast.success(done);
      } catch {
        toast.error('Não foi possível copiar. Tente de novo.');
      }
    },
    share: async (message: string) => {
      try {
        await Share.share({ message });
      } catch {
        toast.error('Não foi possível abrir as opções de compartilhamento.');
      }
    },
    /** Boleto de uma cobrança ou, com `carnet:<id>`, os das parcelas em aberto num arquivo só. */
    openSlip: async (id: string) => {
      setOpening(true);
      try {
        await openFile({
          path: '/financial/charges/boletos',
          query: { accountId, ids: id },
          name: id.startsWith('carnet:') ? 'carnê.pdf' : 'boleto.pdf',
        });
      } catch (error) {
        toast.error(chargeError(error));
      } finally {
        setOpening(false);
      }
    },
    openPage: (url: string) =>
      void openExternalLink(url).catch(() => toast.error('Não foi possível abrir a página.')),
  };
}
