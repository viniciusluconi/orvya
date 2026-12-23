import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  DateInput,
  Field,
  FormRow,
  FormStack,
  Modal,
  RichTextEditor,
  Select,
  Spinner,
  useToast,
  type AcOption,
  ModalActions,
} from '@orvya/ui';
import type { QuickAddProps } from '@/app/quickAdd';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import {
  PendingAttachmentsField,
  linkPendingDocuments,
  uploadPendingAttachments,
} from './PendingAttachments';
import type { OrvyaDocumentRef } from '@/components/OrvyaDocumentPicker';
import { useMe } from '@/lib/auth';
import { brasiliaDateTime, toBrasilia } from '@/lib/brasilia';
import { applyApiErrors } from '@/lib/forms';
import { isCivilDate, splitDateTime, todayIso } from '@/lib/format';
import { suggest, useMembers } from '@/lib/lookups';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { invalidateActivities, type ActivityDetail } from './api';
import { useEditedActivity } from './useEditedActivity';

const VALIDATION = 'Revise os campos indicados';

/** Modal "Registro": mesmo formulário do andamento manual (texto, responsável, data e hora). */
export default function ActivityRecordModal({ context, onClose }: QuickAddProps) {
  const detail = useEditedActivity(context.editId);
  if (detail.error)
    return (
      <Modal open onClose={onClose} title="Editar registro">
        <ErrorCard error={detail.error} onRetry={detail.retry} />
      </Modal>
    );
  if (detail.waiting)
    return (
      <Modal open onClose={onClose} title="Editar registro">
        <Spinner />
      </Modal>
    );
  return <RecordForm context={context} existing={detail.existing} onClose={onClose} />;
}

function RecordForm({
  context,
  existing,
  onClose,
}: {
  context: QuickAddProps['context'];
  existing: ActivityDetail | null;
  onClose: () => void;
}) {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const { members } = useMembers();
  // Só com a data, vale o dia gravado; com hora, a do fuso da pessoa.
  const initial = existing?.startAt
    ? existing.allDay
      ? brasiliaDateTime(existing.startAt)
      : splitDateTime(existing.startAt)
    : { date: context.date ?? todayIso(), time: context.time ?? '' };
  const matterId = existing?.matterId ?? context.matterId;
  const [matter, setMatter] = useState<AcOption | null>(
    matterId ? { id: matterId, label: existing?.matter?.title ?? context.matterLabel ?? 'Processo' } : null,
  );
  const [html, setHtml] = useState(existing?.description ?? '');
  const [responsibleId, setResponsibleId] = useState(existing?.responsibleId ?? me.user.id);
  const [day, setDay] = useState<string | null>(initial.date);
  const [time, setTime] = useState(existing?.allDay ? '' : initial.time);
  // A versão que preencheu os campos: se outra pessoa salvar no meio, o servidor avisa em vez de sobrescrever.
  const [version] = useState(existing?.version);

  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [pendingDocs, setPendingDocs] = useState<OrvyaDocumentRef[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const editor = useEditorGuard(
    { matter, html, responsibleId, day, time, files: pendingFiles.length, docs: pendingDocs.length },
    busy,
  );
  const requestClose = () => editor.close(onClose);
  const flight = useSingleFlight();
  const save = () =>
    flight(async () => {
      const errs: Record<string, string> = {};
      if (!matter) errs.matterId = 'Obrigatório';
      if (!html.replace(/<[^>]+>/g, '').trim()) errs.contentHtml = 'Obrigatório';
      if (!day || !isCivilDate(day)) errs.date = 'Informe uma data válida';
      if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) errs.time = 'Hora inválida';
      setErrors(errs);
      if (Object.keys(errs).length) return toast.error(VALIDATION);
      setBusy(true);
      const toastId = toast.loading(existing ? 'Salvando registro…' : 'Adicionando registro…');
      try {
        const body = {
          contentHtml: html,
          matterId: matter!.id,
          responsibleId,
          ...toBrasilia(day!, time),
        };
        const saved = existing
          ? await api.put<ActivityDetail>(`/activities/records/${existing.id}`, body, {
              'If-Match': String(version),
            })
          : await api.post<ActivityDetail>('/activities/records', body);
        toast.success(existing ? 'O registro foi atualizado.' : 'O registro foi adicionado.', {
          id: toastId,
        });
        if (!existing && pendingFiles.length) {
          const filesToastId = toast.loading(
            pendingFiles.length > 1 ? 'Enviando anexos…' : 'Enviando anexo…',
          );
          try {
            saved.attachments = await uploadPendingAttachments(saved.id, pendingFiles);
            toast.success(pendingFiles.length > 1 ? 'Anexos enviados.' : 'Anexo enviado.', {
              id: filesToastId,
            });
          } catch (error) {
            toast.error(
              `O registro foi adicionado, mas os anexos não foram enviados: ${errorMessage(error)}`,
              { id: filesToastId },
            );
          }
        }
        if (!existing && pendingDocs.length) {
          try {
            await linkPendingDocuments(saved.id, pendingDocs);
          } catch (error) {
            // O registro já existe: avisa e segue; os documentos podem ser escolhidos de novo ao editar.
            toast.error(
              `O registro foi adicionado, mas os documentos do Orvya não foram anexados: ${errorMessage(error)}`,
            );
          }
        }
        qc.setQueryData(['activity', saved.id], saved);
        invalidateActivities(qc);
        context.onSaved?.(saved);
        editor.commit();
        onClose();
      } catch (e) {
        if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
        applyApiErrors(e, null, toast, toastId);
      } finally {
        setBusy(false);
      }
    });

  return (
    <Modal
      open
      onClose={requestClose}
      title={existing ? 'Editar registro' : 'Adicionar registro'}
      footer={<ModalActions onCancel={requestClose} confirmLabel="Salvar" onConfirm={save} loading={busy} />}
    >
      <FormStack>
        {!matterId && (
          <Field label="Processo" required error={errors.matterId}>
            <Autocomplete
              aria-label="Processo"
              placeholder="Digite o título ou número do processo"
              value={matter}
              onChange={setMatter}
              load={suggest('matter')}
              invalid={!!errors.matterId}
            />
          </Field>
        )}
        <Field label="Registro" required error={errors.contentHtml}>
          <RichTextEditor
            value={html}
            onChange={setHtml}
            invalid={!!errors.contentHtml}
            ariaLabel="Texto do registro"
          />
        </Field>
        <FormRow>
          <Field label="Responsável" htmlFor="rec-resp" error={errors.responsibleId}>
            <Select
              id="rec-resp"
              value={responsibleId}
              onChange={(e) => setResponsibleId(e.target.value)}
              options={members
                .filter((m) => m.status === 'ACTIVE' || m.userId === responsibleId)
                .map((m) => ({ value: m.userId, label: m.name }))}
            />
          </Field>
          <Field label="Data e hora" required error={errors.date || errors.time}>
            <DateInput
              aria-label="Data e hora"
              value={day}
              onChange={setDay}
              invalid={!!errors.date || !!errors.time}
              timeFields={[{ label: 'Hora', value: time, onChange: setTime }]}
            />
          </Field>
        </FormRow>
        {!existing && (
          <PendingAttachmentsField
            files={pendingFiles}
            onChange={setPendingFiles}
            documents={pendingDocs}
            onDocumentsChange={setPendingDocs}
            disabled={busy}
          />
        )}
      </FormStack>
    </Modal>
  );
}
