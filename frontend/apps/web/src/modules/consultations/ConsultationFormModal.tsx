import { ErrorCard } from '@/components/ErrorCard';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Field,
  FormStack,
  Modal,
  MultiAutocomplete,
  RichTextEditor,
  Spinner,
  TextInput,
  useToast,
  type AcOption,
  ModalActions,
} from '@orvya/ui';
import type { QuickAddProps } from '@/app/quickAdd';
import { api, ApiError } from '@/lib/api';
import { applyApiErrors } from '@/lib/forms';
import { suggest } from '@/lib/lookups';
import type { ConsultationDetail } from './types';

/** Modal "Adicionar atendimento" (doc 01 §3.14): Clientes*, Assunto*, Processo, Primeiro registro* (rich text). Edição via `context.editId`. */
export default function ConsultationFormModal({ context, onClose }: QuickAddProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const editing = !!context.editId;
  const [loading, setLoading] = useState(editing);
  const [clients, setClients] = useState<AcOption[]>(
    context.contactId ? [{ id: context.contactId, label: context.contactLabel ?? 'Cliente' }] : [],
  );
  const [subject, setSubject] = useState('');

  const [matter, setMatter] = useState<AcOption | null>(
    context.matterId ? { id: context.matterId, label: context.matterLabel ?? 'Processo' } : null,
  );
  const [noteHtml, setNoteHtml] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const editor = useEditorGuard({ clients, subject, matter, noteHtml }, busy);
  const requestClose = () => editor.close(onClose);

  useEffect(() => {
    if (!editing || editor.dirty) return;
    let active = true;
    setLoading(true);
    setLoadError(null);
    api
      .get<ConsultationDetail>(`/consultations/${context.editId}`)
      .then((c) => {
        if (!active) return;
        editor.hydrate();
        setClients(c.clients.map((x) => ({ id: x.id, label: x.name })));
        setSubject(c.subject);

        setMatter(c.matter ? { id: c.matter.id, label: c.matter.title } : null);
      })
      .catch((e) => {
        if (active) setLoadError(e);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [editing, context.editId, attempt]);

  const save = async () => {
    const errs: Record<string, string> = {};
    if (!clients.length) errs.clientIds = 'Informe ao menos um cliente';
    if (!subject.trim()) errs.subject = 'Obrigatório';
    if (!editing && !noteHtml.replace(/<[^>]+>/g, '').trim()) errs.noteHtml = 'Obrigatório';
    setErrors(errs);
    if (Object.keys(errs).length) return toast.error('Revise os campos indicados');
    setBusy(true);
    const toastId = toast.loading(editing ? 'Salvando atendimento…' : 'Adicionando atendimento…');
    try {
      const body = { clientIds: clients.map((c) => c.id), subject, matterId: matter?.id ?? null };
      const saved = editing
        ? await api.put<ConsultationDetail>(`/consultations/${context.editId}`, body)
        : await api.post<ConsultationDetail>('/consultations', { ...body, noteHtml });
      qc.invalidateQueries({ queryKey: ['consultations'] });
      qc.invalidateQueries({ queryKey: ['matters'] });
      toast.success(editing ? 'O atendimento foi atualizado.' : 'O atendimento foi adicionado.', {
        id: toastId,
      });
      context.onSaved?.(saved);
      editor.commit();
      onClose();
      if (!editing && !context.onSaved) navigate(`/app/consultations/${saved.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
      applyApiErrors(e, null, toast, toastId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={requestClose}
      title={editing ? 'Editar atendimento' : 'Adicionar atendimento'}
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel="Salvar"
          onConfirm={save}
          loading={busy}
          disabled={loading || !!loadError}
        />
      }
    >
      {loadError ? (
        <ErrorCard error={loadError} onRetry={() => setAttempt((n) => n + 1)} />
      ) : loading ? (
        <Spinner />
      ) : (
        <FormStack>
          <Field label="Clientes" required error={errors.clientIds}>
            <MultiAutocomplete
              aria-label="Clientes"
              values={clients}
              onChange={setClients}
              load={suggest('contact')}
              placeholder="Digite o nome do cliente"
              invalid={!!errors.clientIds}
            />
          </Field>
          <Field label="Assunto" required error={errors.subject} htmlFor="c-subject">
            <TextInput
              id="c-subject"
              value={subject}
              invalid={!!errors.subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Digite o assunto do atendimento"
              maxLength={300}
            />
          </Field>

          <Field label="Processo" error={errors.matterId}>
            <Autocomplete
              aria-label="Processo"
              placeholder="Digite o título ou número do processo"
              value={matter}
              onChange={setMatter}
              load={suggest('matter')}
            />
          </Field>
          {!editing && (
            <Field label="Primeiro registro" required error={errors.noteHtml}>
              <RichTextEditor
                value={noteHtml}
                onChange={setNoteHtml}
                invalid={!!errors.noteHtml}
                ariaLabel="Primeiro registro"
              />
            </Field>
          )}
        </FormStack>
      )}
    </Modal>
  );
}
