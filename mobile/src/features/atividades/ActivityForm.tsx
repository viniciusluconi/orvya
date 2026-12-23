import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  PRIORITY_LABEL,
  PRIORITY_LEVELS,
  type ActivityTitleItem,
  type ActivityTitleType,
} from '@orvya/shared';
import { DateField, TimeField } from '@/components/DateFields';
import { Field, TextArea } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { SelectField } from '@/components/Select';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useRecordContext } from '@/features/comum/context';
import { MembersField } from '@/features/comum/fields';
import { useMembers } from '@/features/comum/lookups';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { capitalize } from '@/lib/calendar';
import { showMenu } from '@/lib/dialogs';
import { ApiError } from '@/lib/errors';
import { useRefreshAreas } from '@/lib/refresh';
import { normalizeText } from '@/lib/text';
import { space } from '@/theme';
import { ActivityAttachments } from './ActivityAttachments';
import { confirmConflict } from './ActivityNotes';
import { EventOptions } from './EventOptions';
import {
  blankValues,
  changedFields,
  fieldOf,
  labelOf,
  nextHalfHour,
  payloadOf,
  problemsOf,
  storedValues,
  withHearing,
  type ActivityValues,
} from './form';
import {
  AlertField,
  PendingAttachments,
  PlaceFields,
  RecordLinkField,
  ResponsibleField,
  TaskListField,
} from './FormFields';
import { useActivityDraft } from './openActivityForm';
import { activityKey, useActivityTitles, useTaskLists } from './queries';
import { endingOf, inSeries, nounOf } from './rules';
import { TitleField } from './TitleField';
import type { ActivityDetail } from './types';
import { useNewActivity } from './useNewActivity';

/** Alcance da edição de uma série. Desistir deixa a pergunta sem resposta e o formulário como estava. */
const askScope = () =>
  new Promise<'this' | 'following'>((resolve) =>
    showMenu(
      [
        { label: 'Somente esta', onPress: () => resolve('this') },
        { label: 'Esta e as próximas', onPress: () => resolve('following') },
      ],
      {
        title: 'Editar evento que se repete',
        message: 'Aplicar as alterações só a esta ocorrência ou também às próximas?',
      },
    ),
  );

/** Formulário de tarefa, evento, prazo e audiência, com os campos na ordem do web. */
export function ActivityForm({
  type,
  existing,
}: {
  type: ActivityTitleType;
  existing: ActivityDetail | null;
}) {
  const me = useMe();
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const draft = useActivityDraft();
  const context = useRecordContext();
  const { active, nameOf } = useMembers();
  const titles = useActivityTitles(type);
  const lists = useTaskLists(type === 'TASK');
  const added = useNewActivity(type);
  const [opening] = useState(() =>
    withHearing(
      existing
        ? storedValues(type, existing)
        : blankValues({ type, draft, context, me: me.user, now: new Date() }),
      draft,
    ),
  );
  const form = useForm<ActivityValues>(opening);
  const { values } = form;
  /**
   * A atividade como estava quando o formulário abriu, para comparar e calcular a duração. `existing` muda sozinha quando
   * os dados são buscados de novo: com ela, o que outra pessoa alterou entraria no envio como se fosse desta.
   */
  const [base, setBase] = useState(existing);
  const [version, setVersion] = useState(existing?.version);
  const [attaching, setAttaching] = useState(false);
  const timed = type === 'EVENT' || type === 'HEARING';
  const errors = Object.fromEntries(
    Object.entries(form.errors).map(([path, message]) => [fieldOf(path), message]),
  );

  const change = (patch: Partial<ActivityValues>) => {
    form.set(patch);
    // Os erros do servidor chegam com o nome dos campos da API, que juntos formam um campo da tela.
    form.setErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([path]) => !(fieldOf(path) in patch))),
    );
  };
  /** Preenchimento feito pelo app, sem contar como alteração da pessoa. */
  const fill = (patch: Partial<ActivityValues>) =>
    form.dirty ? form.set(patch) : form.reset({ ...values, ...patch });

  /** Texto das observações enquanto ninguém mexeu nelas: o título traz as dele. */
  const [untouched, setUntouched] = useState(opening.description);
  const withTitle = (item: ActivityTitleItem): Partial<ActivityValues> => {
    const patch = { titleItemId: item.id, title: item.name };
    if (existing || values.description !== untouched) return patch;
    const description = [item.defaultDescription, opening.description].filter(Boolean).join('\n\n');
    setUntouched(description);
    return { ...patch, description };
  };

  // O título proposto entra uma vez, quando a tabela chega e nada foi escolhido ainda. Vai junto com a lista padrão: com as
  // duas tabelas já no aparelho, um preenchimento de cada vez desfaria o outro.
  const [suggested, setSuggested] = useState(!!existing || !(draft.titleItemId || draft.title));
  const proposed: Partial<ActivityValues> = {};
  if (!suggested && titles.data) {
    setSuggested(true);
    const wanted = normalizeText(draft.title ?? '');
    const match =
      titles.data.find((item) => item.id === draft.titleItemId) ??
      titles.data.find((item) => normalizeText(item.name) === wanted);
    if (match && !values.titleItemId) Object.assign(proposed, withTitle(match));
  }
  if (type === 'TASK' && !values.taskListId && lists.data?.length)
    proposed.taskListId = (lists.data.find((list) => list.isDefault) ?? lists.data[0]).id;
  if (Object.keys(proposed).length) fill(proposed);

  const save = async () => {
    const problems = problemsOf(type, values, base);
    let scope: 'this' | 'following' = 'this';
    let changes = {};
    if (base && !Object.keys(problems).length) {
      const before = payloadOf(type, storedValues(type, base), base);
      changes = changedFields(before, payloadOf(type, values, base));
      // Sem mudança não há o que gravar, a não ser a ligação com o andamento do tribunal que sugeriu a audiência.
      if (!Object.keys(changes).length && !draft.movementId) return true;
      if (inSeries(base)) scope = await askScope();
    }
    return form.submit(
      () => problems,
      async () => {
        if (!base) return create();
        try {
          const saved = await api.put<ActivityDetail>(
            `/activities/${base.id}`,
            { ...changes, ...(draft.movementId ? { sourceMovementId: draft.movementId } : null) },
            { query: { scope }, headers: { 'If-Match': String(version) } },
          );
          toast.success(`${capitalize(nounOf(type))} atualizad${endingOf(type)}.`);
          finish(saved);
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== 'VERSION_CONFLICT') throw error;
          await resolveConflict(base.id);
          return false;
        }
      },
    );
  };

  const create = async () => {
    const payload = payloadOf(type, values, null);
    const saved = await added.create(
      '/activities',
      {
        ...payload,
        sourcePublicationId: context.publication?.id,
        sourceMovementId: draft.movementId ?? undefined,
      },
      {
        matches: (activity, sent) =>
          activity.titleItemId === sent.titleItemId &&
          activity.matterId === sent.matterId &&
          activity.consultationId === sent.consultationId &&
          (timed ? activity.startAt === sent.startAt : activity.dueDate === sent.dueDate),
        update: (created, sent) =>
          api.put<ActivityDetail>(`/activities/${created.id}`, changedFields(sent, payload), {
            query: { scope: inSeries(created) ? 'following' : 'this' },
            headers: { 'If-Match': String(created.version) },
          }),
      },
    );
    const elsewhere = await added.conclude(saved.id);
    finish(saved);
    return elsewhere;
  };

  const finish = (saved: ActivityDetail) => {
    client.setQueryData(activityKey(saved.id), saved);
    draft.saved(saved);
    void refresh('activities');
  };

  /**
   * Alguém gravou antes: ver a versão atual descarta o que foi escrito; continuar grava só o que a pessoa mudou desde a
   * abertura, sem desfazer o que a outra alterou.
   */
  const resolveConflict = async (id: string) => {
    const fresh = await api.get<ActivityDetail>(`/activities/${id}`);
    client.setQueryData(activityKey(id), fresh);
    const discard = await confirmConflict();
    setVersion(fresh.version);
    if (!discard) return;
    setBase(fresh);
    form.reset(storedValues(type, fresh));
  };

  const dateField = timed ? (
    <View style={styles.row}>
      <DateField
        label="Data"
        required
        value={values.startDate}
        onChange={(startDate) => change({ startDate })}
        error={errors.startDate}
        style={styles.date}
      />
      {!values.allDay && (
        <TimeField
          label="Hora"
          required
          value={values.startTime}
          onChange={(startTime) => change({ startTime })}
          minuteInterval={5}
          error={errors.startTime}
          style={styles.time}
        />
      )}
    </View>
  ) : (
    <DateField
      label={labelOf(type, 'dueDate')}
      testID="data"
      required={type === 'DEADLINE'}
      value={values.dueDate}
      onChange={(dueDate) => change({ dueDate })}
      shortcuts="due"
      clearable={type === 'TASK'}
      error={errors.dueDate}
    />
  );
  const responsibleField = (
    <ResponsibleField
      value={values.responsible}
      error={errors.responsible}
      onChange={(responsible) => change({ responsible })}
    />
  );
  const recordField = (
    <RecordLinkField
      label={labelOf(type, 'record')}
      required={type === 'HEARING'}
      consultations={type === 'TASK' || type === 'EVENT'}
      value={values.record}
      error={errors.record}
      onChange={(record) => change({ record })}
    />
  );
  const people = values.participantIds.map(nameOf).filter((name) => name !== '—');

  return (
    <FormScreen
      title={`${existing ? 'Editar' : 'Adicionar'} ${nounOf(type)}`}
      onSubmit={save}
      submitting={form.submitting}
      dirty={form.dirty || added.hasAttachments}
      disabled={attaching}
      invalid={Object.keys(errors).map((field) => labelOf(type, field))}
    >
      {draft.suggestion && <Text tone="muted">{`Sugestão do tribunal: ${draft.suggestion}`}</Text>}
      <TitleField
        label={labelOf(type, 'titleItemId')}
        type={type}
        value={values.title}
        selectedId={values.titleItemId}
        suggestedName={draft.title}
        error={errors.titleItemId}
        onSelect={(item) => change(withTitle(item))}
      />
      {dateField}
      {type === 'TASK' ? (
        <SelectField
          label="Prioridade"
          required
          value={String(values.priority)}
          onChange={(priority) => change({ priority: Number(priority ?? 0) })}
          options={PRIORITY_LEVELS.map((level) => ({ value: String(level), label: PRIORITY_LABEL[level] }))}
          error={errors.priority}
        />
      ) : (
        <AlertField
          amount={values.alertAmount}
          unit={values.alertUnit}
          onlyDays={type === 'DEADLINE'}
          error={errors.alertAmount}
          onChange={change}
        />
      )}
      {type === 'EVENT' && (
        <Field error={errors.recurrenceRule}>
          <EventOptions
            allDay={values.allDay}
            rule={values.recurrenceRule}
            until={values.recurrenceUntil}
            series={existing?.recurrenceParentId ? 'follower' : existing?.recurrenceRule ? 'start' : null}
            onAllDay={(allDay) =>
              change({ allDay, startTime: values.startTime ?? nextHalfHour(new Date()).time })
            }
            onRecurrence={(recurrenceRule, recurrenceUntil) => change({ recurrenceRule, recurrenceUntil })}
          />
        </Field>
      )}
      {timed && <PlaceFields values={values} errors={errors} onChange={change} />}
      {timed ? recordField : responsibleField}
      {type === 'TASK' && (
        <TaskListField
          value={values.taskListId}
          error={errors.taskListId}
          onChange={(taskListId) => change({ taskListId })}
        />
      )}
      {timed ? responsibleField : recordField}
      <MembersField
        label="Envolver mais pessoas"
        placeholder="Escolha as pessoas"
        value={values.participantIds}
        // Quem saiu do escritório não pode continuar numa lista alterada: o servidor recusaria.
        onChange={(ids) =>
          change({ participantIds: ids.filter((id) => active.some((member) => member.userId === id)) })
        }
        hint={people.length ? `${people.join(', ')}.` : 'Elas veem a atividade e recebem notificações.'}
        error={errors.participantIds}
      />
      <TextArea
        label="Observações"
        testID="observacoes"
        value={values.description}
        onChangeText={(description) => change({ description })}
        placeholder="Digite as observações"
        maxLength={10_000}
        error={errors.description}
      />
      {existing ? (
        <Field label="Anexos">
          <ActivityAttachments activity={existing} canEdit={!form.submitting} onBusyChange={setAttaching} />
        </Field>
      ) : (
        <PendingAttachments
          files={added.files}
          documents={added.documents}
          disabled={form.submitting}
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
