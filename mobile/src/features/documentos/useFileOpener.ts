import { useState } from 'react';
import { useToast } from '@/components/Toast';
import type { FileRequest, openFile } from '@/lib/files';

/** Espera, em milissegundos, até o aviso aparecer: num arquivo que abre na hora ele só piscaria. */
const NOTICE_AFTER = 700;

/**
 * Baixa um arquivo e o entrega ao visualizador ou ao compartilhamento, um por vez. `openingId` diz qual item gira. A falha
 * segue para quem chamou, que sabe o texto certo.
 */
export function useFileOpener() {
  const toast = useToast();
  const [openingId, setOpeningId] = useState<string | null>(null);

  const deliver = async (id: string, request: FileRequest, how: typeof openFile) => {
    if (openingId) return;
    setOpeningId(id);
    let notice: number | undefined;
    const timer = setTimeout(() => {
      notice = toast.loading('Carregando o arquivo…');
    }, NOTICE_AFTER);
    try {
      await how(request);
    } finally {
      clearTimeout(timer);
      if (notice) toast.dismiss(notice);
      setOpeningId(null);
    }
  };

  return { openingId, deliver };
}
