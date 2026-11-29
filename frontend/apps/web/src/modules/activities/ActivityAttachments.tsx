import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Spinner, useConfirm, useToast } from '@orvya/ui';
import { UPLOAD_LIMITS } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { AttachmentList } from '@/components/AttachmentList';
import type { ActivityAttachment, ActivityDetail } from './api';
import { tabAction, tabStack } from './tabStyles';

/**
 * Anexos da atividade (aba do modal de visualização e formulário): a lista baixa ou exclui cada arquivo e o envio
 * fica no botão de texto "Adicionar anexo", acima da lista, à esquerda, com ou sem anexos (desde 29/11/2026, sem
 * a caixa de arrastar e sem texto de vazio).
 */
export function ActivityAttachments({ activityId, attachments, canEdit, onUpdated, disabled = false, onPendingChange }: {
  activityId: string;
  attachments: ActivityAttachment[];
  canEdit: boolean;
  onUpdated: () => void;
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
    onMutate: () => toast.loading('Excluindo anexo…'),
    onSuccess: (files, _v, id) => {
      queryClient.setQueryData<ActivityDetail>(['activity', activityId], (current) => current ? { ...current, attachments: files } : current);
      onUpdated();
      toast.success('Anexo excluído.', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
    onSettled: finish,
  });
  const download = (file: ActivityAttachment) =>
    toast.promise(api.download(`/activities/${activityId}/attachments/${file.id}`, undefined, file.fileName), { loading: 'Baixando arquivo…', success: 'Arquivo baixado.' }).catch(() => undefined);
  const askRemove = async (file: ActivityAttachment) => {
    if (disabled || busy.current) return;
    if (!await confirm({ title: 'Excluir anexo?', message: `O arquivo "${file.fileName}" será excluído da atividade.`, confirmLabel: 'Excluir mesmo assim', danger: true })) return;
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
  const fileInput = useRef<HTMLInputElement>(null);
  // O botão "+" aplica os mesmos limites da caixa de arrastar (quantidade, tamanho de cada arquivo e do envio).
  const pick = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (fileInput.current) fileInput.current.value = '';
    if (!files.length) return;
    const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;
    const tooBig = files.find((file) => file.size > UPLOAD_LIMITS.maxSize);
    if (files.length > UPLOAD_LIMITS.maxFiles) return void toast.error(`Envie no máximo ${UPLOAD_LIMITS.maxFiles} arquivos por vez.`);
    if (tooBig) return void toast.error(`${tooBig.name}: excede o limite de ${mb(UPLOAD_LIMITS.maxSize)}.`);
    if (files.reduce((sum, file) => sum + file.size, 0) > UPLOAD_LIMITS.maxTotalSize) return void toast.error(`Os arquivos ultrapassam o limite de ${mb(UPLOAD_LIMITS.maxTotalSize)} por envio.`);
    choose(files);
  };
  const addButton = canEdit && (upload.isPending ? <Spinner label="Enviando anexos" /> : <>
    {/* Só texto, no azul primário, sem fundo: o hover escurece o texto (desde 29/11/2026). */}
    <Button variant="ghost" size="sm" className={tabAction} disabled={locked} onClick={() => fileInput.current?.click()}>Adicionar anexo</Button>
    <input ref={fileInput} type="file" multiple hidden onChange={(event) => pick(event.target.files)} />
  </>);
  return (
    <section aria-label="Anexos da atividade" className={tabStack}>
      {/* "Adicionar anexo" fica entre as abas e a lista, à esquerda, em 14 px (desde 29/11/2026). */}
      {addButton}
      {/* Sem seleção em lote nos documentos da atividade (desde 29/11/2026): cada arquivo é baixado ou excluído na linha. */}
      <AttachmentList plain
        files={attachments.map((file) => ({ ...file, name: file.fileName }))} disabled={disabled || upload.isPending || remove.isPending}
        onDownload={(file) => void download(file)} onRemove={canEdit ? (file) => void askRemove(file) : undefined} />
    </section>
  );
}
