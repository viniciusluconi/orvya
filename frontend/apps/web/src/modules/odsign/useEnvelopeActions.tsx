import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Icon, useConfirm, useToast, type IconName, type MenuItem } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import type { RecordBulkAction } from '@/components/BulkTable';
import { viewApiFile } from '@/components/document-viewer';
import {
  downloadEnvelopeFile,
  envelopePath,
  ODSIGN_KEY,
  type EnvelopeDetail,
  type EnvelopeItem,
} from './api';
import { BulkLinkModal, BulkVoidModal, type BulkLinkValue, type BulkPrompt } from './BulkDialogs';
import { inProgress, LinkModal, voidable, VoidModal } from './parts';

let promptSeq = 0;
/** Abre o modal da ação em lote e espera a resposta (`null` quando a pessoa cancela). */
const ask = <V,>(set: (prompt: BulkPrompt<V> | null) => void, count: number) =>
  new Promise<V | null>((resolve) =>
    set({
      id: ++promptSeq,
      count,
      finish: (value) => {
        set(null);
        resolve(value);
      },
    }),
  );
const needsPrompt = () => Promise.reject(new Error('Ação em lote sem os dados pedidos no modal.'));

/** Fora dos excluídos: só nele valem enviar, anular, vincular e as demais ações que mudam o envelope. */
const active = (e: EnvelopeItem) => !e.deletedAt;

/**
 * Confirmação da exclusão conforme a situação: o que sai do Orvya e o que continua na conta ODSign, que não exclui
 * envelopes pela integração.
 */
function deleteCopy(e: EnvelopeItem): { title: string; message: string; warning: string } {
  const message = `“${e.subject}” sai da lista, do contato e do processo vinculados e vai para os Excluídos, de onde pode voltar.`;
  if (e.status === 'created') {
    return {
      title: 'Excluir o rascunho?',
      message,
      warning: 'Na conta ODSign, o rascunho continua em Rascunhos.',
    };
  }
  if (e.status === 'completed') {
    const kept = e.signedDocumentId ? ', e o documento já guardado nos documentos do Orvya continua lá' : '';
    return {
      title: 'Excluir o envelope concluído?',
      message,
      warning: `Na conta ODSign, o envelope e o documento assinado continuam guardados${kept}.`,
    };
  }
  return {
    title: 'Excluir o envelope?',
    message,
    warning: 'Na conta ODSign, o envelope continua como está.',
  };
}

export interface PrimaryAction {
  /** A mesma ação no menu Mais ações, que não a repete quando o botão aparece ao lado (lista e detalhes). */
  key: 'restore' | 'send' | 'resend' | 'download' | 'copy';
  label: string;
  icon: IconName;
  run: () => void;
}

/**
 * Ações de um envelope na lista, nos detalhes e na aba Assinaturas do contato: botão principal conforme a situação
 * (Enviar no rascunho, Reenviar em curso, Baixar concluído, Copiar nos demais, Restaurar nos excluídos) e o menu Mais
 * ações. Tudo funciona pelo Orvya: nem todos que usam a integração entram no app do ODSign, então nada aqui abre o
 * envelope lá (assinar, corrigir e editar rascunho ficam com quem tem a conta ODSign).
 *
 * Excluir segue o Eliminar do app do ODSign: rascunho, concluído, recusado, anulado e expirado saem direto; em curso ou a
 * corrigir, "Anular e excluir" anula antes, com o motivo. A exclusão é só no Orvya (a API do ODSign não exclui): o
 * envelope vai para os Excluídos, de onde volta pelo Desfazer do aviso ou por Restaurar.
 */
export function useEnvelopeActions({
  connected,
  onChanged,
  onDeleted,
}: {
  connected: boolean;
  onChanged?: (e: EnvelopeDetail) => void;
  onDeleted?: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const perms = usePerms();
  const [voiding, setVoiding] = useState<EnvelopeItem | null>(null);
  // Fica com o último modo ao fechar, para o título do modal não trocar durante a animação de saída.
  const [voidAndDelete, setVoidAndDelete] = useState(false);
  const [linking, setLinking] = useState<EnvelopeDetail | null>(null);
  const [bulkVoid, setBulkVoid] = useState<BulkPrompt<string> | null>(null);
  const [bulkLink, setBulkLink] = useState<BulkPrompt<BulkLinkValue> | null>(null);
  const writable = connected && !perms.readOnly;
  /** Fora de curso, a exclusão é só no Orvya (sem a conta conectada); em curso, ela anula antes no ODSign. */
  const canDelete = (e: EnvelopeItem) => active(e) && !perms.readOnly && (connected || !voidable(e.status));

  const refresh = (data?: EnvelopeDetail) => {
    qc.invalidateQueries({ queryKey: ODSIGN_KEY });
    if (data) onChanged?.(data);
  };

  const openVoid = (e: EnvelopeItem, remove: boolean) => {
    setVoidAndDelete(remove);
    setVoiding(e);
  };

  const deleted = () => {
    qc.invalidateQueries({ queryKey: ODSIGN_KEY });
    onDeleted?.();
  };

  const resend = async (e: EnvelopeItem) => {
    const id = toast.loading('Reenviando o convite…');
    try {
      const data = await api.post<EnvelopeDetail>(`/odsign/envelopes/${e.id}/resend`);
      toast.success(data.notice ?? 'Envelope reenviado aos destinatários.', {
        id,
        description: 'Quem está na vez recebe um novo link; o anterior deixa de funcionar.',
      });
      refresh(data);
    } catch (error) {
      toast.error(errorMessage(error), { id });
    }
  };

  const copy = (e: EnvelopeItem) => navigate(`/app/odsign/new?copiar=${encodeURIComponent(e.id)}`);

  const send = async (e: EnvelopeItem) => {
    const id = toast.loading('Enviando para assinatura…');
    try {
      const data = await api.post<EnvelopeDetail>(`/odsign/envelopes/${e.id}/send`);
      toast.success('Envelope enviado para assinatura.', { id });
      refresh(data);
    } catch (error) {
      // O rascunho não é editado pelo Orvya: para corrigir, a cópia abre o Configurar envelope com os mesmos dados.
      toast.error(errorMessage(error), {
        id,
        description: 'Para corrigir o rascunho, copie o envelope, ajuste o que faltar e envie de novo.',
        action: perms.readOnly ? undefined : { label: 'Copiar', onClick: () => copy(e) },
      });
    }
  };

  const download = (e: EnvelopeItem, kind: 'signed' | 'original' | 'certificate' | 'package' = 'signed') =>
    toast
      .promise(downloadEnvelopeFile(e.id, kind), {
        loading: 'Baixando do ODSign…',
        success: 'Arquivo baixado.',
      })
      .catch(() => undefined);

  /** Abre o arquivo do envelope no visualizador do app; o download fica lá dentro (botão Baixar). */
  const view = (e: EnvelopeItem, kind: 'signed' | 'original' | 'certificate' = 'signed') =>
    viewApiFile(`/odsign/envelopes/${e.id}/documents/${kind}`, {
      name: `${e.subject.replace(/\.pdf$/i, '')}${kind === 'signed' ? '' : kind === 'original' ? ' (original)' : ' (relatório)'}.pdf`,
    });

  const archive = async (e: EnvelopeItem) => {
    const id = toast.loading('Guardando o documento assinado no Orvya…');
    try {
      const data = await api.post<{
        document: { id: string; description: string };
        envelope: EnvelopeDetail;
      }>(`/odsign/envelopes/${e.id}/archive`, {});
      toast.success('Documento assinado guardado nos documentos do Orvya.', {
        id,
        description: data.document.description,
      });
      refresh(data.envelope);
    } catch (error) {
      toast.error(errorMessage(error), { id });
    }
  };

  const openLink = async (e: EnvelopeItem) => {
    if ((e as Partial<EnvelopeDetail>).actions) return setLinking(e as EnvelopeDetail);
    try {
      setLinking(await api.get<EnvelopeDetail>(`/odsign/envelopes/${e.id}`));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const restore = async (e: EnvelopeItem) => {
    const id = toast.loading('Restaurando o envelope…');
    try {
      const data = await api.post<EnvelopeDetail>(`/odsign/envelopes/${e.id}/restore`);
      toast.success('Envelope restaurado.', { id });
      refresh(data);
    } catch (error) {
      toast.error(errorMessage(error), { id });
    }
  };

  /** Em curso, abre "Anular e excluir" (com o motivo); nas demais situações, confirma e exclui, com Desfazer no aviso. */
  const remove = async (e: EnvelopeItem) => {
    if (voidable(e.status)) return openVoid(e, true);
    if (!(await confirm({ ...deleteCopy(e), confirmLabel: 'Excluir', danger: true }))) return;
    const id = toast.loading('Excluindo o envelope…');
    try {
      await api.del(`/odsign/envelopes/${e.id}`);
      toast.success('Envelope excluído do Orvya.', {
        id,
        description: 'Para vê-lo de novo, filtre pela situação Excluídos.',
        action: { label: 'Desfazer', onClick: () => void restore(e) },
      });
      deleted();
    } catch (error) {
      toast.error(errorMessage(error), { id });
    }
  };

  const primary = (e: EnvelopeItem): PrimaryAction | null => {
    if (!active(e))
      return perms.readOnly
        ? null
        : { key: 'restore', label: 'Restaurar', icon: 'undo-alt', run: () => void restore(e) };
    if (e.status === 'created')
      return writable ? { key: 'send', label: 'Enviar', icon: 'paper-plane', run: () => void send(e) } : null;
    if (inProgress(e.status))
      return writable
        ? { key: 'resend', label: 'Reenviar', icon: 'repeat', run: () => void resend(e) }
        : null;
    if (e.status === 'completed')
      return connected
        ? { key: 'download', label: 'Visualizar', icon: 'eye', run: () => view(e) }
        : null;
    return perms.readOnly ? null : { key: 'copy', label: 'Copiar', icon: 'copy', run: () => copy(e) };
  };

  /**
   * Menu Mais ações. `details`: já nos detalhes (sem Abrir detalhes). `withPrimary`: o botão principal aparece ao lado,
   * então o menu não repete a mesma ação (na aba Assinaturas do contato, só há o menu, com todas).
   */
  const menu = (e: EnvelopeItem, opts: { details?: boolean; withPrimary?: boolean } = {}): MenuItem[] => {
    const shown = opts.withPrimary ? primary(e)?.key : undefined;
    const details: MenuItem = {
      label: 'Abrir detalhes',
      icon: <Icon name="external-link" />,
      onClick: () => navigate(envelopePath(e.id)),
      hidden: opts.details,
    };
    const downloadItem: MenuItem = {
      label: 'Visualizar documento',
      icon: <Icon name="eye" />,
      onClick: () => view(e),
      hidden: !connected || e.status !== 'completed' || shown === 'download',
    };
    const history: MenuItem = {
      label: 'Histórico',
      icon: <Icon name="history" />,
      onClick: () => navigate(`${envelopePath(e.id)}?aba=historico`),
    };
    // Nos excluídos, como no envelope eliminado do app do ODSign: restaurar, mais os downloads e o histórico.
    if (!active(e))
      return [
        details,
        {
          label: 'Restaurar',
          icon: <Icon name="undo-alt" />,
          onClick: () => void restore(e),
          hidden: perms.readOnly || shown === 'restore',
        },
        downloadItem,
        history,
      ];
    const canVoid = writable && voidable(e.status);
    return [
      details,
      {
        label: 'Enviar',
        icon: <Icon name="paper-plane" />,
        onClick: () => void send(e),
        hidden: !writable || e.status !== 'created' || shown === 'send',
      },
      {
        label: 'Reenviar',
        icon: <Icon name="repeat" />,
        onClick: () => void resend(e),
        hidden: !writable || !inProgress(e.status) || shown === 'resend',
      },
      downloadItem,
      {
        label: 'Salvar nos documentos do Orvya',
        icon: <Icon name="archive" />,
        onClick: () => void archive(e),
        hidden: !writable || e.status !== 'completed' || !!e.signedDocumentId,
      },
      {
        label: 'Copiar',
        icon: <Icon name="copy" />,
        onClick: () => copy(e),
        hidden: perms.readOnly || shown === 'copy',
      },
      {
        label: 'Vincular contato ou processo',
        icon: <Icon name="link" />,
        onClick: () => void openLink(e),
        hidden: perms.readOnly,
      },
      history,
      { separator: true, hidden: !canVoid && !canDelete(e) },
      {
        label: 'Anular',
        icon: <Icon name="ban" />,
        danger: true,
        onClick: () => openVoid(e, false),
        hidden: !canVoid,
      },
      {
        label: voidable(e.status) ? 'Anular e excluir' : 'Excluir',
        icon: <Icon name="trash-alt" />,
        danger: true,
        onClick: () => void remove(e),
        hidden: !canDelete(e),
      },
    ];
  };

  /**
   * Ações em lote das listas de envelopes: as mesmas do menu de cada linha, com as mesmas condições (o envelope que não
   * se aplica fica selecionado e é ignorado). Anular e vincular pedem o motivo ou o vínculo uma vez, para todos. Excluir
   * em lote, como no app do ODSign, deixa de fora os envelopes em curso: anule antes.
   */
  const bulk: RecordBulkAction<EnvelopeItem>[] = [
    {
      label: 'Enviar rascunhos',
      when: (e) => writable && active(e) && e.status === 'created',
      run: (e) => api.post(`/odsign/envelopes/${e.id}/send`),
    },
    {
      label: 'Reenviar convites',
      when: (e) => writable && active(e) && inProgress(e.status),
      run: (e) => api.post(`/odsign/envelopes/${e.id}/resend`),
    },
    {
      label: 'Baixar documentos assinados',
      when: (e) => connected && e.status === 'completed',
      concurrency: 1,
      run: (e) => downloadEnvelopeFile(e.id, 'signed'),
    },
    {
      label: 'Salvar nos documentos do Orvya',
      when: (e) => writable && active(e) && e.status === 'completed' && !e.signedDocumentId,
      run: (e) => api.post(`/odsign/envelopes/${e.id}/archive`, {}),
    },
    {
      label: 'Vincular contato ou processo',
      when: (e) => !perms.readOnly && active(e),
      run: needsPrompt,
      prepare: async (rows) => {
        const links = await ask(setBulkLink, rows.length);
        return links ? (e) => api.patch(`/odsign/envelopes/${e.id}`, links) : null;
      },
    },
    {
      label: 'Anular envelopes',
      danger: true,
      confirmInPrepare: true,
      when: (e) => writable && active(e) && voidable(e.status),
      run: needsPrompt,
      prepare: async (rows) => {
        const reason = await ask(setBulkVoid, rows.length);
        return reason ? (e) => api.post(`/odsign/envelopes/${e.id}/void`, { reason }) : null;
      },
    },
    {
      label: 'Excluir envelopes',
      danger: true,
      when: (e) => canDelete(e) && !voidable(e.status),
      run: (e) => api.del(`/odsign/envelopes/${e.id}`),
      confirmation:
        'Os envelopes vão para os Excluídos, de onde podem voltar; na conta ODSign, continuam como estão. Os em curso ficam de fora: anule antes.',
    },
    {
      label: 'Restaurar envelopes',
      when: (e) => !perms.readOnly && !active(e),
      run: (e) => api.post(`/odsign/envelopes/${e.id}/restore`),
    },
  ];

  const dialogs: ReactNode = (
    <>
      <VoidModal
        envelope={voiding}
        remove={voidAndDelete}
        onClose={() => setVoiding(null)}
        onVoided={(data) => refresh(data)}
        onDeleted={deleted}
      />
      <LinkModal envelope={linking} onClose={() => setLinking(null)} onSaved={(data) => refresh(data)} />
      <BulkVoidModal prompt={bulkVoid} />
      <BulkLinkModal prompt={bulkLink} />
    </>
  );

  return {
    primary,
    view,
    menu,
    bulk,
    dialogs,
    resend,
    send,
    download,
    archive,
    copy,
    openLink,
    remove,
    restore,
    canDelete,
    void: (e: EnvelopeItem) => openVoid(e, false),
  };
}
