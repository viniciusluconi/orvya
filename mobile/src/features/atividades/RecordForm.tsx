import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { DateField, TimeField } from '@/components/DateFields';
import { Field } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { RichTextField } from '@/components/RichTextField';
import type { LookupItem } from '@/components/Select';
import { useToast } from '@/components/Toast';
import { useRecordContext } from '@/features/comum/context';
import { MemberField, RecordField } from '@/features/comum/fields';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { todayIso } from '@/lib/format';
import { htmlToText, isEmptyHtml } from '@/lib/html';
import { useRefreshAreas } from '@/lib/refresh';
import { space } from '@/theme';
import { ActivityAttachments } from './ActivityAttachments';
import { confirmConflict } from './ActivityNotes';
import { PendingAttachments } from './FormFields';
import { useActivityDraft } from './openActivityForm';
import { activityKey } from './queries';
import { brasiliaParts } from './rules';
import type { ActivityDetail } from './types';
import { useNewActivity } from './useNewActivity';

const LABEL: Record<string, string> = {
  matterId: 'Processo',
  contentHtml: 'Registro',
  responsibleId: 'Responsável',
  date: 'Data',
  time: 'Hora',
};

interface RecordValues {
  matter: LookupItem | null;
  contentHtml: string;
  responsibleId: string | null;
  date: string | null;
  time: string | null;
}

/** Valores de um registro que já existe, com a data e a hora de Brasília, como o servidor guarda. */
function storedValues(existing: ActivityDetail, me: string): RecordValues {
  const start = existing.startAt ? brasiliaParts(existing.startAt) : null;
  return {
    matter: existing.matter && { id: existing.matter.id, label: existing.matter.title },
    contentHtml: existing.description ?? '',
    // Sem responsável, o servidor põe quem salva.
    responsibleId: existing.responsibleId ?? me,
    date: start?.date ?? todayIso(),
    time: start && !existing.allDay ? start.time : null,
  };
}

/** "Registro": anotação livre num processo, com a data e a hora do que aconteceu. */
export function RecordForm({ existing }: { existing: ActivityDetail | null }) {
  const me = useMe();
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const draft = useActivityDraft();
  const { matter: origin } = useRecordContext();
  const added = useNewActivity('RECORD');
  const [attaching, setAttaching] = useState(false);
  const [opening] = useState<RecordValues>(() =>
    existing
      ? storedValues(existing, me.user.id)
      : {
          matter: origin ? { id: origin.id, label: origin.label || 'Processo' } : null,
          contentHtml: '',
          responsibleId: me.user.id,
          date: draft.date ?? todayIso(),
          time: draft.time,
        },
  );
  const { values, set, reset, errors, submit, submitting, dirty } = useForm(opening);
  /** Versão do registro que está sendo editado. */
  const [version, setVersion] = useState(existing?.version);

  const save = () =>
    submit(
      () => ({
        ...(!values.matter && { matterId: 'Obrigatório' }),
        ...(isEmptyHtml(values.contentHtml) && { contentHtml: 'Obrigatório' }),
        ...(!values.date && { date: 'Informe uma data válida' }),
      }),
      async () => {
        const body = {
          contentHtml: values.contentHtml,
          matterId: values.matter?.id,
          responsibleId: values.responsibleId,
          date: values.date,
          time: values.time,
        };
        if (existing) {
          // Nos registros o servidor grava por cima sem conferir a versão: a conferência é feita aqui, logo antes.
          const current = await api.get<ActivityDetail>(`/activities/${existing.id}`);
          if (current.version !== version) {
            client.setQueryData(activityKey(existing.id), current);
            setVersion(current.version);
            if (await confirmConflict()) reset(storedValues(current, me.user.id));
            return false;
          }
          finish(await api.put<ActivityDetail>(`/activities/records/${existing.id}`, body));
          toast.success('O registro foi atualizado.');
          return;
        }
        const saved = await added.create('/activities/records', body, {
          matches: (activity, sent) =>
            activity.matterId === sent.matterId &&
            htmlToText(activity.description ?? '') === htmlToText(sent.contentHtml),
          update: (created) => api.put<ActivityDetail>(`/activities/records/${created.id}`, body),
        });
        const elsewhere = await added.conclude(saved.id);
        finish(saved);
        return elsewhere;
      },
    );

  const finish = (saved: ActivityDetail) => {
    client.setQueryData(activityKey(saved.id), saved);
    draft.saved(saved);
    void refresh('activities');
  };

  return (
    <FormScreen
      title={existing ? 'Editar registro' : 'Adicionar registro'}
      onSubmit={save}
      submitting={submitting}
      dirty={dirty || added.hasAttachments}
      disabled={attaching}
      invalid={Object.keys(errors).map((field) => LABEL[field] ?? field)}
    >
      {!opening.matter && (
        <RecordField
          type="matter"
          label="Processo"
          required
          placeholder="Digite o título ou número do processo"
          value={values.matter}
          onChange={(matter) => set({ matter })}
          error={values.matter ? null : errors.matterId}
        />
      )}
      <RichTextField
        label="Registro"
        required
        placeholder="Digite seu texto aqui"
        value={values.contentHtml}
        onChange={(contentHtml) => set({ contentHtml })}
        error={errors.contentHtml}
        disabled={submitting}
      />
      <MemberField
        label="Responsável"
        value={values.responsibleId}
        onChange={(responsibleId) => set({ responsibleId })}
        error={errors.responsibleId}
      />
      <View style={styles.row}>
        <DateField
          label="Data"
          required
          value={values.date}
          onChange={(date) => set({ date })}
          error={errors.date}
          style={styles.date}
        />
        <TimeField
          label="Hora"
          value={values.time}
          onChange={(time) => set({ time })}
          placeholder="Opcional"
          clearable
          error={errors.time}
          style={styles.time}
        />
      </View>
      {existing ? (
        <Field label="Anexos">
          <ActivityAttachments activity={existing} canEdit={!submitting} onBusyChange={setAttaching} />
        </Field>
      ) : (
        <PendingAttachments
          files={added.files}
          documents={added.documents}
          disabled={submitting}
          onFiles={added.setFiles}
          onDocuments={added.setDocuments}
        />
      )}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  date: { flex: 3 },
  time: { flex: 2 },
});
