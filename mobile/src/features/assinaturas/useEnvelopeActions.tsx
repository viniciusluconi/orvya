import { useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import type { MenuAction, MenuContent, MenuIcon } from '@/components/Menu';
import { useToast } from '@/components/Toast';
import type { QuickAction } from '@/components/ActionRow';
import { useFileOpener } from '@/features/documentos/useFileOpener';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { ApiError } from '@/lib/errors';
import { openFile, shareFile, type FileRequest } from '@/lib/files';
import { useRefreshAreas } from '@/lib/refresh';
import { inProgress, voidable } from './labels';
import { LinkSheet, type EnvelopeLinks } from './LinkSheet';
import { envelopeKey } from './queries';
import { neutralError, signatures, withoutProvider } from './service';
import type { EnvelopeDetail, EnvelopeFileKind, EnvelopeItem } from './types';
import { VoidSheet } from './VoidSheet';

export const envelopeHref = (id: string, section?: string) =>
  `/assinaturas/${id}${section ? `?secao=${section}` : ''}` as Href;

/** Confirmação da exclusão conforme a situação. Ela vale só no Orvya e tem volta pelos Excluídos. */
const DELETE_TITLE: Partial<Record<EnvelopeItem['status'], string>> = {
  created: 'Excluir o rascunho?',
  completed: 'Excluir o envelope concluído?',
};

const FILE_SUFFIX: Record<EnvelopeFileKind, string> = {
  signed: '.pdf',
  original: ' (original).pdf',
  certificate: ' (relatório).pdf',
  package: ' (trilha completa).zip',
};

export interface PrimaryAction {
  label: string;
  /** O mesmo no botão, no gesto e no menu. */
  icon: MenuIcon;
  run: () => void;
}

/**
 * Ações de um envelope na lista, nos detalhes e na ficha do contato, com as regras do web: reenviar e anular em curso,
 * enviar o rascunho, abrir o concluído, vincular, excluir e restaurar. Criar e copiar ficam no computador.
 *
 * Renderize `dialogs` na tela: são as folhas do motivo da anulação e dos vínculos.
 */
export function useEnvelopeActions({
  connected,
  onDeleted,
}: {
  /** A conta de assinaturas responde: sem ela, só valem as ações que ficam no Orvya. */
  connected: boolean;
  onDeleted?: () => void;
}) {
  const perms = usePerms();
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const { openingId, deliver } = useFileOpener();
  const [working, setWorking] = useState<string[]>([]);
  const [voiding, setVoiding] = useState<EnvelopeItem | null>(null);
  const [removing, setRemoving] = useState(false);
  const [linking, setLinking] = useState<EnvelopeItem | null>(null);

  const writable = connected && !perms.readOnly;
  const active = (envelope: EnvelopeItem) => !envelope.deletedAt;
  /** Em curso, excluir anula antes, o que pede a conta ligada; nas demais situações, só sai do Orvya. */
  const canDelete = (envelope: EnvelopeItem) =>
    active(envelope) && !perms.readOnly && (connected || !voidable(envelope.status));
  /** Sem a conta ligada, ainda abre a cópia assinada que ficou guardada em Documentos. */
  const canOpen = (envelope: EnvelopeItem) =>
    envelope.status === 'completed' && (connected || !!envelope.signedDocumentId);

  const store = (envelope: EnvelopeDetail) => client.setQueryData(envelopeKey(envelope.id), envelope);

  /** Um aviso só, do andamento ao resultado, e a lista atualizada no fim. `true` quando deu certo. */
  const perform = async (
    envelope: EnvelopeItem,
    loading: string,
    work: (toastId: number) => Promise<void>,
    /** O que fazer quando o serviço recusa os dados do envelope. */
    advice?: string,
  ): Promise<boolean> => {
    if (working.includes(envelope.id)) return false;
    setWorking((current) => [...current, envelope.id]);
    const id = toast.loading(loading);
    try {
      await work(id);
      return true;
    } catch (error) {
      const refused = error instanceof ApiError && error.status === 422;
      toast.error(error, { id, description: refused ? advice : undefined });
      return false;
    } finally {
      setWorking((current) => current.filter((id) => id !== envelope.id));
      // Também na falha: sem resposta, o convite ou a anulação podem ter saído, e a tela não pode oferecer de novo.
      void refresh('odsign');
    }
  };

  const send = async (envelope: EnvelopeItem) => {
    const confirmed = await confirm({
      title: 'Enviar para assinatura?',
      message: envelope.recipientsText
        ? `Recebem o convite agora: ${envelope.recipientsText}.`
        : 'Os destinatários recebem o convite agora.',
      confirmLabel: 'Enviar',
    });
    if (!confirmed) return;
    await perform(
      envelope,
      'Enviando para assinatura…',
      async (id) => {
        store(await signatures.post<EnvelopeDetail>(`/envelopes/${envelope.id}/send`));
        toast.success('Envelope enviado para assinatura.', { id });
      },
      'Para corrigir o rascunho, abra o Orvya no computador.',
    );
  };

  const resend = async (envelope: EnvelopeItem) => {
    const confirmed = await confirm({
      title: 'Reenviar o convite?',
      message: 'Quem está na vez recebe um novo link; o anterior deixa de funcionar.',
      confirmLabel: 'Reenviar',
    });
    if (!confirmed) return;
    await perform(envelope, 'Reenviando o convite…', async (id) => {
      const saved = await signatures.post<EnvelopeDetail>(`/envelopes/${envelope.id}/resend`);
      store(saved);
      toast.success(withoutProvider(saved.notice) ?? 'Envelope reenviado aos destinatários.', { id });
    });
  };

  const open = async (envelope: EnvelopeItem, request: FileRequest, how = openFile) => {
    try {
      await deliver(envelope.id, request, how);
    } catch (error) {
      toast.error(neutralError(error, 'O arquivo ainda não está disponível.'));
    }
  };

  const openEnvelopeFile = (envelope: EnvelopeItem, kind: EnvelopeFileKind) =>
    open(
      envelope,
      {
        path: `/odsign/envelopes/${envelope.id}/documents/${kind}`,
        name: `${envelope.subject.replace(/\.pdf$/i, '')}${FILE_SUFFIX[kind]}`,
        title: envelope.subject,
      },
      kind === 'package' ? shareFile : openFile,
    );

  /** Documento assinado: do serviço ou, sem a conta ligada, a cópia guardada em Documentos. */
  const openSigned = (envelope: EnvelopeItem) =>
    connected || !envelope.signedDocumentId
      ? openEnvelopeFile(envelope, 'signed')
      : open(envelope, {
          path: `/documents/${envelope.signedDocumentId}/download`,
          name: `${envelope.subject}.pdf`,
          title: envelope.subject,
        });

  const restore = (envelope: EnvelopeItem) =>
    perform(envelope, 'Restaurando o envelope…', async (id) => {
      store(await signatures.post<EnvelopeDetail>(`/envelopes/${envelope.id}/restore`));
      toast.success('Envelope restaurado.', { id });
    });

  const startVoid = (envelope: EnvelopeItem, remove: boolean) => {
    setRemoving(remove);
    setVoiding(envelope);
  };

  const confirmVoid = async (reason: string) => {
    if (!voiding) return false;
    const { id: envelopeId } = voiding;
    if (!removing)
      return perform(voiding, 'Anulando o envelope…', async (id) => {
        store(await signatures.post<EnvelopeDetail>(`/envelopes/${envelopeId}/void`, { reason }));
        toast.success('Envelope anulado.', {
          id,
          description: 'Os destinatários já avisados recebem a notificação com o motivo.',
        });
      });
    const done = await perform(voiding, 'Anulando o envelope…', async (id) => {
      const { voided } = await signatures.del<{ voided: boolean }>(`/envelopes/${envelopeId}`, { reason });
      toast.success(voided ? 'Envelope anulado e excluído do Orvya.' : 'Envelope excluído do Orvya.', {
        id,
        description: voided
          ? 'Os destinatários já avisados recebem a notificação com o motivo. O envelope fica nos Excluídos.'
          : 'O envelope não existe mais no serviço de assinaturas e saiu sem ser anulado.',
      });
    });
    if (done) onDeleted?.();
    return done;
  };

  /** Em curso, pede o motivo e anula antes; nas demais situações, confirma e exclui, com "Desfazer" no aviso. */
  const remove = async (envelope: EnvelopeItem) => {
    if (voidable(envelope.status)) {
      startVoid(envelope, true);
      return;
    }
    const confirmed = await confirm({
      title: DELETE_TITLE[envelope.status] ?? 'Excluir o envelope?',
      message: `“${envelope.subject}” sai da lista, do contato e do processo vinculados e vai para os Excluídos, de onde pode voltar.${
        envelope.signedDocumentId ? ' O documento assinado continua em Documentos.' : ''
      }`,
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (!confirmed) return;
    const done = await perform(envelope, 'Excluindo o envelope…', async (id) => {
      await signatures.del(`/envelopes/${envelope.id}`);
      toast.success('Envelope excluído do Orvya.', {
        id,
        description: 'Para vê-lo de novo, filtre pela situação Excluídos.',
        action: { label: 'Desfazer', onPress: () => void restore(envelope) },
      });
    });
    if (done) onDeleted?.();
  };

  const saveLinks = async (links: EnvelopeLinks) => {
    if (!linking) return false;
    const { id: envelopeId } = linking;
    return perform(linking, 'Salvando vínculos…', async (id) => {
      store(await signatures.patch<EnvelopeDetail>(`/envelopes/${envelopeId}`, links));
      toast.success('Vínculos do envelope atualizados.', { id });
    });
  };

  /** Ação da situação, em destaque nos detalhes. */
  const primary = (envelope: EnvelopeItem): PrimaryAction | null => {
    if (!active(envelope))
      return perms.readOnly ? null : { label: 'Restaurar', icon: 'undo', run: () => void restore(envelope) };
    if (envelope.status === 'created' && writable)
      return { label: 'Enviar', icon: 'paper-plane', run: () => void send(envelope) };
    if (inProgress(envelope.status) && writable)
      return { label: 'Reenviar', icon: 'repeat', run: () => void resend(envelope) };
    if (canOpen(envelope))
      return { label: 'Visualizar documento', icon: 'eye', run: () => void openSigned(envelope) };
    return null;
  };

  /** Mais ações, na ordem do web. `inside`: já nos detalhes, com a ação principal e o histórico à vista. */
  const actionsOf = (envelope: EnvelopeItem, inside: boolean): MenuAction[] => {
    const main = primary(envelope);
    const canVoid = writable && active(envelope) && voidable(envelope.status);
    return [
      {
        label: 'Abrir detalhes',
        icon: 'external-link',
        hidden: inside,
        onPress: () => router.push(envelopeHref(envelope.id)),
      },
      {
        label: main?.label ?? '',
        icon: main?.icon,
        hidden: inside || !main,
        onPress: () => main?.run(),
      },
      {
        label: 'Visualizar documento',
        icon: 'eye',
        hidden: active(envelope) || !canOpen(envelope),
        onPress: () => void openSigned(envelope),
      },
      {
        label: 'Vincular contato ou processo',
        icon: 'link',
        hidden: !active(envelope) || perms.readOnly,
        onPress: () => setLinking(envelope),
      },
      {
        label: 'Histórico',
        icon: 'history',
        hidden: inside,
        onPress: () => router.push(envelopeHref(envelope.id, 'historico')),
      },
      {
        label: 'Anular',
        icon: 'ban',
        destructive: true,
        hidden: !canVoid,
        onPress: () => startVoid(envelope, false),
      },
      {
        label: removeLabel(envelope),
        icon: 'trash-alt',
        destructive: true,
        hidden: !canDelete(envelope),
        onPress: () => void remove(envelope),
      },
    ];
  };

  const removeLabel = (envelope: EnvelopeItem) =>
    voidable(envelope.status) ? 'Anular e excluir' : 'Excluir';

  /** As mais usadas, no gesto da linha. */
  const quick = (envelope: EnvelopeItem): QuickAction[] => {
    const main = primary(envelope);
    return [
      ...(main ? [{ label: main.label, icon: main.icon, tone: 'primary' as const, onPress: main.run }] : []),
      ...(canDelete(envelope)
        ? [
            {
              label: removeLabel(envelope),
              icon: 'trash-alt' as const,
              tone: 'danger' as const,
              onPress: () => void remove(envelope),
            },
          ]
        : []),
    ];
  };

  return {
    /** Com uma operação ou um download em andamento. */
    isBusy: ({ id }: EnvelopeItem) => working.includes(id) || openingId === id,
    primary,
    quick,
    canDelete,
    canOpen,
    remove,
    openEnvelopeFile,
    openSigned,
    hasMenu: (envelope: EnvelopeItem) => actionsOf(envelope, true).some((action) => !action.hidden),
    menuOf: (envelope: EnvelopeItem, { inside = false } = {}): MenuContent => ({
      actions: actionsOf(envelope, inside),
    }),
    dialogs: (
      <>
        <VoidSheet
          envelope={voiding}
          remove={removing}
          onClose={() => setVoiding(null)}
          onConfirm={confirmVoid}
        />
        <LinkSheet envelope={linking} onClose={() => setLinking(null)} onSave={saveLinks} />
      </>
    ),
  };
}

export type EnvelopeActions = ReturnType<typeof useEnvelopeActions>;
