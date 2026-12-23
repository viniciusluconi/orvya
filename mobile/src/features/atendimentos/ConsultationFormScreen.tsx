import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { TextField } from '@/components/Field';
import { FormScreen, FormSection, useForm } from '@/components/FormScreen';
import { RichTextField } from '@/components/RichTextField';
import type { LookupItem } from '@/components/Select';
import { useToast } from '@/components/Toast';
import { useRecordContext } from '@/features/comum/context';
import { RecordField, RecordsField } from '@/features/comum/fields';
import { PendingForm } from '@/features/comum/PendingForm';
import { useFormBase } from '@/features/comum/useFormBase';
import { ReadOnlyForm } from '@/features/contatos/ReadOnlyForm';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { unconfirmed } from '@/lib/errors';
import { useRefreshAreas } from '@/lib/refresh';
import type { ConsultationDetail } from './types';
import { consultationKey } from './useConsultationCommands';

/** Com os nomes dos campos do servidor: a recusa de um deles aparece no lugar certo. */
interface Values {
  clientIds: LookupItem[];
  subject: string;
  matterId: LookupItem | null;
  noteHtml: string;
}

const LABELS: Record<string, string> = {
  clientIds: 'Clientes',
  subject: 'Assunto',
  matterId: 'Processo',
  noteHtml: 'Primeiro registro',
};

/** Atendimento novo, em branco ou ligado ao contato ou ao processo de onde a pessoa veio. */
export function NewConsultationScreen() {
  const { contact, matter } = useRecordContext();
  const perms = usePerms();
  const refresh = useRefreshAreas();
  const toast = useToast();
  const title = 'Adicionar atendimento';
  if (perms.readOnly) return <ReadOnlyForm title={title} />;
  return (
    <ConsultationForm
      title={title}
      isNew
      initial={{
        // Um atalho pode chegar sem o nome do registro.
        clientIds: contact ? [{ id: contact.id, label: contact.label || 'Cliente' }] : [],
        subject: '',
        matterId: matter ? { id: matter.id, label: matter.label || 'Processo' } : null,
        noteHtml: '',
      }}
      onSave={async ({ noteHtml, ...body }) => {
        const saved = await api
          .post<ConsultationDetail>('/consultations', { ...body, noteHtml })
          .catch((error) => {
            throw unconfirmed(error);
          });
        void refresh('consultations');
        toast.success('O atendimento foi adicionado.');
        // De um contato ou processo, a pessoa volta para ele, onde o atendimento já aparece.
        if (!contact && !matter) return () => router.replace(`/atendimentos/${saved.id}` as Href);
      }}
    />
  );
}

export function EditConsultationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const perms = usePerms();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const toast = useToast();
  const query = useFormBase<ConsultationDetail>(`/consultations/${id}`);
  const title = 'Editar atendimento';
  const consultation = query.data;
  if (!consultation) return <PendingForm title={title} query={query} />;
  if (perms.readOnly || !consultation.permissions.canEdit)
    return (
      <PendingForm
        title={title}
        query={query}
        denied="Você não tem permissão para editar este atendimento."
      />
    );
  const { matter } = consultation;
  return (
    <ConsultationForm
      title={title}
      initial={{
        clientIds: consultation.clients.map(({ id: contactId, name }) => ({ id: contactId, label: name })),
        subject: consultation.subject,
        matterId: matter && { id: matter.id, label: matter.title },
        noteHtml: '',
      }}
      onSave={async ({ clientIds, subject, matterId }) => {
        const saved = await api.put<ConsultationDetail>(`/consultations/${id}`, {
          clientIds,
          subject,
          matterId,
        });
        client.setQueryData(consultationKey(id), saved);
        void refresh('consultations');
        toast.success('O atendimento foi atualizado.');
      }}
    />
  );
}

function ConsultationForm({
  title,
  isNew = false,
  initial,
  onSave,
}: {
  title: string;
  isNew?: boolean;
  initial: Values;
  onSave: (body: {
    clientIds: string[];
    subject: string;
    matterId: string | null;
    noteHtml: string;
  }) => Promise<void | (() => void)>;
}) {
  const form = useForm(initial);
  const { values, errors, set } = form;
  const validate = () => {
    const found: Record<string, string> = {};
    if (!values.clientIds.length) found.clientIds = 'Informe ao menos um cliente';
    if (!values.subject.trim()) found.subject = 'Obrigatório';
    if (isNew && !values.noteHtml) found.noteHtml = 'Obrigatório';
    return found;
  };
  return (
    <FormScreen
      title={title}
      dirty={form.dirty}
      submitting={form.submitting}
      invalid={Object.keys(errors).map((field) => LABELS[field] ?? errors[field])}
      onSubmit={() =>
        form.submit(validate, () =>
          onSave({
            clientIds: values.clientIds.map((item) => item.id),
            subject: values.subject,
            matterId: values.matterId?.id ?? null,
            noteHtml: values.noteHtml,
          }),
        )
      }
    >
      <FormSection>
        <RecordsField
          type="contact"
          label="Clientes"
          required
          placeholder="Digite o nome do cliente"
          value={values.clientIds}
          onChange={(clientIds) => set({ clientIds })}
          error={errors.clientIds}
        />
        <TextField
          label="Assunto"
          required
          placeholder="Digite o assunto do atendimento"
          maxLength={300}
          value={values.subject}
          onChangeText={(subject) => set({ subject })}
          error={errors.subject}
        />
        <RecordField
          type="matter"
          label="Processo"
          placeholder="Digite o título ou número do processo"
          value={values.matterId}
          onChange={(matterId) => set({ matterId })}
          error={errors.matterId}
        />
        {isNew && (
          <RichTextField
            label="Primeiro registro"
            required
            placeholder="Registre a conversa ou reunião com o cliente"
            value={values.noteHtml}
            onChange={(noteHtml) => set({ noteHtml })}
            error={errors.noteHtml}
          />
        )}
      </FormSection>
    </FormScreen>
  );
}
