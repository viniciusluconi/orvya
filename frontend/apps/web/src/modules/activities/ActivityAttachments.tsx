import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { EmptyState, FileDrop, Spinner, useConfirm, useToast } from '@orvya/ui';
import { UPLOAD_LIMITS } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { AttachmentList } from '@/components/AttachmentList';
import type { ActivityAttachment, ActivityDetail } from './api';

/** Aba Documentos do modal de visualização: a lista (acima) baixa ou exclui cada arquivo; arrastar ou escolher no computador envia na hora. */
export function ActivityAttachments({ activityId, attachments, canEdit, onUpdated, tabAction = false, disabled = false, onPendingChange }: {
  activityId: string;
  attachments: ActivityAttachment[];
  canEdit: boolean;
  onUpdated: () => void;
  tabAction?: boolean;
  disabled?: boolean;
  onPendingChange?: (pending: boolean) => void;
}) {
  const busy = useRef(false);
  const toast = useToast();
  const queryClient = useQueryClient();
  const finish = () => { busy.current = false; onPendingChange?.(false); };
  const upload = useMutation({
    mutationFn: (form: FormData) => api.upload<ActivityAttachment[]>(`/activities/${activityId}/attachments`, form),
    onMutate: (form) => toast.loading(form.getAll('files').length > 1 ? 'Enviando arquivos…' : 'Enviando arquivo…'),
    onSuccess: (files, _v, id) => {
      queryClient.setQueryData<ActivityDetail>(['activity', activityId], (current) => current ? { ...current, attachments: files } : current);
      onUpdated();
      toast.success('Arquivo(s) anexado(s).', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
    onSettled: finish,
  });
  const confirm = useConfirm();
  const remove = useMutation({
    mutationFn: (file: ActivityAttachment) => api.del<ActivityAttachment[]>(`/activities/${activityId}/attachments/${file.id}`),
    onMutate: () => toast.loading('Excluindo documento…'),
    onSuccess: (files, _v, id) => {
      queryClient.setQueryData<ActivityDetail>(['activity', activityId], (current) => current ? { ...current, attachments: files } : current);
      onUpdated();
      toast.success('Documento excluído.', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
    onSettled: finish,
  });
  const download = (file: ActivityAttachment) =>
    toast.promise(api.download(`/activities/${activityId}/attachments/${file.id}`, undefined, file.fileName), { loading: 'Baixando arquivo…', success: 'Arquivo baixado.' }).catch(() => undefined);
  const askRemove = async (file: ActivityAttachment) => {
    if (disabled || busy.current) return;
    if (!await confirm({ title: 'Excluir documento?', message: `O arquivo "${file.fileName}" será excluído da atividade.`, confirmLabel: 'Excluir mesmo assim', danger: true })) return;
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
  const locked = disabled || remove.isPending;
  const picker = canEdit && (upload.isPending ? <Spinner label="Enviando documentos" /> : (
    <div inert={locked} className={locked ? 'opacity-60' : undefined}>
      <FileDrop files={[]} onChange={choose} {...UPLOAD_LIMITS} variant={tabAction ? 'link' : 'default'}
        buttonLabel={tabAction ? 'Adicionar documento' : undefined} label="Arraste os documentos aqui ou clique para escolher no computador" />
    </div>
  ));
  return (
    <section aria-label="Documentos da atividade" className="flex min-w-0 flex-col gap-3">
      {!attachments.length && (tabAction || !canEdit) && <EmptyState compact illustration="attach" title="Nenhum documento anexado"
        description={tabAction && canEdit ? 'Escolha os arquivos no computador ou arraste-os para o botão.' : undefined} action={tabAction && picker} />}
      {tabAction && attachments.length > 0 && picker && <div className="flex justify-end">{picker}</div>}
      <AttachmentList selectionScope={activityId}
        onBulkComplete={() => { void queryClient.invalidateQueries({ queryKey: ['activity', activityId] }); onUpdated(); }}
        bulkActions={[
          { label: 'Baixar anexos', run: file => api.download(`/activities/${activityId}/attachments/${file.id}`, undefined, file.fileName) },
          ...(canEdit ? [{ label: 'Excluir anexos', danger: true, run: (file: ActivityAttachment) => api.del(`/activities/${activityId}/attachments/${file.id}`) }] : []),
        ]}
        files={attachments.map((file) => ({ ...file, name: file.fileName }))} disabled={disabled || upload.isPending || remove.isPending}
        onDownload={(file) => void download(file)} onRemove={canEdit ? (file) => void askRemove(file) : undefined} />
      {!tabAction && picker}
    </section>
  );
}
