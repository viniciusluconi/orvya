import { useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import type { ButtonProps } from '@/components/Button';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { openFile, shareFile } from '@/lib/files';
import { useRefreshAreas } from '@/lib/refresh';
import { KEYS } from './api';
import { assistantError } from './errors';
import { documentKey } from './message';
import { useTaskResult } from './tasks';
import type { DraftProposal, FileProposal, ProposalFile } from './types';

/** Formato do arquivo, como a pessoa o chama. */
export const formatName = ({ format }: ProposalFile) => (format === 'DOCX' ? 'Word' : format);

/** Arquivo para mostrar primeiro: o PDF sai igual ao impresso. */
export const mainFile = (files: ProposalFile[]): ProposalFile | undefined =>
  files.find((file) => file.format === 'PDF') ?? files[0];

export const openSavedDocument = (id: string) => router.push(`/documentos/${id}/editar` as Href);

const fileRequest = (file: ProposalFile) => ({
  path: `/captain/chat/files/${encodeURIComponent(file.id)}`,
  name: file.name,
});

/** O que o botão faz com os arquivos: um só, na hora; PDF e Word, com a escolha do formato no menu dele. */
export const byFormat = (
  files: ProposalFile[],
  run: (file: ProposalFile) => void,
): Pick<ButtonProps, 'onPress' | 'menu'> =>
  files.length === 1
    ? { onPress: () => run(files[0]) }
    : { menu: { actions: files.map((file) => ({ label: formatName(file), onPress: () => run(file) })) } };

/** Abre, compartilha e guarda nos documentos do Orvya os arquivos feitos pelo Assistente. */
export function useDocumentFiles(chatId: string | null) {
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const [saving, setSaving] = useState(false);

  const present = async (file: ProposalFile, how: typeof openFile) => {
    const id = toast.loading('Carregando o documento…');
    try {
      await how(fileRequest(file));
      toast.dismiss(id);
    } catch (error) {
      toast.error('Não foi possível abrir o arquivo.', { id, description: assistantError(error) });
    }
  };

  /** Todos os arquivos do cartão que ainda não estão nos documentos, um por um. */
  const save = async ({ files, title, matterId, contactId }: FileProposal) => {
    if (saving) return;
    setSaving(true);
    const id = toast.loading('Salvando…');
    try {
      let documentId: string | undefined;
      for (const file of files.filter((other) => !other.documentId)) {
        const body = { matterId, contactId, title: title.slice(0, 190) };
        documentId = (await api.post<{ id: string }>(`${fileRequest(file).path}/save`, body)).id;
      }
      const saved = documentId;
      toast.success(files.length > 1 ? 'Arquivos salvos nos documentos.' : 'Arquivo salvo nos documentos.', {
        id,
        action: saved ? { label: 'Abrir', onPress: () => openSavedDocument(saved) } : undefined,
      });
    } catch (error) {
      toast.error(assistantError(error), { id });
    } finally {
      setSaving(false);
      // O documento criado vem com a conversa, também para o que deu certo antes de uma falha.
      if (chatId) void client.invalidateQueries({ queryKey: KEYS.chat(chatId) });
      void refresh('documents');
    }
  };

  return {
    saving,
    open: (file: ProposalFile) => present(file, openFile),
    share: (file: ProposalFile) => present(file, shareFile),
    save,
  };
}

const draftKey = (draft: DraftProposal) => ['captain', 'draft-saved', documentKey(draft)];

/** Documento em que a minuta foi salva. O servidor não guarda essa ligação: ela vale enquanto o app está aberto. */
export const useSavedDraft = (draft: DraftProposal | null) =>
  useTaskResult<string>(draft ? draftKey(draft) : ['captain', 'draft-saved']) ?? null;

export function useRememberDraft() {
  const client = useQueryClient();
  return (draft: DraftProposal, documentId: string) => client.setQueryData(draftKey(draft), documentId);
}
