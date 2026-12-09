// Dados e gravação das telas da base de conhecimento. O padrão é o mesmo em todos os painéis: uma consulta por
// assistente, uma função que grava e mostra o resultado, e a invalidação do que mudou.

import { useCallback, useState } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useToast } from '@orvya/ui';
import { errorMessage } from '@/lib/api';
import { ASSISTANTS_KEY } from './api';

/**
 * Executa uma gravação, avisa a pessoa do resultado e recarrega o que mudou. Devolve `true` quando deu certo, para o
 * painel fechar o formulário só nesse caso.
 */
export function useSave() {
  const toast = useToast();
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);

  const save = useCallback(
    async (run: () => Promise<unknown>, message: string, invalidate: QueryKey[] = []) => {
      setSaving(true);
      try {
        await run();
        for (const key of [...invalidate, ASSISTANTS_KEY]) {
          void qc.invalidateQueries({ queryKey: key });
        }
        toast.success(message);
        return true;
      } catch (e) {
        toast.error(errorMessage(e));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [qc, toast],
  );

  return { save, saving };
}

/** Lê um arquivo escolhido pela pessoa como base64, que é como a API recebe o anexo. */
export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export const DOCUMENT_STATUS: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  PENDING: { label: 'Na fila', tone: 'neutral' },
  PROCESSING: { label: 'Lendo', tone: 'warning' },
  READY: { label: 'Pronto', tone: 'success' },
  FAILED: { label: 'Falhou', tone: 'danger' },
  EMPTY: { label: 'Sem texto', tone: 'warning' },
  GONE: { label: 'Fora do ar', tone: 'danger' },
};

export const RESPONSE_STATUS: Record<string, string> = {
  PENDING: 'Esperando revisão',
  APPROVED: 'No ar',
  REJECTED: 'Recusada',
};

export const DOCUMENT_KIND: Record<string, string> = {
  UPLOAD: 'Arquivo',
  URL: 'Endereço',
  TEXT: 'Texto',
};
