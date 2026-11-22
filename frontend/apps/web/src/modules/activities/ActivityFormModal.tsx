import { useSingleFlight } from '@/lib/useSingleFlight';
import { useDraftGuard } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import {
  activityCreateSchema,
  MODALITIES,
  MODALITY_LABEL,
  PRIORITY_LABEL,
  PRIORITY_LEVELS,
  RECURRENCE_LABEL,
  RECURRENCE_RULES,
  type ActivityType,
  type ActivityTitleItem,
} from '@orvya/shared';
import { Icon, IconButton, AddLink, Autocomplete, Button, Checkbox, DateInput, Field, FormRow, FormStack, Modal, MultiAutocomplete, SearchableSelect, Spinner, TextInput, Textarea, TimeInput, useToast, type AcOption } from '@orvya/ui';
import type { QuickAddProps } from '@/app/quickAdd';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { applyApiErrors } from '@/lib/forms';
import { combineDateTime, splitDateTime, todayIso } from '@/lib/format';
import { suggest, useMembers } from '@/lib/lookups';
import { TYPE_NOUN, useBoards, useInvalidateActivities, useTaskLists, type ActivityDetail } from './api';
import { ActivityTitleSelect } from './ActivityTitleSelect';
import { ActivityAttachments } from './ActivityAttachments';
import { PendingAttachmentsField, uploadPendingAttachments } from './PendingAttachments';
import { inlineClass, linkSmClass } from './classes';

interface FormValues {
  title: string;
  titleItemId: string;
  description: string;
  dueDate: string | null;
  startDate: string | null;
  startTime: string;
  endDate: string | null;
  endTime: string;
  allDay: boolean;
  taskListId: string;
  matter: AcOption | null;
  responsible: AcOption | null;
  participants: AcOption[];
  priority: string;
  kanbanBoardId: string;
  kanbanColumnId: string;
  location: string;
  modality: string;
  courthouse: string;
  courtRoom: string;
  meetingUrl: string;
  alertAmount: string;
  alertUnit: string;
  externalEmails: string;
  recurrenceRule: string;
  recurrenceUntil: string | null;
}

/** Próxima meia hora (fuso local) → { date, time }. */
function nextHalfHour() {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60);
  return splitDateTime(d.toISOString());
}
const plus30 = (date: string, time: string) => splitDateTime(new Date(new Date(combineDateTime(date, time)).getTime() + 30 * 60000).toISOString());

const FIELD_MAP: Record<string, keyof FormValues> = {
  startAt: 'startDate',
  endAt: 'endDate',
  matterId: 'matter',
  consultationId: 'matter',
  responsibleId: 'responsible',
  responsibleTeamId: 'responsible',
  participantIds: 'participants',
};

export default function ActivityFormModal({ kind, context, onClose }: QuickAddProps) {
  const type = (['TASK', 'EVENT', 'DEADLINE', 'HEARING'].includes(kind) ? kind : 'TASK') as ActivityType;
  const editId = context.editId;
  const detail = useQuery({ queryKey: ['activity', editId], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ActivityDetail>(`/activities/${editId}`, undefined, { signal }), enabled: !!editId });
  if (editId && detail.isError) return <Modal dividers={false} open onClose={onClose} title={TYPE_NOUN[type].editTitle}><ErrorCard error={detail.error} onRetry={() => detail.refetch()} /></Modal>;
  if (editId && detail.isLoading)
    return (
      <Modal dividers={false} open onClose={onClose} title={TYPE_NOUN[type].editTitle}>
        <Spinner />
      </Modal>
    );
  return <ActivityForm type={detail.data?.type ?? type} context={context} onClose={onClose} existing={detail.data ?? null} />;
}

function ActivityForm({ type, context, onClose, existing }: { type: ActivityType; context: QuickAddProps['context']; onClose: () => void; existing: ActivityDetail | null }) {
  const me = useMe();
  const toast = useToast();
  const invalidate = useInvalidateActivities();
  const lists = useTaskLists();
  const boards = useBoards();
  const { name: memberName } = useMembers();
  const noun = TYPE_NOUN[type];

  const [showParticipants, setShowParticipants] = useState((existing?.participantIds.length ?? 0) > 0);
  const [recurrenceOpen, setRecurrenceOpen] = useState(false);
  const [newList, setNewList] = useState<string | null>(null);
  const [scopeAsk, setScopeAsk] = useState<null | ((scope: 'this' | 'following' | null) => void)>(null);
  const [saving, setSaving] = useState(false);
  const [titlePending, setTitlePending] = useState(false);
  const [attachmentsPending, setAttachmentsPending] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const formId = useId();

  const defaults = useMemo<FormValues>(() => {
    const nh = nextHalfHour();
    const ctxDate = context.date ?? null;
    const detected = context.hearingSuggestion;
    const start = detected ? { date: detected.date ?? '', time: detected.time ?? '' }
      : existing?.startAt ? splitDateTime(existing.startAt) : { date: ctxDate ?? nh.date, time: context.time ?? nh.time };
    const end = detected ? { date: start.date, time: '' }
      : existing?.endAt ? splitDateTime(existing.endAt) : plus30(start.date, start.time);
    const matter: AcOption | null = existing?.matter
      ? { id: existing.matter.id, label: existing.matter.title, kind: 'MATTER' }
      : existing?.consultation
        ? { id: existing.consultation.id, label: existing.consultation.subject, kind: 'CONSULTATION' }
        : context.matterId
          ? { id: context.matterId, label: context.matterLabel ?? 'Processo', kind: 'MATTER' }
          : context.consultationId
            ? { id: context.consultationId, label: context.consultationLabel ?? 'Atendimento', kind: 'CONSULTATION' }
            : null;
    return {
      title: existing?.title ?? '',
      titleItemId: existing?.titleItemId ?? '',
      // Nova audiência sugerida: o texto do andamento vai para as observações.
      description: existing?.description ?? (detected?.excerpt ? `Andamento do tribunal:\n${detected.excerpt}` : ''),
      dueDate: existing ? existing.dueDate : type === 'TASK' || type === 'DEADLINE' ? ctxDate : null,
      startDate: start.date || null,
      startTime: existing?.allDay ? '' : start.time,
      endDate: end.date || null,
      // Nova atividade: "Até" começa em branco para o horário de término ser escolhido.
      endTime: detected || !existing || existing.allDay || !existing.endAt ? '' : end.time,
      allDay: existing?.allDay ?? false,
      taskListId: existing?.taskListId ?? '',
      matter,
      responsible: existing?.responsibleTeam
        ? { id: existing.responsibleTeam.id, label: existing.responsibleTeam.name, sublabel: 'Equipe', kind: 'TEAM' }
        : existing ? { id: existing.responsibleId ?? '', label: memberName(existing.responsibleId) } : { id: me.user.id, label: me.user.name },
      participants: (existing?.participantIds ?? []).map((id) => ({ id, label: memberName(id) })),
      priority: String(existing?.priority ?? 0),
      kanbanBoardId: existing?.kanbanBoardId ?? context.kanbanBoardId ?? '',
      kanbanColumnId: existing?.kanbanColumnId ?? context.kanbanColumnId ?? '',
      location: detected?.location ?? existing?.location ?? '',
      modality: detected?.modality ?? existing?.modality ?? '',
      courthouse: detected?.courthouse ?? existing?.courthouse ?? '',
      courtRoom: detected?.courtRoom ?? existing?.courtRoom ?? '',
      meetingUrl: detected?.meetingUrl ?? existing?.meetingUrl ?? '',
      alertAmount: existing?.alertAmount ? String(existing.alertAmount) : '',
      alertUnit: existing?.alertUnit ?? (type === 'DEADLINE' ? 'DAYS' : 'HOURS'),
      externalEmails: (existing?.externalEmails ?? []).join(', '),
      recurrenceRule: existing?.recurrenceRule ?? '',
      recurrenceUntil: existing?.recurrenceUntil ?? null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing]);

  const { register, control, handleSubmit, setValue, getValues, resetField, watch, setError, formState } = useForm<FormValues>({ defaultValues: defaults });
  // Os campos ficam com a versão que os preencheu: um refetch posterior não pode trocar só o If-Match e sobrescrever alterações alheias.
  const seededVersion = useRef(existing?.version);
  const lastGeneratedDescription = useRef(defaults.description);
  const selectTitle = (item: ActivityTitleItem | null) => {
    setValue('title', item?.name ?? (existing && !existing.titleItemId ? existing.title : ''), { shouldDirty: true, shouldValidate: true });
    if (!existing) {
      const current = getValues('description');
      if (current === lastGeneratedDescription.current) {
        const next = [item?.defaultDescription, defaults.description].filter(Boolean).join('\n\n');
        setValue('description', next, { shouldDirty: true });
        lastGeneratedDescription.current = next;
      }
    }
  };
  const errors = formState.errors;
  const boardId = watch('kanbanBoardId');
  const allDay = watch('allDay');
  const startClock = {
    label: 'Hora de início', value: watch('startTime'), required: type === 'HEARING',
    onChange: (time: string) => setValue('startTime', time, { shouldDirty: true, shouldValidate: true }),
  };
  const endClock = {
    label: 'Hora de término', value: watch('endTime'),
    onChange: (time: string) => setValue('endTime', time, { shouldDirty: true, shouldValidate: true }),
  };
  const recurrenceRule = watch('recurrenceRule');
  const recurrenceUntil = watch('recurrenceUntil');
  // Virtual ou Híbrida: fórum, sala e endereço dão lugar ao link da sala virtual.
  const online = ['VIRTUAL', 'HIBRIDO'].includes(watch('modality'));

  // Lista padrão quando as listas chegam.
  useEffect(() => {
    if (type === 'TASK' && !watch('taskListId') && lists.data?.length) resetField('taskListId', { defaultValue: lists.data.find((l) => l.isDefault)?.id ?? lists.data[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists.data]);

  // Atividade nova entra no CRM em "A Fazer" do quadro padrão (o primeiro da lista); o usuário pode trocar ou tirar.
  useEffect(() => {
    if (existing || context.kanbanBoardId || watch('kanbanBoardId') || !boards.data?.length) return;
    const target = boards.data[0];
    const key = (name: string) => name.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
    const column = target.columns.find((c) => key(c.name) === 'a fazer') ?? target.columns.find((c) => c.mapsToStatus !== 'DONE');
    if (!column) return;
    resetField('kanbanBoardId', { defaultValue: target.id });
    resetField('kanbanColumnId', { defaultValue: column.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boards.data]);

  const board = boards.data?.find((b) => b.id === boardId);
  const dirty = formState.isDirty || pendingFiles.length > 0;

  const draft = useDraftGuard(dirty, saving || attachmentsPending || titlePending);
  const requestClose = () => draft.close(onClose);

  const toPayload = (v: FormValues) => {
    const m = v.matter;
    const timed = type === 'EVENT' || type === 'HEARING';
    const startAt = timed && v.startDate ? combineDateTime(v.startDate, v.allDay ? '00:00' : v.startTime || '00:00') : null;
    let endAt: string | null = null;
    if (type === 'EVENT' && v.endDate && (v.allDay || v.endTime)) endAt = combineDateTime(v.endDate, v.allDay ? '00:00' : v.endTime);
    if (type === 'HEARING' && v.startDate && v.endTime) endAt = combineDateTime(v.startDate, v.endTime);
    return {
      type,
      title: v.title,
      titleItemId: v.titleItemId || null,
      description: v.description || null,
      priority: Number(v.priority),
      dueDate: type === 'TASK' || type === 'DEADLINE' ? v.dueDate : null,
      startAt,
      endAt,
      allDay: type === 'EVENT' ? v.allDay : false,
      taskListId: type === 'TASK' ? v.taskListId || null : existing?.taskListId ?? null,
      matterId: m && m.kind !== 'CONSULTATION' ? m.id : null,
      consultationId: m && m.kind === 'CONSULTATION' ? m.id : null,
      // Responsável: usuário OU equipe (as sugestões de equipe vêm com `kind: 'TEAM'`).
      responsibleId: v.responsible && v.responsible.kind !== 'TEAM' ? v.responsible.id : null,
      responsibleTeamId: v.responsible?.kind === 'TEAM' ? v.responsible.id : null,
      participantIds: v.participants.map((p) => p.id),
      kanbanBoardId: v.kanbanBoardId || null,
      kanbanColumnId: v.kanbanBoardId ? v.kanbanColumnId || null : null,
      location: timed && !online ? v.location || null : null,
      modality: timed ? v.modality || null : null,
      courthouse: type === 'HEARING' && !online ? v.courthouse || null : null,
      courtRoom: type === 'HEARING' && !online ? v.courtRoom || null : null,
      meetingUrl: timed && online ? v.meetingUrl || null : null,
      alertAmount: type !== 'TASK' && v.alertAmount ? Number(v.alertAmount) : null,
      alertUnit: type !== 'TASK' && v.alertAmount ? (type === 'DEADLINE' ? 'DAYS' : v.alertUnit) : null,
      externalEmails: type === 'EVENT' ? v.externalEmails.split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean) : existing?.externalEmails ?? [],
      recurrenceRule: type === 'EVENT' ? v.recurrenceRule || null : existing?.recurrenceRule ?? null,
      recurrenceUntil: type === 'EVENT' && v.recurrenceRule ? v.recurrenceUntil : null,
      parentActivityId: existing ? existing.parentActivityId : context.parentActivityId ?? null,
      sourcePublicationId: context.publicationId ?? undefined,
      sourceMovementId: context.movementId ?? undefined,
    };
  };

  const fail = (path: string, message: string) => {
    const f = (FIELD_MAP[path] ?? path) as keyof FormValues;
    setError(f, { message });
  };

  const runSubmit = useSingleFlight();
  const onSubmit = handleSubmit((v) => runSubmit(async () => {
    if (attachmentsPending || titlePending) return;
    const missingTitleItem = !v.titleItemId && !(existing && !existing.titleItemId && v.title === existing.title);
    const missingStartTime = type === 'HEARING' && !v.startTime;
    let payload: ReturnType<typeof toPayload>;
    try { payload = toPayload(v); } catch { toast.error('Revise as datas e os horários indicados.'); return; }
    const parsed = activityCreateSchema.safeParse(payload);
    if (!parsed.success || missingTitleItem || missingStartTime) {
      if (!parsed.success) for (const i of parsed.error.issues) fail(String(i.path[0] ?? 'title'), i.message);
      if (missingTitleItem) setError('titleItemId', { message: 'Selecione um título cadastrado.' });
      if (missingStartTime) setError('startTime', { message: 'Informe o horário da audiência.' });
      toast.error('Revise os campos indicados');
      return;
    }
    let scope: 'this' | 'following' = 'this';
    if (existing && (existing.recurrenceParentId || existing.recurrenceRule)) {
      const chosen = await new Promise<'this' | 'following' | null>((resolve) => setScopeAsk(() => resolve));
      setScopeAsk(null);
      if (!chosen) return;
      scope = chosen;
    }
    setSaving(true);
    const Noun = `${noun.noun[0].toUpperCase()}${noun.noun.slice(1)}`;
    const toastId = toast.loading(existing ? `Salvando ${noun.noun}…` : `Adicionando ${noun.noun}…`);
    try {
      const res = existing
        ? await api.put<ActivityDetail>(`/activities/${existing.id}?scope=${scope}`, payload, { 'If-Match': String(seededVersion.current ?? existing.version) })
        : await api.post<ActivityDetail>('/activities', payload);
      toast.success(`${Noun} ${existing ? 'atualizad' : 'adicionad'}${noun.art}.`, { id: toastId });
      if (!existing && pendingFiles.length) {
        const filesToastId = toast.loading(pendingFiles.length > 1 ? 'Enviando anexos…' : 'Enviando anexo…');
        try {
          await uploadPendingAttachments(res.id, pendingFiles);
          toast.success(pendingFiles.length > 1 ? 'Anexos enviados.' : 'Anexo enviado.', { id: filesToastId });
        } catch (error) {
          // A atividade já existe: avisa e segue; os anexos podem ser reenviados na aba Documentos.
          toast.error(`${Noun} adicionad${noun.art}, mas os anexos não foram enviados: ${errorMessage(error)}`, { id: filesToastId });
        }
      }
      invalidate();
      context.onSaved?.(res);
      draft.commit();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
        for (const [p, m] of Object.entries(e.fieldErrors)) fail(p, m);
        toast.error(e.message, { id: toastId });
      } else applyApiErrors(e, null, toast, toastId);
    } finally {
      setSaving(false);
    }
  }));

  const createList = async () => {
    if (!newList?.trim()) return setNewList(null);
    try {
      const l = await api.post<{ id: string }>('/task-lists', { name: newList.trim() });
      await lists.refetch();
      setValue('taskListId', l.id, { shouldDirty: true });
      setNewList(null);
    } catch (e) {
      applyApiErrors(e, null, toast);
    }
  };

  const matterLoader = type === 'TASK' || type === 'EVENT' ? suggest('matter-or-consultation') : suggest('matter');
  const err = (k: keyof FormValues) => (errors[k]?.message as string | undefined) ?? undefined;

  /** Ao lado de Modalidade: endereço presencial ou, em Virtual/Híbrida, o link da sala virtual. */
  const placeField = online ? (
    <Field label="Link" htmlFor="af-link" error={err('meetingUrl')} hint="Endereço de acesso à sala virtual.">
      <TextInput id="af-link" type="url" inputMode="url" placeholder="https://" invalid={!!err('meetingUrl')} {...register('meetingUrl')} />
    </Field>
  ) : (
    <Field label="Endereço ou local" htmlFor="af-loc">
      <TextInput id="af-loc" placeholder="Digite o endereço ou local" {...register('location')} />
    </Field>
  );

  const responsibleField = (
    <Field label="Responsável" required error={err('responsible')}>
      <Controller
        control={control}
        name="responsible"
        render={({ field }) => <Autocomplete value={field.value} onChange={field.onChange} load={suggest('responsible')} placeholder="Digite o nome do responsável ou da equipe" invalid={!!err('responsible')} aria-label="Responsável" />}
      />
      {!showParticipants ? (
        <Button variant="link" size="inline" className={linkSmClass} onClick={() => setShowParticipants(true)}>
          Envolver mais pessoas
        </Button>
      ) : null}
    </Field>
  );

  const participantsField = showParticipants && (
    <Field label="Envolver mais pessoas" hint="As pessoas envolvidas veem a atividade e recebem notificações.">
      <Controller control={control} name="participants" render={({ field }) => <MultiAutocomplete values={field.value} onChange={field.onChange} load={suggest('user')} placeholder="Digite o nome da pessoa" />} />
    </Field>
  );

  const kanbanFields = (
    <FormRow>
      <Field label="Quadro do CRM" htmlFor="af-board">
        <SearchableSelect
          id="af-board"
          {...register('kanbanBoardId', { onChange: () => setValue('kanbanColumnId', '') })}
          placeholder="Nenhum"
          // "Nenhum" também é uma opção da lista: tira a atividade do CRM depois de escolher um quadro.
          options={[{ value: '', label: 'Nenhum' }, ...(boards.data ?? []).map((b) => ({ value: b.id, label: b.name }))]}
        />
      </Field>
      <Field label="Coluna do CRM" required={!!boardId} error={err('kanbanColumnId')} htmlFor="af-col">
        <SearchableSelect id="af-col" {...register('kanbanColumnId')} disabled={!board} invalid={!!err('kanbanColumnId')} placeholder={board ? 'Selecione' : 'Nenhum'} options={(board?.columns ?? []).map((c) => ({ value: c.id, label: c.name }))} />
      </Field>
    </FormRow>
  );

  const matterField = (label: string, required = false) => (
    <Field label={label} required={required} error={err('matter')}>
      <Controller
        control={control}
        name="matter"
        render={({ field }) => (
          <Autocomplete
            value={field.value}
            onChange={field.onChange}
            load={matterLoader}
            placeholder={type === 'TASK' || type === 'EVENT' ? 'Encontre um processo ou atendimento' : 'Encontre um processo'}
            invalid={!!err('matter')}
            aria-label={label}
          />
        )}
      />
    </Field>
  );

  const alertField = (units: ('HOURS' | 'DAYS')[]) => (
    <Field label="Notificações internas de antecedência" error={err('alertAmount')}>
      <div className={inlineClass}>
        <TextInput type="number" min={1} max={365} {...register('alertAmount')} style={{ maxWidth: 96 }} aria-label="Quantidade" placeholder="Nº" />
        {units.length > 1 ? (
          <SearchableSelect {...register('alertUnit')} aria-label="Unidade" style={{ width: 180 }} options={[{ value: 'HOURS', label: 'Hora(s) antes' }, { value: 'DAYS', label: 'Dia(s) antes' }]} />
        ) : (
          <span className="muted">Dia(s) antes</span>
        )}
      </div>
    </Field>
  );

  return (
    <>
      <Modal dividers={false}
        open
        onClose={requestClose}
        title={existing ? noun.editTitle : noun.addTitle}

        footer={
          <>
            <Button variant="outline" onClick={requestClose}>
              Cancelar
            </Button>
            <Button variant="default" type="submit" form={formId} loading={saving} disabled={attachmentsPending || titlePending}>
              Salvar
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={onSubmit} noValidate>
          <FormStack>
            {context.hearingSuggestion && <p className="text-sm text-muted-foreground">Sugestão do tribunal: {context.hearingSuggestion.title}. Confira os dados e complete as informações que não foram identificadas.</p>}
            {type === 'TASK' && (
              <>
                <Field label="Título da tarefa" required error={err('titleItemId') ?? err('title')} htmlFor="af-title">
                  <Controller control={control} name="titleItemId" render={({ field }) => <ActivityTitleSelect onPendingChange={setTitlePending} type="TASK" value={field.value} invalid={!!err('titleItemId') || !!err('title')} legacyTitle={existing && !existing.titleItemId ? existing.title : undefined} onChange={(item) => { field.onChange(item?.id ?? ''); selectTitle(item); }} />} />
                </Field>
                <FormRow>
                  <Field
                    label="Data"
                    labelExtra={
                      // A mesma ajuda "ⓘ" dos demais campos (ex.: juros da cobrança): botão só de ícone com a explicação na dica.
                      <IconButton label="A tarefa aparecerá na agenda nesta data. Sem data, fica apenas na sua lista." variant="ghost" size="icon-xs"><Icon name="info" /></IconButton>
                    }
                    error={err('dueDate')}
                  >
                    <Controller control={control} name="dueDate" render={({ field }) => <DateInput value={field.value} onChange={field.onChange} aria-label="Data" />} />
                  </Field>
                  <Field label="Lista de tarefas" required error={err('taskListId')} htmlFor="af-list">
                    {newList === null ? (
                      <>
                        <SearchableSelect id="af-list" {...register('taskListId')} invalid={!!err('taskListId')} options={(lists.data ?? []).map((l) => ({ value: l.id, label: l.name }))} />
                        <Button variant="link" size="inline" className={linkSmClass} onClick={() => setNewList('')}>
                          Criar nova lista
                        </Button>
                      </>
                    ) : (
                      <div className={inlineClass}>
                        <TextInput
                          aria-label="Nome da nova lista"
                          placeholder="Nome da lista"
                          value={newList}
                          maxLength={60}
                          onChange={(e) => setNewList(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              createList();
                            }
                          }}
                        />
                        <Button size="sm" variant="link" onClick={createList}>
                          Criar
                        </Button>
                        <Button size="sm" variant="link" onClick={() => setNewList(null)}>
                          Cancelar
                        </Button>
                      </div>
                    )}
                  </Field>
                </FormRow>
                {matterField('Processo ou atendimento')}
                <FormRow>
                  {responsibleField}
                  <Field label="Prioridade" required htmlFor="af-prio">
                    <SearchableSelect id="af-prio" {...register('priority')} options={PRIORITY_LEVELS.map((level) => ({ value: String(level), label: PRIORITY_LABEL[level] }))} />
                  </Field>
                </FormRow>
                {participantsField}
                <Field label="Observações" htmlFor="af-desc">
                  <Textarea id="af-desc" placeholder="Digite as observações" {...register('description')} />
                </Field>
                {kanbanFields}
              </>
            )}

            {type === 'EVENT' && (
              <>
                <Field label="Título do evento" required error={err('titleItemId') ?? err('title')} htmlFor="af-title">
                  <Controller control={control} name="titleItemId" render={({ field }) => <ActivityTitleSelect onPendingChange={setTitlePending} type="EVENT" value={field.value} invalid={!!err('titleItemId') || !!err('title')} legacyTitle={existing && !existing.titleItemId ? existing.title : undefined} onChange={(item) => { field.onChange(item?.id ?? ''); selectTitle(item); }} />} />
                </Field>
                <FormRow cols={2}>
                  <Field label="De" required error={err('startDate')}>
                    <div className={inlineClass}>
                      <Controller control={control} name="startDate" render={({ field }) => (
                        <DateInput value={field.value} aria-label="Data de início" invalid={!!err('startDate')}
                          timeFields={allDay ? undefined : [startClock]}
                          onChange={(day) => {
                            field.onChange(day);
                            if (day && !getValues('endDate')) setValue('endDate', day);
                          }} />
                      )} />
                      {!allDay && <Controller control={control} name="startTime" render={({ field }) => <TimeInput value={field.value} onChange={field.onChange} aria-label="Hora de início" style={{ maxWidth: 90 }} />} />}
                    </div>
                  </Field>
                  <Field label="Até" required error={err('endDate')}>
                    <div className={inlineClass}>
                      {!allDay && <Controller control={control} name="endTime" render={({ field }) => <TimeInput value={field.value} onChange={field.onChange} aria-label="Hora de término" style={{ maxWidth: 90 }} />} />}
                      <Controller control={control} name="endDate" render={({ field }) => (
                        <DateInput value={field.value} onChange={field.onChange} aria-label="Data de término"
                          timeFields={allDay ? undefined : [endClock]} invalid={!!err('endDate')} />
                      )} />
                    </div>
                  </Field>
                </FormRow>
                <div className={inlineClass}>
                  <Controller control={control} name={'allDay'} render={({ field }) => <Checkbox label="Dia inteiro" name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} />} />
                  <span className="spacer" />
                  {recurrenceRule ? (
                    <span className="inline-flex items-center gap-1 text-sm text-foreground">
                      <Icon name="repeat" size="xs" /> {RECURRENCE_LABEL[recurrenceRule as keyof typeof RECURRENCE_LABEL]}
                      {recurrenceUntil ? ` até ${recurrenceUntil.split('-').reverse().join('/')}` : ''}
                      <Button variant="link" size="inline" className="ml-1" onClick={() => setRecurrenceOpen(true)}>
                        Alterar
                      </Button>
                      <IconButton label="Remover recorrência" size="icon-xs" onClick={() => { setValue('recurrenceRule', '', { shouldDirty: true }); setValue('recurrenceUntil', null); }}>
                        <Icon name="close" />
                      </IconButton>
                    </span>
                  ) : (
                    // O link "+ Adicionar …" do design system (ícone "+" e o verbo), o mesmo das linhas repetíveis.
                    <AddLink onClick={() => setRecurrenceOpen(true)}>Adicionar recorrência</AddLink>
                  )}
                </div>
                <FormRow>
                  {placeField}
                  <Field label="Modalidade" htmlFor="af-mod">
                    <SearchableSelect id="af-mod" {...register('modality')} placeholder="Selecione" options={MODALITIES.map((m) => ({ value: m, label: MODALITY_LABEL[m] }))} />
                  </Field>
                </FormRow>
                {alertField(['HOURS', 'DAYS'])}
                {responsibleField}
                {participantsField}
                <Field label="Resumo para pessoas externas" hint="Separe os e-mails por vírgula. Eles recebem um resumo do evento." error={err('externalEmails')}>
                  <TextInput placeholder="E-mails externos" {...register('externalEmails')} aria-label="E-mails externos" />
                </Field>
                <Field label="Observações" htmlFor="af-desc">
                  <Textarea id="af-desc" placeholder="Digite as observações" {...register('description')} />
                </Field>
                {matterField('Processo ou atendimento')}
                {kanbanFields}
              </>
            )}

            {type === 'DEADLINE' && (
              <>
                <Field label="Título do prazo" required error={err('titleItemId') ?? err('title')} htmlFor="af-title">
                  <Controller control={control} name="titleItemId" render={({ field }) => <ActivityTitleSelect onPendingChange={setTitlePending} type="DEADLINE" value={field.value} invalid={!!err('titleItemId') || !!err('title')} legacyTitle={existing && !existing.titleItemId ? existing.title : undefined} onChange={(item) => { field.onChange(item?.id ?? ''); selectTitle(item); }} />} />
                </Field>
                <FormRow>
                  <Field label="Data limite" required error={err('dueDate')}>
                    <Controller control={control} name="dueDate" render={({ field }) => <DateInput value={field.value} onChange={field.onChange} placeholder="__/__/____" invalid={!!err('dueDate')} aria-label="Data limite" />} />
                  </Field>
                  {alertField(['DAYS'])}
                </FormRow>
                {matterField('Processo')}
                {responsibleField}
                {participantsField}
                <Field label="Observações" htmlFor="af-desc">
                  <Textarea id="af-desc" placeholder="Digite as observações" {...register('description')} />
                </Field>
                {kanbanFields}
              </>
            )}

            {type === 'HEARING' && (
              <>
                <Field label="Título da audiência" required error={err('titleItemId') ?? err('title')} htmlFor="af-title">
                  <Controller control={control} name="titleItemId" render={({ field }) => <ActivityTitleSelect onPendingChange={setTitlePending} type="HEARING" suggestedTitle={context.hearingSuggestion?.title} value={field.value} invalid={!!err('titleItemId') || !!err('title')} legacyTitle={existing && !existing.titleItemId ? existing.title : undefined} onChange={(item) => { field.onChange(item?.id ?? ''); selectTitle(item); }} />} />
                </Field>
                <FormRow cols={3}>
                  <Field label="Data" required error={err('startDate')}>
                    <Controller control={control} name="startDate" render={({ field }) => (
                      <DateInput value={field.value} onChange={field.onChange} aria-label="Data da audiência"
                        timeFields={[startClock, endClock]} invalid={!!err('startDate')} />
                    )} />
                  </Field>
                  <Field label="Início" required error={err('startTime')}>
                    <Controller control={control} name="startTime" render={({ field }) => <TimeInput value={field.value} onChange={field.onChange} invalid={!!err('startTime')} aria-label="Hora de início" />} />
                  </Field>
                  <Field label="Até" error={err('endDate')}>
                    <Controller control={control} name="endTime" render={({ field }) => <TimeInput value={field.value} onChange={field.onChange} aria-label="Hora de término" />} />
                  </Field>
                </FormRow>
                {alertField(['HOURS', 'DAYS'])}
                {!online && (
                  <FormRow>
                    <Field label="Fórum" htmlFor="af-forum">
                      <TextInput id="af-forum" placeholder="Digite o fórum" {...register('courthouse')} />
                    </Field>
                    <Field label="Sala do fórum" htmlFor="af-room">
                      <TextInput id="af-room" placeholder="Digite a sala" {...register('courtRoom')} />
                    </Field>
                  </FormRow>
                )}
                <FormRow>
                  {placeField}
                  <Field label="Modalidade" htmlFor="af-mod">
                    <SearchableSelect id="af-mod" {...register('modality')} placeholder="Selecione" options={MODALITIES.map((m) => ({ value: m, label: MODALITY_LABEL[m] }))} />
                  </Field>
                </FormRow>
                {matterField('Processo', true)}
                <Field label="Observações" htmlFor="af-desc">
                  <Textarea id="af-desc" placeholder="Digite as observações" {...register('description')} />
                </Field>
                {responsibleField}
                {participantsField}
                {kanbanFields}
              </>
            )}
            {!existing && <PendingAttachmentsField files={pendingFiles} onChange={setPendingFiles} disabled={saving} />}
            {existing && <Field label="Anexos da atividade">
              <ActivityAttachments activityId={existing.id} attachments={existing.attachments ?? []} canEdit={existing.permissions?.canEdit ?? false}
                onUpdated={invalidate} disabled={saving} onPendingChange={setAttachmentsPending} />
              <p className="m-0 text-xs text-muted-foreground">Os anexos são atualizados imediatamente.</p>
            </Field>}
          </FormStack>
        </form>
      </Modal>

      {recurrenceOpen && (
        <RecurrenceModal
          rule={recurrenceRule}
          until={recurrenceUntil}
          onClose={() => setRecurrenceOpen(false)}
          onSave={(r, u) => {
            setValue('recurrenceRule', r, { shouldDirty: true });
            setValue('recurrenceUntil', u, { shouldDirty: true });
            setRecurrenceOpen(false);
          }}
        />
      )}

      {scopeAsk && (
        <Modal dividers={false}
          open
          onClose={() => scopeAsk(null)}
          smallTitle
          width={520}
          title="Editar evento recorrente"
          footer={
            <>
              <Button variant="outline" onClick={() => scopeAsk(null)}>
                Cancelar
              </Button>
              <Button variant="outline" onClick={() => scopeAsk('this')}>
                Somente esta
              </Button>
              <Button onClick={() => scopeAsk('following')}>Esta e as próximas</Button>
            </>
          }
        >
          <p>Deseja aplicar as alterações somente a esta ocorrência ou também às próximas?</p>
        </Modal>
      )}
    </>
  );
}

function RecurrenceModal({ rule, until, onClose, onSave }: { rule: string; until: string | null; onClose: () => void; onSave: (rule: string, until: string | null) => void }) {
  const [r, setR] = useState(rule || 'WEEKLY');
  const [u, setU] = useState<string | null>(until);
  const [error, setErrorMsg] = useState<string | null>(null);
  return (
    <Modal dividers={false}
      open
      onClose={onClose}
      width={480}
      smallTitle
      title="Recorrência do evento"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="default"
            onClick={() => {
              if (u && u < todayIso()) return setErrorMsg('A data final deve ser futura');
              onSave(r, u);
            }}
          >
            Salvar
          </Button>
        </>
      }
    >
      <FormStack>
        <Field label="Repete" htmlFor="rec-rule">
          <SearchableSelect id="rec-rule" value={r} onChange={(e) => setR(e.target.value)} options={RECURRENCE_RULES.map((x) => ({ value: x, label: `Repetir ${RECURRENCE_LABEL[x].toLowerCase()}` }))} />
        </Field>
        <Field label="Termina" error={error} hint="Sem data, as ocorrências são geradas para os próximos 90 dias continuamente.">
          <DateInput value={u} onChange={setU} aria-label="Data final da recorrência" />
        </Field>
      </FormStack>
    </Modal>
  );
}
