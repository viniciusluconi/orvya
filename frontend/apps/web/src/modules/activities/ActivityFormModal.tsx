import { useSingleFlight } from '@/lib/useSingleFlight';
import { useDraftGuard, ModalActions } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Controller, useForm } from 'react-hook-form';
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
import {
  Icon,
  IconButton,
  BoxIconButton,
  AddLink,
  Autocomplete,
  Button,
  Checkbox,
  DateInput,
  Field,
  FormRow,
  FormStack,
  Modal,
  MultiAutocomplete,
  Select,
  Spinner,
  TextInput,
  Textarea,
  useToast,
  type AcOption,
} from '@orvya/ui';
import type { QuickAddProps } from '@/app/quickAdd';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { brasiliaDayStart } from '@/lib/brasilia';
import { applyApiErrors } from '@/lib/forms';
import { combineDateTime, splitDateTime, todayIso } from '@/lib/format';
import { suggest, useMembers } from '@/lib/lookups';
import {
  TYPE_NOUN,
  activitySchedule,
  useInvalidateActivities,
  useTaskLists,
  type ActivityDetail,
} from './api';
import { ActivityTitleSelect } from './ActivityTitleSelect';
import { ActivityAttachments } from './ActivityAttachments';
import {
  PendingAttachmentsField,
  linkPendingDocuments,
  uploadPendingAttachments,
} from './PendingAttachments';
import type { OrvyaDocumentRef } from '@/components/OrvyaDocumentPicker';
import { useEditedActivity } from './useEditedActivity';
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
  location: string;
  modality: string;
  meetingUrl: string;
  alertAmount: string;
  alertUnit: string;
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
const plus30 = (date: string, time: string) =>
  splitDateTime(new Date(new Date(combineDateTime(date, time)).getTime() + 30 * 60000).toISOString());

const FIELD_MAP: Record<string, keyof FormValues> = {
  startAt: 'startDate',
  // Sem o campo "Até" (04/12/2026), o erro do término aparece no início.
  endAt: 'startDate',
  matterId: 'matter',
  consultationId: 'matter',
  responsibleId: 'responsible',
  responsibleTeamId: 'responsible',
  participantIds: 'participants',
};

const UNTIL_BEFORE_START = 'A repetição não pode terminar antes da data da atividade.';

export default function ActivityFormModal({ kind, context, onClose }: QuickAddProps) {
  const type = (['TASK', 'EVENT', 'DEADLINE', 'HEARING'].includes(kind) ? kind : 'TASK') as ActivityType;
  const detail = useEditedActivity(context.editId);
  if (detail.error)
    return (
      <Modal dividers={false} align="top" open onClose={onClose} title={TYPE_NOUN[type].editTitle}>
        <ErrorCard error={detail.error} onRetry={detail.retry} />
      </Modal>
    );
  if (detail.waiting)
    return (
      <Modal dividers={false} align="top" open onClose={onClose} title={TYPE_NOUN[type].editTitle}>
        <Spinner />
      </Modal>
    );
  return (
    <ActivityForm
      type={detail.existing?.type ?? type}
      context={context}
      onClose={onClose}
      existing={detail.existing}
    />
  );
}

function ActivityForm({
  type,
  context,
  onClose,
  existing,
}: {
  type: ActivityType;
  context: QuickAddProps['context'];
  onClose: () => void;
  existing: ActivityDetail | null;
}) {
  const me = useMe();
  const toast = useToast();
  const invalidate = useInvalidateActivities();
  const lists = useTaskLists();
  const { name: memberName } = useMembers();
  const noun = TYPE_NOUN[type];

  const [showParticipants, setShowParticipants] = useState((existing?.participantIds.length ?? 0) > 0);
  const [recurrenceOpen, setRecurrenceOpen] = useState(false);
  const [newList, setNewList] = useState<string | null>(null);
  const [scopeAsk, setScopeAsk] = useState<null | {
    answer: (scope: 'this' | 'following' | null) => void;
    seriesOnly: boolean;
  }>(null);
  const [saving, setSaving] = useState(false);
  const [attachmentsPending, setAttachmentsPending] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [pendingDocs, setPendingDocs] = useState<OrvyaDocumentRef[]>([]);
  const formId = useId();

  const defaults = useMemo<FormValues>(() => {
    const nh = nextHalfHour();
    const ctxDate = context.date ?? null;
    const detected = context.hearingSuggestion;
    const start = detected
      ? { date: detected.date ?? '', time: detected.time ?? '' }
      : existing?.startAt
        ? { ...splitDateTime(existing.startAt), date: activitySchedule(existing).day ?? '' }
        : { date: ctxDate ?? nh.date, time: context.time ?? nh.time };
    const end = detected
      ? { date: start.date, time: '' }
      : existing?.endAt
        ? splitDateTime(existing.endAt)
        : plus30(start.date, start.time);
    const matter: AcOption | null = existing?.matter
      ? { id: existing.matter.id, label: existing.matter.title, kind: 'MATTER' }
      : existing?.consultation
        ? { id: existing.consultation.id, label: existing.consultation.subject, kind: 'CONSULTATION' }
        : context.matterId
          ? { id: context.matterId, label: context.matterLabel ?? 'Processo', kind: 'MATTER' }
          : context.consultationId
            ? {
                id: context.consultationId,
                label: context.consultationLabel ?? 'Atendimento',
                kind: 'CONSULTATION',
              }
            : null;
    return {
      title: existing?.title ?? context.title ?? '',
      titleItemId: existing?.titleItemId ?? '',
      // Nova audiência sugerida: o texto do andamento vai para as observações.
      description:
        existing?.description ??
        (detected?.excerpt ? `Andamento do tribunal:\n${detected.excerpt}` : (context.description ?? '')),
      dueDate: existing ? existing.dueDate : type === 'TASK' || type === 'DEADLINE' ? ctxDate : null,
      startDate: start.date || null,
      startTime: existing?.allDay ? '' : start.time,
      endDate: end.date || null,
      endTime: detected || !existing || existing.allDay || !existing.endAt ? '' : end.time,
      allDay: existing?.allDay ?? false,
      taskListId: existing?.taskListId ?? '',
      matter,
      responsible: existing?.responsibleTeam
        ? {
            id: existing.responsibleTeam.id,
            label: existing.responsibleTeam.name,
            sublabel: 'Equipe',
            kind: 'TEAM',
          }
        : existing
          ? { id: existing.responsibleId ?? '', label: memberName(existing.responsibleId) }
          : context.responsible?.kind === 'TEAM'
            ? {
                id: context.responsible.id,
                label: context.responsible.name ?? context.responsible.label,
                sublabel: 'Equipe',
                kind: 'TEAM',
              }
            : context.responsible
              ? { id: context.responsible.id, label: context.responsible.name ?? context.responsible.label }
              : { id: me.user.id, label: me.user.name },
      participants: (existing?.participantIds ?? []).map((id) => ({ id, label: memberName(id) })),
      priority: String(existing?.priority ?? 0),
      location: detected?.location ?? existing?.location ?? '',
      modality: detected?.modality ?? existing?.modality ?? '',
      meetingUrl: detected?.meetingUrl ?? existing?.meetingUrl ?? '',
      alertAmount: existing?.alertAmount ? String(existing.alertAmount) : '',
      alertUnit: existing?.alertUnit ?? (type === 'DEADLINE' ? 'DAYS' : 'HOURS'),
      recurrenceRule: existing?.recurrenceRule ?? '',
      recurrenceUntil: existing?.recurrenceUntil ?? null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing]);

  const {
    register,
    control,
    handleSubmit,
    setValue,
    getValues,
    resetField,
    watch,
    setError,
    clearErrors,
    formState,
  } = useForm<FormValues>({ defaultValues: defaults });
  // Os campos ficam com a versão que os preencheu: um refetch posterior não pode trocar só o If-Match e sobrescrever alterações alheias.
  const seededVersion = useRef(existing?.version);
  const lastGeneratedDescription = useRef(defaults.description);
  const selectTitle = (item: ActivityTitleItem | null) => {
    setValue('title', item?.name ?? (existing && !existing.titleItemId ? existing.title : ''), {
      shouldDirty: true,
      shouldValidate: true,
    });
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
  const allDay = watch('allDay');
  const startClock = {
    label: 'Hora de início',
    value: watch('startTime'),
    required: true,
    onChange: (time: string) => setValue('startTime', time, { shouldDirty: true, shouldValidate: true }),
  };
  const recurrenceRule = watch('recurrenceRule');
  const recurrenceUntil = watch('recurrenceUntil');
  // Virtual ou Semipresencial: o endereço dá lugar ao link da sala virtual.
  const online = ['VIRTUAL', 'HIBRIDO'].includes(watch('modality'));

  // Lista padrão quando as listas chegam.
  useEffect(() => {
    if (type === 'TASK' && !watch('taskListId') && lists.data?.length)
      resetField('taskListId', { defaultValue: lists.data.find((l) => l.isDefault)?.id ?? lists.data[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists.data]);

  const dirty = formState.isDirty || pendingFiles.length > 0 || pendingDocs.length > 0;

  const draft = useDraftGuard(dirty, saving || attachmentsPending);
  const requestClose = () => draft.close(onClose);

  /** O campo mostra só o processo; o atendimento que a atividade também tem fica, enquanto o processo for o mesmo. */
  const keptConsultation = (m: AcOption | null) =>
    m && m.kind !== 'CONSULTATION' && m.id === existing?.matter?.id ? existing.consultation : null;

  const toPayload = (v: FormValues) => {
    const m = v.matter;
    const timed = type === 'EVENT' || type === 'HEARING';
    // Dia inteiro: o dia é o de Brasília, como o servidor o grava, e não o do fuso da pessoa.
    const startAt =
      !timed || !v.startDate
        ? null
        : v.allDay && type === 'EVENT'
          ? brasiliaDayStart(v.startDate)
          : combineDateTime(v.startDate, v.startTime || '00:00');
    // Sem o campo "Até" (pedido do responsável em 04/12/2026), o término acompanha o início: na edição, mantém a duração
    // que a atividade já tinha; o evento novo dura 30 minutos (ou o próprio dia, se for o dia inteiro) e a audiência nova
    // fica sem término, que nela é opcional.
    const span =
      existing?.startAt && existing.endAt
        ? new Date(existing.endAt).getTime() - new Date(existing.startAt).getTime()
        : 0;
    const shift = (from: string, ms: number) => {
      const end = splitDateTime(new Date(new Date(from).getTime() + ms).toISOString());
      return combineDateTime(end.date, end.time);
    };
    let endAt: string | null = null;
    if (type === 'EVENT' && startAt) {
      const DAY = 24 * 60 * 60 * 1000;
      endAt = shift(
        startAt,
        v.allDay ? Math.max(0, Math.round(span / DAY)) * DAY : span > 0 ? span : 30 * 60 * 1000,
      );
    }
    if (type === 'HEARING' && startAt && span > 0) endAt = shift(startAt, span);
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
      taskListId: type === 'TASK' ? v.taskListId || null : (existing?.taskListId ?? null),
      matterId: m && m.kind !== 'CONSULTATION' ? m.id : null,
      consultationId:
        m?.kind === 'CONSULTATION' ? m.id : keptConsultation(m) ? existing!.consultationId : null,
      // Responsável: usuário OU equipe (as sugestões de equipe vêm com `kind: 'TEAM'`).
      responsibleId: v.responsible && v.responsible.kind !== 'TEAM' ? v.responsible.id : null,
      responsibleTeamId: v.responsible?.kind === 'TEAM' ? v.responsible.id : null,
      participantIds: v.participants.map((p) => p.id),
      location: timed && !online ? v.location || null : null,
      modality: timed ? v.modality || null : null,
      meetingUrl: timed && online ? v.meetingUrl || null : null,
      alertAmount: v.alertAmount ? Number(v.alertAmount) : null,
      alertUnit: v.alertAmount ? v.alertUnit : null,
      externalEmails: existing?.externalEmails ?? [],
      recurrenceRule: type === 'EVENT' ? v.recurrenceRule || null : (existing?.recurrenceRule ?? null),
      recurrenceUntil:
        type === 'EVENT'
          ? v.recurrenceRule
            ? v.recurrenceUntil
            : null
          : (existing?.recurrenceUntil ?? null),
      sourcePublicationId: context.publicationId ?? undefined,
      sourceMovementId: context.movementId ?? undefined,
    };
  };

  const fail = (path: string, message: string) => {
    // Só o evento mostra a recorrência: nos demais, o erro do fim da série aparece na data.
    const field =
      path === 'recurrenceUntil' && type !== 'EVENT' ? (type === 'HEARING' ? 'startAt' : 'dueDate') : path;
    const f = (FIELD_MAP[field] ?? field) as keyof FormValues;
    setError(f, { message });
  };

  const runSubmit = useSingleFlight();
  const submit = handleSubmit((v) =>
    runSubmit(async () => {
      if (attachmentsPending) return;
      const missingTitleItem =
        !v.titleItemId && !(existing && !existing.titleItemId && v.title === existing.title);
      const missingStartTime = !v.startTime && (type === 'HEARING' || (type === 'EVENT' && !v.allDay));
      const recurrenceChanged =
        v.recurrenceRule !== (existing?.recurrenceRule ?? '') ||
        v.recurrenceUntil !== (existing?.recurrenceUntil ?? null);
      let payload: ReturnType<typeof toPayload>;
      try {
        payload = toPayload(v);
      } catch {
        toast.error('Revise as datas e os horários indicados.');
        return;
      }
      // A última ocorrência pode passar do fim da série: só se confere o fim de quem mexeu na recorrência.
      const issues = (activityCreateSchema.safeParse(payload).error?.issues ?? []).filter(
        (i) => i.path[0] !== 'recurrenceUntil' || !existing || recurrenceChanged,
      );
      if (issues.length || missingTitleItem || missingStartTime) {
        for (const i of issues) fail(String(i.path[0] ?? 'title'), i.message);
        if (missingTitleItem) setError('titleItemId', { message: 'Selecione um título cadastrado.' });
        if (missingStartTime)
          setError('startTime', { message: `Informe o horário d${noun.art} ${noun.noun}.` });
        toast.error('Revise os campos indicados');
        return;
      }
      let scope: 'this' | 'following' = 'this';
      if (existing && (existing.recurrenceParentId || existing.recurrenceRule)) {
        // Outra recorrência vale para a série; a ocorrência sozinha só pode sair dela.
        const seriesOnly = recurrenceChanged && !!v.recurrenceRule;
        const chosen = await new Promise<'this' | 'following' | null>((answer) =>
          setScopeAsk({ answer, seriesOnly }),
        );
        setScopeAsk(null);
        if (!chosen) return;
        scope = chosen;
      }
      setSaving(true);
      const Noun = `${noun.noun[0].toUpperCase()}${noun.noun.slice(1)}`;
      const toastId = toast.loading(existing ? `Salvando ${noun.noun}…` : `Adicionando ${noun.noun}…`);
      try {
        const res = existing
          ? await api.put<ActivityDetail>(`/activities/${existing.id}?scope=${scope}`, payload, {
              'If-Match': String(seededVersion.current ?? existing.version),
            })
          : await api.post<ActivityDetail>('/activities', payload);
        toast.success(`${Noun} ${existing ? 'atualizad' : 'adicionad'}${noun.art}.`, { id: toastId });
        const kept = res.following?.kept ?? 0;
        if (kept)
          toast.info(
            kept === 1
              ? 'Uma das próximas ocorrências ficou como estava, por ser de outra pessoa ou de outro processo.'
              : `${kept} das próximas ocorrências ficaram como estavam, por serem de outra pessoa ou de outro processo.`,
          );
        if (!existing && pendingFiles.length) {
          const filesToastId = toast.loading(
            pendingFiles.length > 1 ? 'Enviando anexos…' : 'Enviando anexo…',
          );
          try {
            await uploadPendingAttachments(res.id, pendingFiles);
            toast.success(pendingFiles.length > 1 ? 'Anexos enviados.' : 'Anexo enviado.', {
              id: filesToastId,
            });
          } catch (error) {
            // A atividade já existe: avisa e segue; os anexos podem ser reenviados na aba Documentos.
            toast.error(
              `${Noun} adicionad${noun.art}, mas os anexos não foram enviados: ${errorMessage(error)}`,
              { id: filesToastId },
            );
          }
        }
        if (!existing && pendingDocs.length) {
          try {
            await linkPendingDocuments(res.id, pendingDocs);
          } catch (error) {
            // A atividade já existe: avisa e segue; os documentos podem ser escolhidos de novo ao editar.
            toast.error(
              `${Noun} adicionad${noun.art}, mas os documentos do Orvya não foram anexados: ${errorMessage(error)}`,
            );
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
    }),
  );
  // Erro de campo sem registro próprio (hora, recorrência) não sai sozinho e travaria a nova tentativa.
  const onSubmit = (event: FormEvent) => {
    clearErrors();
    return submit(event);
  };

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

  // A tarefa delegada fica na lista de quem a criou, que não vem entre as da pessoa: sem a opção, o campo mostraria outra.
  const listOptions = (lists.data ?? []).map((l) => ({
    value: l.id,
    label: l.isQueue ? `Fila: ${l.name}` : l.name,
  }));
  if (existing?.taskListId && !listOptions.some((l) => l.value === existing.taskListId)) {
    const { queueName, ownerId } = existing.taskList ?? {};
    listOptions.unshift({
      value: existing.taskListId,
      label: queueName
        ? `Fila: ${queueName}`
        : ownerId && ownerId !== me.user.id
          ? `Lista de ${memberName(ownerId)}`
          : lists.isPending
            ? 'Carregando…'
            : lists.isSuccess && !ownerId
              ? 'Lista de outra pessoa'
              : 'Lista atual',
    });
  }

  const matterLoader =
    type === 'TASK' || type === 'EVENT' ? suggest('matter-or-consultation') : suggest('matter');
  const err = (k: keyof FormValues) => (errors[k]?.message as string | undefined) ?? undefined;
  /** Larguras sob medida: datas, prioridade e modalidade no tamanho do conteúdo; nomes e endereços no espaço que sobra. */
  const cols = (gridTemplateColumns: string) => ({ gridTemplateColumns });
  const matterAndPerson = cols('minmax(0,3fr) minmax(0,2fr)');

  /** Antes do local: a modalidade decide entre o endereço e o link da sala virtual. */
  const modalityField = (
    <Field label="Modalidade" htmlFor="af-mod">
      <Select
        placeholderOnly
        id="af-mod"
        {...register('modality')}
        placeholder="Selecione"
        options={MODALITIES.map((m) => ({ value: m, label: MODALITY_LABEL[m] }))}
      />
    </Field>
  );

  /** Ao lado de Modalidade: endereço presencial ou, em Virtual/Semipresencial, o link da sala virtual. */
  const placeField = online ? (
    <Field label="Link" htmlFor="af-link" error={err('meetingUrl')}>
      <TextInput
        id="af-link"
        type="url"
        inputMode="url"
        placeholder="https://"
        invalid={!!err('meetingUrl')}
        {...register('meetingUrl')}
      />
    </Field>
  ) : (
    <Field label="Endereço ou local" htmlFor="af-loc">
      <TextInput id="af-loc" placeholder="Digite o endereço ou local" {...register('location')} />
    </Field>
  );

  const responsibleField = (
    <Field label="Responsável" required error={err('responsible')}>
      {/* "Envolver mais pessoas" é só o "+" ao lado do campo; some depois de aberto o campo dos envolvidos. */}
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <Controller
            control={control}
            name="responsible"
            render={({ field }) => (
              <Autocomplete
                value={field.value}
                onChange={field.onChange}
                load={suggest('responsible')}
                placeholder="Pessoa ou equipe"
                invalid={!!err('responsible')}
                aria-label="Responsável"
              />
            )}
          />
        </div>
        {!showParticipants && (
          <BoxIconButton label="Envolver mais pessoas" onClick={() => setShowParticipants(true)} />
        )}
      </div>
    </Field>
  );

  const participantsField = showParticipants && (
    <Field label="Envolver mais pessoas" hint="Elas veem a atividade e recebem notificações.">
      <Controller
        control={control}
        name="participants"
        render={({ field }) => (
          <MultiAutocomplete
            values={field.value}
            onChange={field.onChange}
            load={suggest('user')}
            placeholder="Digite o nome da pessoa"
          />
        )}
      />
    </Field>
  );

  const alsoConsultation = keptConsultation(watch('matter'));
  const matterField = (label: string, required = false) => (
    <Field
      label={label}
      required={required}
      error={err('matter')}
      hint={
        alsoConsultation ? `Também ligad${noun.art} ao atendimento “${alsoConsultation.subject}”.` : undefined
      }
    >
      <Controller
        control={control}
        name="matter"
        render={({ field }) => (
          <Autocomplete
            value={field.value}
            onChange={field.onChange}
            load={matterLoader}
            placeholder={
              type === 'TASK' || type === 'EVENT'
                ? 'Encontre um processo ou atendimento'
                : 'Encontre um processo'
            }
            invalid={!!err('matter')}
            aria-label={label}
          />
        )}
      />
    </Field>
  );

  // "Avisar com antecedência [2] [dias antes]": a unidade concorda com o número (1 dia, 2 dias).
  const alertOne = watch('alertAmount') === '1';
  const alertField = (units: ('HOURS' | 'DAYS')[]) => (
    <Field label="Avisar com antecedência" error={err('alertAmount')}>
      <div className="flex items-center gap-2 [&>*]:min-w-0">
        <TextInput
          type="number"
          min={1}
          max={365}
          {...register('alertAmount')}
          style={{ width: 64 }}
          aria-label="Antecedência do aviso"
        />
        {units.length > 1 ? (
          <Select
            {...register('alertUnit')}
            aria-label="Unidade da antecedência"
            style={{ width: 136 }}
            options={[
              { value: 'HOURS', label: alertOne ? 'hora antes' : 'horas antes' },
              { value: 'DAYS', label: alertOne ? 'dia antes' : 'dias antes' },
            ]}
          />
        ) : (
          <span className="muted">{alertOne ? 'dia antes' : 'dias antes'}</span>
        )}
      </div>
    </Field>
  );

  return (
    <>
      <Modal
        dividers={false}
        align="top"
        open
        onClose={requestClose}
        title={existing ? noun.editTitle : noun.addTitle}

        footer={
          <ModalActions
            onCancel={requestClose}
            confirmLabel="Salvar"
            form={formId}
            loading={saving}
            disabled={attachmentsPending}
          />
        }
      >
        <form id={formId} onSubmit={onSubmit} noValidate>
          <FormStack>
            {context.hearingSuggestion && (
              <p className="text-sm text-muted-foreground">
                Sugestão do tribunal: {context.hearingSuggestion.title}
              </p>
            )}
            {type === 'TASK' && (
              <>
                <Field
                  label="Título da tarefa"
                  required
                  error={err('titleItemId') ?? err('title')}
                  htmlFor="af-title"
                >
                  <Controller
                    control={control}
                    name="titleItemId"
                    render={({ field }) => (
                      <ActivityTitleSelect
                        type="TASK"
                        suggestedId={context.titleItemId}
                        suggestedTitle={context.title}
                        value={field.value}
                        invalid={!!err('titleItemId') || !!err('title')}
                        legacyTitle={existing && !existing.titleItemId ? existing.title : undefined}
                        onChange={(item) => {
                          field.onChange(item?.id ?? '');
                          selectTitle(item);
                        }}
                      />
                    )}
                  />
                </Field>
                <FormRow cols={3} style={cols('10rem 11rem minmax(0,1fr)')}>
                  <Field label="Data" error={err('dueDate')}>
                    <Controller
                      control={control}
                      name="dueDate"
                      render={({ field }) => (
                        <DateInput value={field.value} onChange={field.onChange} aria-label="Data" />
                      )}
                    />
                  </Field>
                  <Field label="Prioridade" required htmlFor="af-prio">
                    <Select
                      id="af-prio"
                      {...register('priority')}
                      options={PRIORITY_LEVELS.map((level) => ({
                        value: String(level),
                        label: PRIORITY_LABEL[level],
                      }))}
                    />
                  </Field>
                  {responsibleField}
                </FormRow>
                {/* Tarefa nova não tem lembrete; a antiga que tem mostra o dela. */}
                {!!existing?.alertAmount && alertField(['HOURS', 'DAYS'])}
                <FormRow style={cols('14rem minmax(0,1fr)')}>
                  <Field
                    label="Lista de tarefas"
                    required
                    error={err('taskListId')}
                    htmlFor="af-list"
                    hint={
                      lists.data?.find((l) => l.id === watch('taskListId'))?.isQueue
                        ? 'Fila da equipe: a tarefa entra sem responsável até alguém pegar.'
                        : undefined
                    }
                  >
                    {newList === null ? (
                      <>
                        <Select
                          id="af-list"
                          {...register('taskListId')}
                          value={watch('taskListId')}
                          invalid={!!err('taskListId')}
                          options={listOptions}
                        />
                        <Button
                          variant="link"
                          size="inline"
                          className={linkSmClass}
                          onClick={() => setNewList('')}
                        >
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
                  {matterField('Processo ou atendimento')}
                </FormRow>
                {participantsField}
                <Field label="Observações" htmlFor="af-desc">
                  <Textarea id="af-desc" placeholder="Digite as observações" {...register('description')} />
                </Field>
              </>
            )}

            {type === 'EVENT' && (
              <>
                <Field
                  label="Título do evento"
                  required
                  error={err('titleItemId') ?? err('title')}
                  htmlFor="af-title"
                >
                  <Controller
                    control={control}
                    name="titleItemId"
                    render={({ field }) => (
                      <ActivityTitleSelect
                        type="EVENT"
                        suggestedId={context.titleItemId}
                        suggestedTitle={context.title}
                        value={field.value}
                        invalid={!!err('titleItemId') || !!err('title')}
                        legacyTitle={existing && !existing.titleItemId ? existing.title : undefined}
                        onChange={(item) => {
                          field.onChange(item?.id ?? '');
                          selectTitle(item);
                        }}
                      />
                    )}
                  />
                </Field>
                <FormRow cols={2} style={cols('11.5rem max-content')}>
                  <Field
                    label={allDay ? 'Data' : 'Data e hora'}
                    required
                    error={err('startDate') ?? (allDay ? undefined : err('startTime'))}
                  >
                    <Controller
                      control={control}
                      name="startDate"
                      render={({ field }) => (
                        <DateInput
                          value={field.value}
                          onChange={field.onChange}
                          aria-label={allDay ? 'Data' : 'Data e hora'}
                          invalid={!!err('startDate') || (!allDay && !!err('startTime'))}
                          timeFields={allDay ? undefined : [startClock]}
                        />
                      )}
                    />
                  </Field>
                  {alertField(['HOURS', 'DAYS'])}
                </FormRow>
                <div className={inlineClass}>
                  <Controller
                    control={control}
                    name={'allDay'}
                    render={({ field }) => (
                      <Checkbox
                        label="Dia inteiro"
                        name={field.name}
                        ref={field.ref}
                        checked={!!field.value}
                        onCheckedChange={(checked) => field.onChange(checked === true)}
                        onBlur={field.onBlur}
                      />
                    )}
                  />
                  <span className="spacer" />
                  {recurrenceRule ? (
                    <span className="inline-flex flex-wrap items-center gap-1 text-sm text-foreground">
                      <Icon name="repeat" size="xs" />{' '}
                      {RECURRENCE_LABEL[recurrenceRule as keyof typeof RECURRENCE_LABEL]}
                      {recurrenceUntil ? ` até ${recurrenceUntil.split('-').reverse().join('/')}` : ''}
                      <Button
                        variant="link"
                        size="inline"
                        className="ml-1"
                        onClick={() => setRecurrenceOpen(true)}
                      >
                        Alterar
                      </Button>
                      <IconButton
                        label="Remover recorrência"
                        size="icon-xs"
                        onClick={() => {
                          setValue('recurrenceRule', '', { shouldDirty: true });
                          setValue('recurrenceUntil', null, { shouldDirty: true });
                          clearErrors('recurrenceUntil');
                        }}
                      >
                        <Icon name="times" />
                      </IconButton>
                    </span>
                  ) : (
                    // O link "+ Adicionar …" do design system (ícone "+" e o verbo), o mesmo das linhas repetíveis.
                    <AddLink onClick={() => setRecurrenceOpen(true)}>Adicionar recorrência</AddLink>
                  )}
                </div>
                {err('recurrenceUntil') && (
                  <p role="alert" className="text-sm text-destructive">
                    {err('recurrenceUntil')}
                  </p>
                )}
                <FormRow style={cols('11rem minmax(0,1fr)')}>
                  {modalityField}
                  {placeField}
                </FormRow>
                {/* Depois do quando e do onde, a mesma ordem do prazo: processo, responsável, envolvidos e observações. */}
                <FormRow style={matterAndPerson}>
                  {matterField('Processo ou atendimento')}
                  {responsibleField}
                </FormRow>
                {participantsField}
                <Field label="Observações" htmlFor="af-desc">
                  <Textarea id="af-desc" placeholder="Digite as observações" {...register('description')} />
                </Field>
              </>
            )}

            {type === 'DEADLINE' && (
              <>
                <Field
                  label="Título do prazo"
                  required
                  error={err('titleItemId') ?? err('title')}
                  htmlFor="af-title"
                >
                  <Controller
                    control={control}
                    name="titleItemId"
                    render={({ field }) => (
                      <ActivityTitleSelect
                        type="DEADLINE"
                        suggestedId={context.titleItemId}
                        suggestedTitle={context.title}
                        value={field.value}
                        invalid={!!err('titleItemId') || !!err('title')}
                        legacyTitle={existing && !existing.titleItemId ? existing.title : undefined}
                        onChange={(item) => {
                          field.onChange(item?.id ?? '');
                          selectTitle(item);
                        }}
                      />
                    )}
                  />
                </Field>
                <FormRow cols={3} style={cols('10rem max-content minmax(0,1fr)')}>
                  <Field label="Data limite" required error={err('dueDate')}>
                    <Controller
                      control={control}
                      name="dueDate"
                      render={({ field }) => (
                        <DateInput
                          value={field.value}
                          onChange={field.onChange}
                          placeholder="__/__/____"
                          invalid={!!err('dueDate')}
                          aria-label="Data limite"
                        />
                      )}
                    />
                  </Field>
                  {alertField(existing?.alertUnit === 'HOURS' ? ['HOURS', 'DAYS'] : ['DAYS'])}
                  {responsibleField}
                </FormRow>
                {matterField('Processo')}
                {participantsField}
                <Field label="Observações" htmlFor="af-desc">
                  <Textarea id="af-desc" placeholder="Digite as observações" {...register('description')} />
                </Field>
              </>
            )}

            {type === 'HEARING' && (
              <>
                <Field
                  label="Título da audiência"
                  required
                  error={err('titleItemId') ?? err('title')}
                  htmlFor="af-title"
                >
                  <Controller
                    control={control}
                    name="titleItemId"
                    render={({ field }) => (
                      <ActivityTitleSelect
                        type="HEARING"
                        suggestedId={context.titleItemId}
                        suggestedTitle={context.hearingSuggestion?.title ?? context.title}
                        value={field.value}
                        invalid={!!err('titleItemId') || !!err('title')}
                        legacyTitle={existing && !existing.titleItemId ? existing.title : undefined}
                        onChange={(item) => {
                          field.onChange(item?.id ?? '');
                          selectTitle(item);
                        }}
                      />
                    )}
                  />
                </Field>
                <FormRow cols={2} style={cols('minmax(0,1fr) max-content')}>
                  <Field label="Data e hora" required error={err('startDate') ?? err('startTime')}>
                    <Controller
                      control={control}
                      name="startDate"
                      render={({ field }) => (
                        <DateInput
                          value={field.value}
                          onChange={field.onChange}
                          aria-label="Data e hora da audiência"
                          timeFields={[startClock]}
                          invalid={!!err('startDate') || !!err('startTime')}
                        />
                      )}
                    />
                  </Field>
                  {alertField(['HOURS', 'DAYS'])}
                </FormRow>
                {/* A modalidade vem antes do local: Virtual e Semipresencial trocam o endereço pelo link. */}
                <FormRow style={cols('11rem minmax(0,1fr)')}>
                  {modalityField}
                  {placeField}
                </FormRow>
                <FormRow style={matterAndPerson}>
                  {matterField('Processo', true)}
                  {responsibleField}
                </FormRow>
                {participantsField}
                <Field label="Observações" htmlFor="af-desc">
                  <Textarea id="af-desc" placeholder="Digite as observações" {...register('description')} />
                </Field>
              </>
            )}
            {!existing && (
              <PendingAttachmentsField
                files={pendingFiles}
                onChange={setPendingFiles}
                documents={pendingDocs}
                onDocumentsChange={setPendingDocs}
                disabled={saving}
              />
            )}
            {/* O mesmo rótulo do formulário de inclusão; na edição, cada arquivo é salvo na hora, sem esperar o Salvar. */}
            {existing && (
              <Field label="Anexos">
                <ActivityAttachments
                  activityId={existing.id}
                  attachments={existing.attachments ?? []}
                  documents={existing.documents ?? []}
                  canEdit={existing.permissions?.canEdit ?? false}
                  onUpdated={invalidate}
                  disabled={saving}
                  onPendingChange={setAttachmentsPending}
                />
              </Field>
            )}
          </FormStack>
        </form>
      </Modal>

      {recurrenceOpen && (
        <RecurrenceModal
          rule={recurrenceRule}
          until={recurrenceUntil}
          start={watch('startDate')}
          onClose={() => setRecurrenceOpen(false)}
          onSave={(r, u) => {
            setValue('recurrenceRule', r, { shouldDirty: true });
            setValue('recurrenceUntil', u, { shouldDirty: true });
            clearErrors('recurrenceUntil');
            setRecurrenceOpen(false);
          }}
        />
      )}

      {scopeAsk && (
        <Modal
          dividers={false}
          open
          onClose={() => scopeAsk.answer(null)}
          smallTitle
          size="narrow"
          title={`Editar ${noun.noun} recorrente`}
          footer={
            <>
              <Button variant="cancel" onClick={() => scopeAsk.answer(null)}>
                Cancelar
              </Button>
              {!scopeAsk.seriesOnly && (
                <Button variant="outline" onClick={() => scopeAsk.answer('this')}>
                  Somente esta
                </Button>
              )}
              <Button onClick={() => scopeAsk.answer('following')}>Esta e as próximas</Button>
            </>
          }
        >
          <p>
            {scopeAsk.seriesOnly
              ? 'A recorrência vale para a série: as alterações serão aplicadas a esta ocorrência e às próximas.'
              : 'Aplicar as alterações só a esta ocorrência ou também às próximas?'}
          </p>
        </Modal>
      )}
    </>
  );
}

function RecurrenceModal({
  rule,
  until,
  start,
  onClose,
  onSave,
}: {
  rule: string;
  until: string | null;
  /** Data do evento: a repetição não termina antes dela. */
  start: string | null;
  onClose: () => void;
  onSave: (rule: string, until: string | null) => void;
}) {
  const [r, setR] = useState(rule || 'WEEKLY');
  const [u, setU] = useState<string | null>(until);
  const [error, setErrorMsg] = useState<string | null>(null);
  return (
    <Modal
      dividers={false}
      open
      onClose={onClose}
      size="narrow"
      smallTitle
      title="Recorrência do evento"
      footer={
        <ModalActions
          onCancel={onClose}
          confirmLabel="Salvar"
          onConfirm={() => {
            if (u && start && u < start) return setErrorMsg(UNTIL_BEFORE_START);
            if (u && u < todayIso()) return setErrorMsg('A data final deve ser futura');
            onSave(r, u);
          }}
        />
      }
    >
      <FormStack>
        <Field label="Repete" htmlFor="rec-rule">
          <Select
            id="rec-rule"
            value={r}
            onChange={(e) => setR(e.target.value)}
            options={RECURRENCE_RULES.map((x) => ({
              value: x,
              label: `Repetir ${RECURRENCE_LABEL[x].toLowerCase()}`,
            }))}
          />
        </Field>
        <Field label="Termina" error={error} hint="Sem data, a repetição não tem fim.">
          <DateInput value={u} onChange={setU} aria-label="Data final da recorrência" />
        </Field>
      </FormStack>
    </Modal>
  );
}
