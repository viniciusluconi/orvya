import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDrop, Spinner, useConfirm, useToast } from '@orvya/ui';
import { UPLOAD_LIMITS } from '@orvya/shared';
import { AttachmentList } from '@/components/AttachmentList';
import { canViewDocument, viewApiFile } from '@/components/document-viewer';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage, fileErrorMessage } from '@/lib/api';
import { plural } from '@/lib/format';
import type { Entry } from './api';

type Attachment = NonNullable<Entry['attachments']>[number];

export function EntryAttachments({
  entryId,
  disabled = false,
  canEdit = true,
  onPendingChange,
}: {
  entryId: string;
  disabled?: boolean;
  canEdit?: boolean;
  onPendingChange?: (pending: boolean) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const busy = useRef(false);
  const key = ['financial', 'entry', entryId];
  const entry = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<Entry>(`/financial/entries/${entryId}`, undefined, { signal }),
  });
  const finish = () => {
    busy.current = false;
    onPendingChange?.(false);
  };
  const update = (value: Entry) => {
    qc.setQueryData(key, value);
    void qc.invalidateQueries({ queryKey: ['financial'] });
  };
  // Uma exclusão por vez: o servidor recusa a que chega com a lista de anexos já mudada pela anterior.
  const removeSelected = (file: Attachment) => {
    busy.current = true;
    onPendingChange?.(true);
    return api.del(`/financial/entries/${entryId}/attachments/${file.id}`);
  };
  const upload = useMutation({
    mutationFn: (form: FormData) => api.upload<Entry>(`/financial/entries/${entryId}/attachments`, form),
    onMutate: () => toast.loading('Enviando documentos…'),
    onSuccess: (value, form, id) => {
      update(value);
      toast.success(`${plural(form.getAll('files').length, 'arquivo anexado', 'arquivos anexados')}.`, {
        id,
      });
    },
    onError: (error, _form, id) => toast.error(fileErrorMessage(error), { id }),
    onSettled: finish,
  });
  const remove = useMutation({
    mutationFn: (file: Attachment) => api.del<Entry>(`/financial/entries/${entryId}/attachments/${file.id}`),
    onMutate: () => toast.loading('Excluindo documento…'),
    onSuccess: (value, _file, id) => {
      update(value);
      toast.success('Documento excluído.', { id });
    },
    onError: (error, _file, id) => {
      toast.error(errorMessage(error), { id });
      void qc.invalidateQueries({ queryKey: key });
    },
    onSettled: finish,
  });
  const pending = upload.isPending || remove.isPending;
  const choose = (files: File[]) => {
    if (!files.length || !canEdit || disabled || busy.current) return;
    const form = new FormData();
    files.forEach((file) => form.append('files', file));
    busy.current = true;
    onPendingChange?.(true);
    upload.mutate(form);
  };
  const askRemove = async (file: Attachment) => {
    if (!canEdit || disabled || busy.current) return;
    if (
      !(await confirm({
        title: 'Excluir documento?',
        message: `O arquivo "${file.name}" será excluído do lançamento.`,
        confirmLabel: 'Excluir mesmo assim',
        danger: true,
      }))
    )
      return;
    if (busy.current || disabled) return;
    busy.current = true;
    onPendingChange?.(true);
    remove.mutate(file);
  };
  if (entry.isPending) return <Spinner />;
  if (entry.isError && !entry.data) return <ErrorCard error={entry.error} onRetry={() => entry.refetch()} />;
  return (
    <section aria-label="Documentos do lançamento" className="flex min-w-0 flex-col gap-3">
      <AttachmentList
        selectionScope={entryId}
        onBulkComplete={() => {
          if (!pending) finish();
          return qc.invalidateQueries({ queryKey: key });
        }}
        bulkActions={[
          {
            label: 'Baixar anexos',
            one: 'Baixar anexo',
            run: (file) =>
              api.download(`/financial/entries/${entryId}/attachments/${file.id}`, undefined, file.name),
          },
          ...(canEdit
            ? [
                {
                  label: 'Excluir anexos',
                  one: 'Excluir anexo',
                  danger: true,
                  concurrency: 1,
                  run: removeSelected,
                },
              ]
            : []),
        ]}
        files={entry.data?.attachments ?? []}
        disabled={disabled || pending}
        onRemove={canEdit ? (file) => void askRemove(file) : undefined}
        onOpen={(file) =>
          canViewDocument(file.name)
            ? viewApiFile(`/financial/entries/${entryId}/attachments/${file.id}`, {
                name: file.name,
                // Word (.docx): botão Editar no visualizador (desde 17/12/2026).
                edit:
                  canEdit && /\.docx$/i.test(file.name)
                    ? { type: 'entryAttachment', id: entryId, index: file.index, attachmentId: file.id }
                    : undefined,
                onSaved: () => void qc.invalidateQueries({ queryKey: key }),
              })
            : void toast
                .promise(
                  api.download(`/financial/entries/${entryId}/attachments/${file.id}`, undefined, file.name),
                  { loading: 'Baixando arquivo…', success: 'Arquivo baixado.' },
                )
                .catch(() => undefined)
        }
        onDownload={(file) => {
          void toast
            .promise(
              api.download(`/financial/entries/${entryId}/attachments/${file.id}`, undefined, file.name),
              { loading: 'Baixando arquivo…', success: 'Arquivo baixado.' },
            )
            .catch(() => undefined);
        }}
      />
      {canEdit &&
        (upload.isPending ? (
          <Spinner label="Enviando documentos" />
        ) : (
          <div
            className={disabled || pending ? 'pointer-events-none opacity-60' : undefined}
            aria-disabled={disabled || pending}
          >
            <FileDrop
              files={[]}
              onChange={choose}
              {...UPLOAD_LIMITS}
              label="Arraste os documentos aqui ou clique para escolher no computador"
            />
          </div>
        ))}
      {/* Os limites de quantidade e tamanho são conferidos e explicados pela própria área de envio. */}
      {canEdit && <p className="m-0 text-xs text-muted-foreground">Os anexos são salvos na hora.</p>}
    </section>
  );
}
