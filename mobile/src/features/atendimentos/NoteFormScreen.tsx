import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useToday } from '@/components/Calendar';
import { DateField, TimeField } from '@/components/DateFields';
import { FormScreen, FormSection, useForm } from '@/components/FormScreen';
import { RichTextField } from '@/components/RichTextField';
import { useToast } from '@/components/Toast';
import { FieldPair } from '@/components/FieldPair';
import { PendingForm } from '@/features/comum/PendingForm';
import { useFormBase } from '@/features/comum/useFormBase';
import { ReadOnlyForm } from '@/features/contatos/ReadOnlyForm';
import { api, ApiError } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { unconfirmed } from '@/lib/errors';
import { combineDateTime, splitDateTime } from '@/lib/format';
import { useRefreshAreas } from '@/lib/refresh';
import type { ConsultationDetail, ConsultationNote } from './types';
import { consultationKey } from './useConsultationCommands';

const LABELS: Record<string, string> = { contentHtml: 'Registro', occurredAt: 'Data e hora' };

/** Registro novo no atendimento. */
export function NewNoteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const perms = usePerms();
  const title = 'Adicionar registro';
  return perms.readOnly ? <ReadOnlyForm title={title} /> : <NoteForm title={title} consultationId={id} />;
}

export function EditNoteScreen() {
  const { id, registro } = useLocalSearchParams<{ id: string; registro: string }>();
  const perms = usePerms();
  const query = useFormBase<ConsultationDetail>(`/consultations/${id}`);
  const title = 'Editar registro';
  if (!query.data) return <PendingForm title={title} query={query} />;
  const note = query.data.notes.find((item) => item.id === registro);
  if (!note)
    return (
      <PendingForm
        title={title}
        query={{ ...query, error: new ApiError(404, 'NOT_FOUND', 'Registro não encontrado.') }}
      />
    );
  if (perms.readOnly || !note.permissions.canEdit)
    return (
      <PendingForm title={title} query={query} denied="Você não tem permissão para editar este registro." />
    );
  return <NoteForm title={title} consultationId={id} note={note} />;
}

function NoteForm({
  title,
  consultationId,
  note,
}: {
  title: string;
  consultationId: string;
  note?: ConsultationNote;
}) {
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const toast = useToast();
  const today = useToday();
  const [openedAt] = useState(() => note?.occurredAt ?? new Date().toISOString());
  const opened = splitDateTime(openedAt);
  const form = useForm({ contentHtml: note?.contentHtml ?? '', ...opened });
  const { values, errors, set } = form;

  const validate = (): Record<string, string> => (values.contentHtml ? {} : { contentHtml: 'Obrigatório' });

  /** A tela ainda mostra a data e a hora deste instante? */
  const shows = (instant: string) => {
    const { date, time } = splitDateTime(instant);
    return values.date === date && values.time === time;
  };

  const save = async () => {
    // Fica gravado o que está na tela, também para quem demorou a escrever. A hora de agora, ou a que já estava gravada,
    // é com o servidor; a da abertura vai com os segundos, que mantêm a ordem entre registros do mesmo minuto.
    const unchanged = shows(note ? openedAt : new Date().toISOString());
    const body = {
      contentHtml: values.contentHtml,
      occurredAt: unchanged
        ? undefined
        : shows(openedAt)
          ? openedAt
          : combineDateTime(values.date, values.time),
    };
    const saved = note
      ? await api.put<ConsultationDetail>(`/consultations/${consultationId}/notes/${note.id}`, body)
      : await api.post<ConsultationDetail>(`/consultations/${consultationId}/notes`, body).catch((error) => {
          throw unconfirmed(error);
        });
    client.setQueryData(consultationKey(consultationId), saved);
    void refresh('consultations');
    toast.success(note ? 'Registro atualizado.' : 'Registro adicionado.');
  };

  return (
    <FormScreen
      title={title}
      dirty={form.dirty}
      submitting={form.submitting}
      invalid={Object.keys(errors).map((field) => LABELS[field] ?? errors[field])}
      onSubmit={() => form.submit(validate, save)}
    >
      <FormSection>
        <RichTextField
          label="Registro"
          required
          placeholder="Registre a conversa ou reunião com o cliente"
          value={values.contentHtml}
          onChange={(contentHtml) => set({ contentHtml })}
          error={errors.contentHtml}
          minHeight={220}
        />
        <FieldPair>
          <DateField
            label="Data"
            required
            max={today}
            value={values.date}
            onChange={(date) => date && set({ date })}
            error={errors.occurredAt}
          />
          <TimeField label="Hora" required value={values.time} onChange={(time) => time && set({ time })} />
        </FieldPair>
      </FormSection>
    </FormScreen>
  );
}
