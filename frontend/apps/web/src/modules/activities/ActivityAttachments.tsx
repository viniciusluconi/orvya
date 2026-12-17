import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, FileDrop, Spinner, useConfirm, useToast } from '@orvya/ui';
import { UPLOAD_LIMITS } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { AttachmentList } from '@/components/AttachmentList';
import { canViewDocument, viewApiFile } from '@/components/document-viewer';
import { OrvyaDocumentPicker, type OrvyaDocumentRef } from '@/components/OrvyaDocumentPicker';
import { LinkedDocumentList } from './ActivityDocuments';
import type { ActivityAttachment, ActivityDetail } from './api';
import { tabAction, tabStack } from './tabStyles';

/**
 * Anexos da atividade (aba do modal de visualização e formulário): a lista baixa ou exclui cada arquivo e o envio
 * fica no botão de texto "Adicionar anexo", acima da lista, à esquerda, com ou sem anexos (desde 29/11/2026, sem
 * a caixa de arrastar e sem texto de vazio).
 */
export function ActivityAttachments({
  activityId,
  attachments,
  documents = [],
  canEdit,
  onUpdated,
  disabled = false,
  onPendingChange,
}: {
  activityId: string;
  attachments: ActivityAttachment[];
  /** Documentos do Orvya anexados sem novo envio (17/12/2026); entram e saem na hora, como os arquivos. */
  documents?: OrvyaDocumentRef[];
  canEdit: boolean;
  onUpdated: () => void;
  disabled?: boolean;
  onPendingChange?: (pending: boolean) => void;
}) {
  const busy = useRef(false);
  const toast = useToast();
  const queryClient = useQueryClient();
  const finish = () => {
    busy.current = false;
    onPendingChange?.(false);
  };
  const upload = useMutation({
    mutationFn: (form: FormData) =>
      api.upload<ActivityAttachment[]>(`/activities/${activityId}/attachments`, form),
    onMutate: (form) =>
      toast.loading(form.getAll('files').length > 1 ? 'Enviando arquivos…' : 'Enviando arquivo…'),
    onSuccess: (files, _v, id) => {
      queryClient.setQueryData<ActivityDetail>(['activity', activityId], (current) =>
        current ? { ...current, attachments: files } : current,
      );
      onUpdated();
      toast.success('Arquivo(s) anexado(s).', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
    onSettled: finish,
  });
  const confirm = useConfirm();
  const setDocuments = (docs: OrvyaDocumentRef[]) =>
    queryClient.setQueryData<ActivityDetail>(['activity', activityId], (current) =>
      current ? { ...current, documents: docs } : current,
    );
  const [picking, setPicking] = useState(false);
  const link = useMutation({
    mutationFn: (docs: OrvyaDocumentRef[]) =>
      api.post<OrvyaDocumentRef[]>(`/activities/${activityId}/documents`, { documentIds: docs.map((d) => d.id) }),
    onMutate: (docs) => toast.loading(docs.length > 1 ? 'Anexando documentos…' : 'Anexando documento…'),
    onSuccess: (docs, picked, id) => {
      setDocuments(docs);
      onUpdated();
      toast.success(picked.length > 1 ? 'Documentos anexados.' : 'Documento anexado.', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
    onSettled: finish,
  });
  const unlink = useMutation({
    mutationFn: (doc: OrvyaDocumentRef) => api.del<OrvyaDocumentRef[]>(`/activities/${activityId}/documents/${doc.id}`),
    onMutate: () => toast.loading('Removendo documento…'),
    onSuccess: (docs, _v, id) => {
      setDocuments(docs);
      onUpdated();
      toast.success('Documento removido da atividade.', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
    onSettled: finish,
  });
  const pickDocuments = (docs: OrvyaDocumentRef[]) => {
    const fresh = docs.filter((d) => !documents.some((x) => x.id === d.id));
    if (!fresh.length || disabled || busy.current) return;
    busy.current = true;
    onPendingChange?.(true);
    link.mutate(fresh);
  };
  const askUnlink = async (doc: OrvyaDocumentRef) => {
    if (disabled || busy.current) return;
    if (
      !(await confirm({
        title: 'Remover documento?',
        message: `"${doc.description}" sai desta atividade e continua em Documentos.`,
        confirmLabel: 'Remover',
      }))
    )
      return;
    if (disabled || busy.current) return;
    busy.current = true;
    onPendingChange?.(true);
    unlink.mutate(doc);
  };
  const remove = useMutation({
    mutationFn: (file: ActivityAttachment) =>
      api.del<ActivityAttachment[]>(`/activities/${activityId}/attachments/${file.id}`),
    onMutate: () => toast.loading('Excluindo anexo…'),
    onSuccess: (files, _v, id) => {
      queryClient.setQueryData<ActivityDetail>(['activity', activityId], (current) =>
        current ? { ...current, attachments: files } : current,
      );
      onUpdated();
      toast.success('Anexo excluído.', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
    onSettled: finish,
  });
  const download = (file: ActivityAttachment) =>
    toast
      .promise(api.download(`/activities/${activityId}/attachments/${file.id}`, undefined, file.fileName), {
        loading: 'Baixando arquivo…',
        success: 'Arquivo baixado.',
      })
      .catch(() => undefined);
  const askRemove = async (file: ActivityAttachment) => {
    if (disabled || busy.current) return;
    if (
      !(await confirm({
        title: 'Excluir anexo?',
        message: `O arquivo "${file.fileName}" será excluído da atividade.`,
        confirmLabel: 'Excluir mesmo assim',
        danger: true,
      }))
    )
      return;
    if (disabled || busy.current) return;
    busy.current = true;
    onPendingChange?.(true);
    remove.mutate(file);
  };
  const choose = (files: File[]) => {
    if (!files.length || disabled || busy.current) return;
    const form = new FormData();
    files.forEach((file) => form.append('files', file));
    busy.current = true;
    onPendingChange?.(true);
    upload.mutate(form);
  };
  const linking = link.isPending || unlink.isPending;
  const locked = disabled || remove.isPending || linking;
  // A escolha de arquivos é o `FileDrop` em texto (o mesmo das demais telas): mesmos limites (quantidade, tamanho de cada
  // arquivo e do envio), as mesmas mensagens de recusa e o soltar arquivos sobre o texto.
  const addButton =
    canEdit &&
    (upload.isPending ? (
      <Spinner label="Enviando anexos" />
    ) : (
      // Só texto, no azul primário, sem fundo: o hover escurece o texto (desde 29/11/2026).
      <FileDrop
        variant="link"
        files={[]}
        hideList
        onChange={choose}
        {...UPLOAD_LIMITS}
        buttonLabel="Adicionar anexo"
        disabled={locked}
        className={tabAction}
      />
    ));
  return (
    <section aria-label="Anexos da atividade" className={tabStack}>
      {/* "Adicionar anexo" fica entre as abas e a lista, à esquerda, em 14 px (desde 29/11/2026); ao lado, a escolha
          entre os documentos do Orvya (17/12/2026). */}
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {addButton}
          <Button
            variant="link"
            className={tabAction}
            disabled={locked || upload.isPending}
            onClick={() => setPicking(true)}
          >
            Escolher dos documentos do Orvya
          </Button>
        </div>
      ) : null}
      {/* Sem seleção em lote nos documentos da atividade (desde 29/11/2026): cada arquivo é baixado ou excluído na linha. */}
      <AttachmentList
        plain
        files={attachments.map((file) => ({ ...file, name: file.fileName }))}
        disabled={disabled || upload.isPending || remove.isPending || linking}
        onDownload={(file) => void download(file)}
        onOpen={(file) =>
          canViewDocument(file.fileName)
            ? viewApiFile(`/activities/${activityId}/attachments/${file.id}`, {
                name: file.fileName,
                // Word (.docx): botão Editar no visualizador, para quem pode alterar a atividade (desde 17/12/2026).
                edit:
                  canEdit && /\.docx$/i.test(file.fileName)
                    ? { type: 'activityAttachment', id: activityId, attachmentId: file.id }
                    : undefined,
                onSaved: onUpdated,
              })
            : void download(file)
        }
        onRemove={canEdit ? (file) => void askRemove(file) : undefined}
      />
      <LinkedDocumentList
        documents={documents}
        disabled={disabled || upload.isPending || remove.isPending || linking}
        onRemove={canEdit ? (doc) => void askUnlink(doc) : undefined}
      />
      {canEdit && (
        <OrvyaDocumentPicker
          open={picking}
          onClose={() => setPicking(false)}
          excludeIds={documents.map((d) => d.id)}
          onPick={pickDocuments}
        />
      )}
    </section>
  );
}
