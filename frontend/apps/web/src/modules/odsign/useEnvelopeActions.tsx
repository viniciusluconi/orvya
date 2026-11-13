import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Icon, useConfirm, useToast, type IconName, type MenuItem } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import type { RecordBulkAction } from '@/components/BulkTable';
import { downloadEnvelopeFile, envelopePath, ODSIGN_KEY, type EnvelopeDetail, type EnvelopeItem } from './api';
import { BulkLinkModal, BulkVoidModal, type BulkLinkValue, type BulkPrompt } from './BulkDialogs';
import { inProgress, LinkModal, openInOdsign, VoidModal } from './parts';

const appUrl = (e: EnvelopeItem) => (e as Partial<EnvelopeDetail>).appUrl ?? `https://app.odsign.com.br/envelopes/${encodeURIComponent(e.odsignId)}`;

let promptSeq = 0;
/** Abre o modal da ação em lote e espera a resposta (`null` quando a pessoa cancela). */
const ask = <V,>(set: (prompt: BulkPrompt<V> | null) => void, count: number) =>
  new Promise<V | null>((resolve) => set({ id: ++promptSeq, count, finish: (value) => { set(null); resolve(value); } }));
const needsPrompt = () => Promise.reject(new Error('Ação em lote sem os dados pedidos no modal.'));

export interface PrimaryAction {
  label: string;
  icon: IconName;
  run: () => void;
}

/**
 * Ações de um envelope, as mesmas da lista e dos detalhes do app do ODSign: botão principal conforme a situação
 * (Enviar no rascunho, Assinar quando é a vez do usuário do token, Reenviar em curso, Baixar concluído, Copiar nos
 * demais) e o menu Mais ações. O que a API não faz (corrigir, salvar como modelo) abre o envelope no ODSign. Excluir vale
 * só para o envelope anulado e só no Orvya: a API do ODSign não exclui, e lá ele continua na conta, anulado.
 */
export function useEnvelopeActions({ connected, onChanged, onDeleted }: { connected: boolean; onChanged?: (e: EnvelopeDetail) => void; onDeleted?: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const perms = usePerms();
  const [voiding, setVoiding] = useState<EnvelopeItem | null>(null);
  const [linking, setLinking] = useState<EnvelopeDetail | null>(null);
  const [bulkVoid, setBulkVoid] = useState<BulkPrompt<string> | null>(null);
  const [bulkLink, setBulkLink] = useState<BulkPrompt<BulkLinkValue> | null>(null);
  const writable = connected && !perms.readOnly;

  const refresh = (data?: EnvelopeDetail) => {
    qc.invalidateQueries({ queryKey: ODSIGN_KEY });
    if (data) onChanged?.(data);
  };

  const resend = async (e: EnvelopeItem) => {
    const id = toast.loading('Reenviando o convite…');
    try {
      const data = await api.post<EnvelopeDetail>(`/odsign/envelopes/${e.id}/resend`);
      toast.success(data.notice ?? 'Envelope reenviado aos destinatários.', { id, description: 'Quem está na vez recebe um novo link; o anterior deixa de funcionar.' });
      refresh(data);
    } catch (error) {
      toast.error(errorMessage(error), { id });
    }
  };

  const send = async (e: EnvelopeItem) => {
    const id = toast.loading('Enviando para assinatura…');
    try {
      const data = await api.post<EnvelopeDetail>(`/odsign/envelopes/${e.id}/send`);
      toast.success('Envelope enviado para assinatura.', { id });
      refresh(data);
    } catch (error) {
      toast.error(errorMessage(error), { id, description: 'Complete o rascunho no ODSign, se for o caso.', label: 'Abrir no ODSign', onClick: () => openInOdsign(appUrl(e)) });
    }
  };

  const download = (e: EnvelopeItem, kind: 'signed' | 'original' | 'certificate' | 'package' = 'signed') =>
    toast.promise(downloadEnvelopeFile(e.id, kind), { loading: 'Baixando do ODSign…', success: 'Arquivo baixado.' }).catch(() => undefined);

  const copy = (e: EnvelopeItem) => navigate(`/app/odsign/new?copiar=${encodeURIComponent(e.id)}`);

  const archive = async (e: EnvelopeItem) => {
    const id = toast.loading('Guardando o documento assinado no Orvya…');
    try {
      const data = await api.post<{ document: { id: string; description: string }; envelope: EnvelopeDetail }>(`/odsign/envelopes/${e.id}/archive`, {});
      toast.success('Documento assinado guardado nos documentos do Orvya.', { id, description: data.document.description });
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

  const remove = async (e: EnvelopeItem) => {
    const ok = await confirm({
      title: 'Excluir o envelope anulado?',
      message: `"${e.subject}" sai da lista de assinaturas eletrônicas do Orvya, dos contatos e dos processos vinculados.`,
      warning: 'O ODSign não exclui envelopes pela integração: na conta ODSign, ele continua na pasta de anulados.',
      confirmLabel: 'Excluir envelope',
      danger: true,
    });
    if (!ok) return;
    const id = toast.loading('Excluindo o envelope…');
    try {
      await api.del(`/odsign/envelopes/${e.id}`);
      toast.success('Envelope excluído do Orvya.', { id });
      qc.invalidateQueries({ queryKey: ODSIGN_KEY });
      onDeleted?.();
    } catch (error) {
      toast.error(errorMessage(error), { id });
    }
  };

  const primary = (e: EnvelopeItem): PrimaryAction | null => {
    if (e.status === 'created') return writable ? { label: 'Enviar', icon: 'send', run: () => void send(e) } : null;
    if (inProgress(e.status) && e.waitingFor === 'me') return { label: 'Assinar', icon: 'signature', run: () => openInOdsign(appUrl(e)) };
    if (inProgress(e.status)) return writable ? { label: 'Reenviar', icon: 'send', run: () => void resend(e) } : null;
    if (e.status === 'completed') return connected ? { label: 'Baixar', icon: 'download', run: () => void download(e) } : null;
    return perms.readOnly ? null : { label: 'Copiar', icon: 'content_copy', run: () => copy(e) };
  };

  const menu = (e: EnvelopeItem, opts: { details?: boolean } = {}): MenuItem[] => [
    { label: 'Abrir detalhes', icon: <Icon name="open_in_new" />, onClick: () => navigate(envelopePath(e.id)), hidden: opts.details },
    { label: 'Enviar', icon: <Icon name="send" />, onClick: () => void send(e), hidden: !writable || e.status !== 'created' },
    { label: 'Reenviar', icon: <Icon name="send" />, onClick: () => void resend(e), hidden: !writable || !inProgress(e.status) },
    { label: 'Corrigir no ODSign', icon: <Icon name="edit" />, onClick: () => openInOdsign(appUrl(e)), hidden: !connected || !(inProgress(e.status) || e.status === 'correct') },
    { label: 'Baixar documento', icon: <Icon name="download" />, onClick: () => void download(e), hidden: !connected || e.status !== 'completed' },
    { label: 'Salvar nos documentos do Orvya', icon: <Icon name="archive" />, onClick: () => void archive(e), hidden: !writable || e.status !== 'completed' || !!e.signedDocumentId },
    { label: 'Copiar', icon: <Icon name="content_copy" />, onClick: () => copy(e), hidden: perms.readOnly },
    { label: 'Vincular contato ou processo', icon: <Icon name="link" />, onClick: () => void openLink(e), hidden: perms.readOnly },
    { label: 'Histórico', icon: <Icon name="history" />, onClick: () => navigate(`${envelopePath(e.id)}?aba=historico`) },
    { label: 'Abrir no ODSign', icon: <Icon name="open_in_new" />, onClick: () => openInOdsign(appUrl(e)) },
    { separator: true, hidden: !writable || !(inProgress(e.status) || e.status === 'correct') },
    { label: 'Anular', icon: <Icon name="block" />, danger: true, onClick: () => setVoiding(e), hidden: !writable || !(inProgress(e.status) || e.status === 'correct') },
    { separator: true, hidden: perms.readOnly || e.status !== 'voided' },
    { label: 'Excluir', icon: <Icon name="delete" />, danger: true, onClick: () => void remove(e), hidden: perms.readOnly || e.status !== 'voided' },
  ];

  /**
   * Ações em lote das listas de envelopes: as mesmas do menu de cada linha, com as mesmas condições (o envelope que não
   * se aplica fica selecionado e é ignorado). Anular e vincular pedem o motivo ou o vínculo uma vez, para todos.
   */
  const bulk: RecordBulkAction<EnvelopeItem>[] = [
    { label: 'Enviar rascunhos', when: (e) => writable && e.status === 'created', run: (e) => api.post(`/odsign/envelopes/${e.id}/send`) },
    { label: 'Reenviar convites', when: (e) => writable && inProgress(e.status), run: (e) => api.post(`/odsign/envelopes/${e.id}/resend`) },
    { label: 'Baixar documentos assinados', when: (e) => connected && e.status === 'completed', concurrency: 1, run: (e) => downloadEnvelopeFile(e.id, 'signed') },
    {
      label: 'Salvar nos documentos do Orvya', when: (e) => writable && e.status === 'completed' && !e.signedDocumentId,
      run: (e) => api.post(`/odsign/envelopes/${e.id}/archive`, {}),
    },
    {
      label: 'Vincular contato ou processo', when: () => !perms.readOnly, run: needsPrompt,
      prepare: async (rows) => {
        const links = await ask(setBulkLink, rows.length);
        return links ? (e) => api.patch(`/odsign/envelopes/${e.id}`, links) : null;
      },
    },
    {
      label: 'Anular envelopes', danger: true, confirmInPrepare: true, when: (e) => writable && (inProgress(e.status) || e.status === 'correct'), run: needsPrompt,
      prepare: async (rows) => {
        const reason = await ask(setBulkVoid, rows.length);
        return reason ? (e) => api.post(`/odsign/envelopes/${e.id}/void`, { reason }) : null;
      },
    },
    {
      label: 'Excluir envelopes anulados', danger: true, when: (e) => !perms.readOnly && e.status === 'voided', run: (e) => api.del(`/odsign/envelopes/${e.id}`),
      confirmation: 'Os envelopes anulados saem do Orvya. Na conta ODSign, eles continuam na pasta de anulados: o ODSign não exclui pela integração.',
    },
  ];

  const dialogs: ReactNode = (
    <>
      <VoidModal envelope={voiding} onClose={() => setVoiding(null)} onVoided={(data) => refresh(data)} />
      <LinkModal envelope={linking} onClose={() => setLinking(null)} onSaved={(data) => refresh(data)} />
      <BulkVoidModal prompt={bulkVoid} />
      <BulkLinkModal prompt={bulkLink} />
    </>
  );

  return { primary, menu, bulk, dialogs, resend, send, download, archive, copy, openLink, remove, void: setVoiding };
}
