import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AddFileButton, AttachmentRow } from '@/components/Attachments';
import { Button, ButtonRow } from '@/components/Button';
import { Divider } from '@/components/Card';
import { useToast } from '@/components/Toast';
import { DocumentPicker } from '@/features/documentos/DocumentPicker';
import { useDocumentActions } from '@/features/documentos/useDocumentActions';
import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { openFile, type PickedFile } from '@/lib/files';
import { useRefreshAreas } from '@/lib/refresh';
import { space } from '@/theme';
import { activityKey, linkDocuments, uploadAttachments } from './queries';
import type { ActivityAttachment, ActivityDetail, ActivityDocument } from './types';

/** Linha de apoio de um documento do escritório anexado à atividade. */
export const linkedDocumentDetail = (
  document: Pick<ActivityDocument, 'kind' | 'fileName' | 'description'>,
) =>
  document.kind === 'LINK'
    ? 'Documento do Orvya'
    : `Documento do Orvya · ${document.fileName ?? `${document.description}.pdf`}`;

/** Anexos de uma atividade que já existe: cada arquivo entra e sai na hora, sem esperar um "Salvar". */
export function ActivityAttachments({
  activity,
  canEdit,
  onBusyChange,
}: {
  activity: Pick<ActivityDetail, 'id' | 'attachments' | 'documents'>;
  canEdit: boolean;
  /** Um envio em andamento segura a saída da tela e o "Salvar" do formulário. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const documents = useDocumentActions();
  const [picking, setPicking] = useState(false);
  /** Item sendo baixado, enviado ou excluído. */
  const [busyId, setBusyId] = useState<string | null>(null);
  const running = useRef(false);

  /** Uma operação por vez; a resposta traz a lista inteira, que substitui a da tela. */
  const change = async <K extends 'attachments' | 'documents'>(
    field: K,
    itemId: string,
    texts: { loading: string; done: string },
    send: () => Promise<ActivityDetail[K]>,
  ) => {
    if (running.current) return;
    running.current = true;
    setBusyId(itemId);
    onBusyChange?.(true);
    const id = toast.loading(texts.loading);
    try {
      const items = await send();
      client.setQueryData<ActivityDetail>(
        activityKey(activity.id),
        (current) => current && { ...current, [field]: items },
      );
      toast.success(texts.done, { id });
      void refresh('activities');
    } catch (error) {
      toast.error(error, { id });
    } finally {
      running.current = false;
      setBusyId(null);
      onBusyChange?.(false);
    }
  };

  const upload = (files: PickedFile[]) =>
    change(
      'attachments',
      'upload',
      files.length > 1
        ? { loading: 'Enviando arquivos…', done: 'Arquivos anexados.' }
        : { loading: 'Enviando arquivo…', done: 'Arquivo anexado.' },
      () => uploadAttachments(activity.id, files),
    );

  const removeFile = async (file: ActivityAttachment) => {
    const confirmed = await confirm({
      title: 'Excluir anexo?',
      message: `O arquivo "${file.fileName}" será excluído da atividade.`,
      confirmLabel: 'Excluir mesmo assim',
      destructive: true,
    });
    if (confirmed)
      await change('attachments', file.id, { loading: 'Excluindo anexo…', done: 'Anexo excluído.' }, () =>
        api.del<ActivityAttachment[]>(`/activities/${activity.id}/attachments/${file.id}`),
      );
  };

  const link = (ids: string[]) => {
    const fresh = ids.filter((id) => !activity.documents.some((document) => document.id === id));
    if (fresh.length)
      void change(
        'documents',
        'link',
        fresh.length > 1
          ? { loading: 'Anexando documentos…', done: 'Documentos anexados.' }
          : { loading: 'Anexando documento…', done: 'Documento anexado.' },
        () => linkDocuments(activity.id, fresh),
      );
  };

  const unlink = async (document: ActivityDocument) => {
    const confirmed = await confirm({
      title: 'Remover documento?',
      message: `"${document.description}" sai desta atividade e continua em Documentos.`,
      confirmLabel: 'Remover',
    });
    if (confirmed)
      await change(
        'documents',
        document.id,
        { loading: 'Removendo documento…', done: 'Documento removido da atividade.' },
        () => api.del<ActivityDocument[]>(`/activities/${activity.id}/documents/${document.id}`),
      );
  };

  const open = async (file: ActivityAttachment) => {
    setBusyId(file.id);
    try {
      await openFile({
        path: `/activities/${activity.id}/attachments/${file.id}`,
        name: file.fileName,
        title: file.fileName,
      });
    } catch (error) {
      toast.error(error);
    } finally {
      setBusyId(null);
    }
  };

  const busy = busyId !== null;
  return (
    <View>
      {activity.attachments.map((file) => (
        <View key={file.id}>
          <AttachmentRow
            name={file.fileName}
            size={file.sizeBytes}
            mime={file.mimeType}
            loading={busyId === file.id}
            removeLabel={`Excluir ${file.fileName}`}
            onPress={() => void open(file)}
            onRemove={canEdit ? () => void removeFile(file) : undefined}
          />
          <Divider />
        </View>
      ))}
      {activity.documents.map((document) => (
        <View key={document.id}>
          <AttachmentRow
            name={document.description}
            mime={document.mimeType}
            description={linkedDocumentDetail(document)}
            loading={busyId === document.id || documents.busyId === document.id}
            removeLabel={`Remover ${document.description} da atividade`}
            onPress={() => void documents.open(document)}
            onRemove={canEdit ? () => void unlink(document) : undefined}
          />
          <Divider />
        </View>
      ))}
      {canEdit && (
        <ButtonRow style={styles.add}>
          <AddFileButton
            variant="link"
            label="Adicionar anexo"
            loading={busyId === 'upload'}
            disabled={busy}
            onPick={(files) => void upload(files)}
          />
          <Button
            title="Escolher dos documentos do Orvya"
            variant="link"
            disabled={busy}
            onPress={() => setPicking(true)}
            style={styles.link}
          />
        </ButtonRow>
      )}
      {canEdit && (
        <DocumentPicker
          open={picking}
          onClose={() => setPicking(false)}
          excludeIds={activity.documents.map((document) => document.id)}
          onPick={(picked) => link(picked.map((document) => document.id))}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  add: { columnGap: space.lg, rowGap: space.xs, paddingTop: space.xs, marginLeft: -space.sm },
  link: { alignSelf: 'flex-start' },
});
