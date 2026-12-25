import type { MenuAction, MenuContent } from '@/components/Menu';
import { useToast } from '@/components/Toast';
import { useAskAssistant } from '@/features/assistente/open';
import { openForm } from '@/features/comum/context';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm, inform } from '@/lib/dialogs';
import { ApiError } from '@/lib/errors';
import { openFile, shareFile } from '@/lib/files';
import { openExternalLink } from '@/lib/links';
import { useRefreshAreas } from '@/lib/refresh';
import { documentFile } from './rules';
import type { DocumentItem } from './types';
import { useFileOpener } from './useFileOpener';

/** O que dá para abrir: a linha das listas e também o documento assinado de um envelope. */
export type OpenableDocument = Pick<DocumentItem, 'id' | 'kind' | 'url' | 'fileName' | 'description'>;

/** Ações de um documento, com as mesmas regras em toda lista: abrir, baixar, editar, mostrar ao cliente e excluir. */
export function useDocumentActions() {
  const perms = usePerms();
  const toast = useToast();
  const refresh = useRefreshAreas();
  const { openingId, deliver } = useFileOpener();
  const askAssistant = useAskAssistant();

  const canManage = (document: DocumentItem) => document.canEdit && !perms.readOnly;

  const download = async (document: OpenableDocument, how: typeof openFile, format?: 'pdf' | 'docx') => {
    try {
      await deliver(document.id, documentFile(document, format), how);
    } catch (error) {
      // A minuta do Assistente com campos por preencher não sai: o servidor lista as pendências, uma por linha.
      if (error instanceof ApiError && error.code === 'DOCUMENT_NOT_CLEAN')
        inform({ title: 'Documento com pendências', message: error.message });
      else toast.error(error);
    }
  };

  const open = async (document: OpenableDocument) => {
    if (document.kind !== 'LINK') return download(document, openFile);
    try {
      if (document.url) await openExternalLink(document.url);
    } catch {
      toast.error('Não foi possível abrir o link.');
    }
  };

  const edit = (document: DocumentItem) => openForm(`/documentos/${document.id}/editar`);

  const setVisible = async (document: DocumentItem, shareWithClient: boolean) => {
    if (shareWithClient) {
      const reachable = !!(document.matterId || document.contactId);
      const confirmed = await confirm({
        title: 'Compartilhar com clientes?',
        message: reachable
          ? 'O cliente vinculado passa a ver este documento no Portal do Cliente.'
          : 'Este documento ainda não tem processo nem pessoa. O cliente só o vê no Portal do Cliente depois do vínculo.',
        confirmLabel: 'Compartilhar',
      });
      if (!confirmed) return;
    }
    const id = toast.loading(
      shareWithClient ? 'Compartilhando 1 documento com os clientes…' : 'Ocultando 1 documento dos clientes…',
    );
    try {
      await api.put(`/documents/${document.id}`, { shareWithClient });
      toast.success(`1 documento ${shareWithClient ? 'compartilhado' : 'ocultado'} com sucesso.`, { id });
      void refresh('documents');
    } catch (error) {
      toast.error(error, { id });
    }
  };

  /** Pergunta e exclui. `true` quando o documento saiu. */
  const remove = async (document: Pick<DocumentItem, 'id' | 'description'>): Promise<boolean> => {
    const confirmed = await confirm({
      title: 'Deseja excluir este documento?',
      message: document.description,
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (!confirmed) return false;
    const id = toast.loading('Excluindo documento…');
    try {
      await api.del(`/documents/${document.id}`);
      toast.success('O documento foi excluído.', { id });
      void refresh('documents');
      return true;
    } catch (error) {
      toast.error(error, { id });
      return false;
    }
  };

  const actionsOf = (document: DocumentItem): MenuAction[] => {
    const link = document.kind === 'LINK';
    const manage = canManage(document);
    const portal = manage && perms.feature('customerPortal');
    return [
      {
        label: link ? 'Abrir link' : 'Abrir',
        icon: link ? 'external-link' : 'eye',
        onPress: () => void open(document),
      },
      askAssistant({ type: 'document', id: document.id, label: document.description }),
      {
        label: 'Baixar',
        icon: 'download',
        hidden: link,
        onPress: () => void download(document, shareFile),
      },
      { label: 'Editar', icon: 'edit', hidden: !manage, onPress: () => edit(document) },
      {
        label: 'Compartilhar com clientes',
        icon: 'share-alt',
        hidden: !portal || document.shareWithClient,
        onPress: () => void setVisible(document, true),
      },
      {
        label: 'Ocultar dos clientes',
        icon: 'eye-slash',
        hidden: !portal || !document.shareWithClient,
        onPress: () => void setVisible(document, false),
      },
      {
        label: 'Excluir',
        icon: 'trash-alt',
        hidden: !manage,
        destructive: true,
        onPress: () => void remove(document),
      },
    ];
  };

  return {
    /** Documento sendo baixado: a linha dele gira. */
    busyId: openingId,
    canManage,
    open,
    download,
    edit,
    remove,
    menuOf: (document: DocumentItem): MenuContent => ({ actions: actionsOf(document) }),
  };
}

export type DocumentActions = ReturnType<typeof useDocumentActions>;
