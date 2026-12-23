import { SectionAction } from '@/components/SectionAction';
import { Badge, DragHandle, Tooltip, useDraftGuard } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  PRIORITY_LABEL,
  PRIORITY_LEVELS,
  WORKFLOW_RESPONSIBLE_LABEL,
  workflowSchema,
  workflowStepSchema,
  type WorkflowStepInput,
} from '@orvya/shared';
import {
  Icon,
  Autocomplete,
  Button,
  Card,
  EmptyState,
  Checkbox,
  DateInput,
  Field,
  FormRow,
  FormStack,
  RowActionButton,
  PageHeader,
  RadioGroup,
  Select,
  PageLoading,
  TextInput,
  Textarea,
  useToast,
  type AcOption,
} from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { todayIso } from '@/lib/format';
import { suggest, useMembers } from '@/lib/lookups';
import { cn } from '@orvya/ui/lib/utils';
import { AdminTabs } from '@/modules/admin/AdminTabs';

/** Caixa da atividade em edição (destaque azul claro). */
const editorItem = 'mt-2 list-none rounded-md border border-primary bg-accent p-4';

type Step = Omit<WorkflowStepInput, 'type'> & { key: string; type: WorkflowStepInput['type'] };
interface WorkflowDto {
  id: string;
  title: string;
  description: string | null;
  steps: (WorkflowStepInput & { id: string })[];
  version?: string;
}

const newKey = () => Math.random().toString(36).slice(2);
const emptyStep = (): Step => ({
  key: newKey(),
  type: 'TASK',
  title: '',
  sign: 1,
  days: 0,
  businessDays: true,
  baseDate: 'ACTIVITY_DATE',
  priority: 0,
  responsibleMode: 'ACTIVITY_RESPONSIBLE',
  responsibleUserId: null,
});

export function ruleText(st: Pick<Step, 'sign' | 'days' | 'businessDays' | 'baseDate'>) {
  if (!st.days) return st.baseDate === 'CREATION_DATE' ? 'Na data da criação' : 'Na data da atividade';
  return `${st.sign > 0 ? 'Somar' : 'Subtrair'} ${st.days} ${st.businessDays ? (st.days === 1 ? 'dia útil' : 'dias úteis') : st.days === 1 ? 'dia corrido' : 'dias corridos'} ${st.sign > 0 ? 'à' : 'da'} ${st.baseDate === 'CREATION_DATE' ? 'data da criação' : 'data da atividade'}`;
}

export default function WorkflowEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { name } = useMembers();
  const canManage = usePerms().can('admin.access');
  const q = useQuery({
    queryKey: ['workflow', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<WorkflowDto>(`/workflows/${id}`, undefined, { signal }),
    enabled: !isNew && canManage,
  });
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [steps, setSteps] = useState<Step[]>([]);
  // A versão que preencheu o formulário: salvar troca todas as etapas e não pode apagar as de outra pessoa.
  const [version, setVersion] = useState<string>();
  const [editing, setEditing] = useState<Step | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [baseDate, setBaseDate] = useState<string | null>(todayIso());
  const draft = useDraftGuard(dirty, saving);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [preview, setPreview] = useState<string[] | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (q.data && !dirty) {
      setTitle(q.data.title);
      setDescription(q.data.description ?? '');
      setSteps(q.data.steps.map((st) => ({ ...st, key: st.id })));
      setVersion(q.data.version);
    }
  }, [q.data]);

  // Pré-visualização das datas (dias úteis consideram feriados nacionais + do escritório).
  useEffect(() => {
    let active = true;
    setPreview(null);
    setPreviewError(null);
    if (!steps.length || !baseDate || !/^\d{4}-\d{2}-\d{2}$/.test(baseDate)) return;
    const timer = setTimeout(() => {
      api
        .post<{ dates: string[] }>('/workflows/preview', {
          baseDate,
          steps: steps.map(({ sign, days, businessDays, baseDate: b }) => ({
            sign,
            days,
            businessDays,
            baseDate: b,
          })),
        })
        .then((result) => {
          if (active) setPreview(result.dates);
        })
        .catch((error) => {
          if (active) setPreviewError(error);
        });
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [steps, baseDate, previewAttempt]);

  const change =
    <T,>(fn: (v: T) => void) =>
    (v: T) => {
      setDirty(true);
      fn(v);
    };

  const cancel = () => draft.close(() => navigate('/app/workflows'));

  const save = async () => {
    if (editing || saving) return;
    const payload = { title, description: description || null, steps: steps.map(({ key: _k, ...st }) => st) };
    const parsed = workflowSchema.safeParse(payload);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
      return toast.error('Revise os campos indicados');
    }
    setErrors({});
    setSaving(true);
    const toastId = toast.loading(isNew ? 'Criando workflow…' : 'Salvando workflow…');
    try {
      const r = isNew
        ? await api.post<WorkflowDto>('/workflows', payload)
        : await api.put<WorkflowDto>(
            `/workflows/${id}`,
            payload,
            version ? { 'If-Match': version } : undefined,
          );
      qc.invalidateQueries({ queryKey: ['workflows'] });
      qc.invalidateQueries({ queryKey: ['workflow', r.id] });
      toast.success(isNew ? 'O workflow foi criado.' : 'O workflow foi atualizado.', { id: toastId });
      draft.commit();
      setDirty(false);
      navigate('/app/workflows');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
        setErrors(e.fieldErrors);
        toast.error(e.message, { id: toastId });
      } else toast.error(errorMessage(e), { id: toastId });
    } finally {
      setSaving(false);
    }
  };

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = steps.findIndex((x) => x.key === e.active.id);
    const to = steps.findIndex((x) => x.key === e.over!.id);
    setDirty(true);
    setSteps(arrayMove(steps, from, to));
  };

  if (!canManage) return <Navigate to="/app/workflows" replace />;
  if (!isNew && q.isLoading) return <PageLoading />;
  if (!isNew && q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;

  return (
    <div className="w-full">
      <AdminTabs active="workflows" />
      <PageHeader title={isNew ? 'Novo workflow' : 'Editar workflow'} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="stack">
          <Card title="Dados do workflow">
            <FormStack>
              <Field
                label="Título"
                required
                error={errors.title}
                counter={{ value: title.length, max: 116 }}
                htmlFor="wf-title"
              >
                <TextInput
                  id="wf-title"
                  maxLength={116}
                  value={title}
                  invalid={!!errors.title}
                  placeholder="Ex.: Contestação — rito comum"
                  onChange={(e) => change(setTitle)(e.target.value)}
                />
              </Field>
              <Field
                label="Descrição"
                error={errors.description}
                counter={{ value: description.length, max: 256 }}
                htmlFor="wf-desc"
              >
                <Textarea
                  id="wf-desc"
                  maxLength={256}
                  value={description}
                  placeholder="Descreva quando usar este workflow"
                  onChange={(e) => change(setDescription)(e.target.value)}
                />
              </Field>
            </FormStack>
          </Card>
          <Card
            title="Atividades"
            action={
              !editing && (
                <SectionAction
                  icon="plus"
                  label="Adicionar atividade"
                  onClick={() => setEditing(emptyStep())}
                />
              )
            }
          >
            {errors.steps && <p className="money-out">{errors.steps}</p>}
            {!steps.length && !editing && (
              <EmptyState compact illustration="workflow" title="Nenhuma atividade" />
            )}
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={steps.map((x) => x.key)} strategy={verticalListSortingStrategy}>
                <ol className="m-0 flex list-none flex-col gap-2 p-0">
                  {steps.map((st, i) =>
                    editing?.key === st.key ? (
                      <li key={st.key} className={editorItem}>
                        <StepEditor
                          key={editing.key}
                          step={editing}
                          onCancel={() => setEditing(null)}
                          onSave={(v) => {
                            setDirty(true);
                            setSteps((x) => x.map((y) => (y.key === v.key ? v : y)));
                            setEditing(null);
                          }}
                        />
                      </li>
                    ) : (
                      <SortableStep
                        key={st.key}
                        st={st}
                        index={i}
                        error={Object.keys(errors).some((k) => k.startsWith(`steps.${i}.`))}
                        date={preview?.[i]}
                        responsibleName={st.responsibleUserId ? name(st.responsibleUserId) : null}
                        onEdit={() => setEditing(st)}
                        onRemove={() => {
                          setDirty(true);
                          setSteps((x) => x.filter((y) => y.key !== st.key));
                        }}
                      />
                    ),
                  )}
                </ol>
              </SortableContext>
            </DndContext>
            {editing && !steps.some((x) => x.key === editing.key) && (
              <div className={editorItem}>
                <StepEditor
                  key={editing.key}
                  step={editing}
                  isNew
                  onCancel={() => setEditing(null)}
                  onSave={(v, another) => {
                    setDirty(true);
                    setSteps((x) => [...x, v]);
                    setEditing(another ? emptyStep() : null);
                  }}
                />
              </div>
            )}
          </Card>
          {/* Salvar vale para os dados e para as atividades: fica no fim, depois de montar a lista. Com uma atividade
              em edição ele fica desabilitado, e o motivo aparece ao lado (sem empurrar a página como um aviso no topo). */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {editing && (
              <p className="m-0 mr-auto text-sm text-muted-foreground">
                Salve ou cancele a atividade em edição.
              </p>
            )}
            <Button variant="cancel" disabled={saving} onClick={cancel}>
              Cancelar
            </Button>
            <Button onClick={save} loading={saving} disabled={!!editing}>
              Salvar workflow
            </Button>
          </div>
        </div>
        <Card
          title="Simular datas"
          className="static lg:sticky lg:top-[calc(var(--size-header-h)+var(--space-5))]"
        >
          {previewError != null && (
            <ErrorCard error={previewError} onRetry={() => setPreviewAttempt((attempt) => attempt + 1)} />
          )}
          {/* As datas ao lado de cada atividade partem desta; a regra "data da criação" usa hoje, e só ela pede a dica. */}
          <Field
            label="Data da atividade"
            hint={
              steps.some((st) => st.baseDate === 'CREATION_DATE') ? '“Data da criação” usa hoje.' : undefined
            }
          >
            <DateInput value={baseDate} onChange={setBaseDate} aria-label="Data base da simulação" />
          </Field>
        </Card>
      </div>
    </div>
  );
}

function SortableStep({
  st,
  index,
  date,
  error,
  responsibleName,
  onEdit,
  onRemove,
}: {
  st: Step;
  index: number;
  date?: string;
  error: boolean;
  responsibleName: string | null;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: st.key,
  });
  return (
    // No celular, a data simulada e as ações descem para uma segunda linha: na mesma linha, o título ficava com ~40 px.
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'flex items-center gap-2 rounded-md border border-border bg-card p-3 max-sm:flex-wrap',
        isDragging && 'relative z-[1] opacity-90 shadow-none',
        error && 'border-destructive',
      )}
    >
      <DragHandle label={`Reordenar atividade ${index + 1}`} {...attributes} {...listeners} />
      <span className="inline-flex size-6 flex-none items-center justify-center rounded-full bg-accent text-sm font-normal text-primary-text">
        {index + 1}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 max-sm:basis-[calc(100%-4.5rem)]">
        <span className="text-sm font-normal break-words text-foreground">{st.title || 'Nova tarefa'}</span>
        <span className="text-sm text-muted-foreground">
          {ruleText(st)} ·{' '}
          {st.priority ? `Prioridade ${PRIORITY_LABEL[st.priority].toLowerCase()}` : PRIORITY_LABEL[0]} ·{' '}
          {st.responsibleMode === 'SPECIFIC_USER'
            ? (responsibleName ?? 'Pessoa específica')
            : WORKFLOW_RESPONSIBLE_LABEL[st.responsibleMode]}
        </span>
      </div>
      {date && (
        <Tooltip content="Data simulada">
          <Badge tone="info" className="tabular-nums">
            {date.split('-').reverse().join('/')}
          </Badge>
        </Tooltip>
      )}
      <div className="list-actions max-sm:ml-auto">
        <RowActionButton label="Editar atividade" variant="ghost" onClick={onEdit} size="icon-sm">
          <Icon name="edit" />
        </RowActionButton>
        <RowActionButton label="Remover atividade" variant="ghost" onClick={onRemove} size="icon-sm">
          <Icon name="trash-alt" />
        </RowActionButton>
      </div>
    </li>
  );
}

function StepEditor({
  step,
  isNew,
  onSave,
  onCancel,
}: {
  step: Step;
  isNew?: boolean;
  onSave: (s: Step, another: boolean) => void;
  onCancel: () => void;
}) {
  const { name } = useMembers();
  const [v, setV] = useState<Step>(step);
  const [user, setUser] = useState<AcOption | null>(
    step.responsibleUserId ? { id: step.responsibleUserId, label: name(step.responsibleUserId) } : null,
  );
  const [another, setAnother] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const editor = useEditorGuard({ v, user });
  const set = (patch: Partial<Step>) => setV((x) => ({ ...x, ...patch }));
  const submit = () => {
    const parsed = workflowStepSchema.safeParse({ ...v, responsibleUserId: user?.id ?? null });
    if (!parsed.success)
      return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
    editor.commit();
    onSave(
      { ...v, responsibleUserId: v.responsibleMode === 'SPECIFIC_USER' ? (user?.id ?? null) : null },
      another,
    );
  };
  return (
    <FormStack>
      <Field label="Título" required error={errors.title} counter={{ value: v.title.length, max: 500 }}>
        <TextInput
          maxLength={500}
          value={v.title}
          invalid={!!errors.title}
          placeholder="Nova tarefa"
          onChange={(e) => set({ title: e.target.value })}
        />
      </Field>
      <Field label="Data da tarefa" error={errors.days}>
        <div className="flex flex-wrap items-center gap-2 [&>div:has(select)]:w-auto [&>div:has(select)]:max-w-full [&>div:has(select)]:min-w-[min(120px,100%)]">
          <Select
            aria-label="Operação"
            value={String(v.sign)}
            onChange={(e) => set({ sign: Number(e.target.value) as 1 | -1 })}
            options={[
              { value: '1', label: 'Somar' },
              { value: '-1', label: 'Subtrair' },
            ]}
          />
          <TextInput
            aria-label="Quantidade de dias"
            type="number"
            min={0}
            max={3650}
            value={String(v.days)}
            onChange={(e) => set({ days: Math.max(0, Number(e.target.value) || 0) })}
            style={{ width: 88 }}
          />
          <Select
            aria-label="Tipo de dias"
            value={v.businessDays ? 'B' : 'C'}
            onChange={(e) => set({ businessDays: e.target.value === 'B' })}
            options={[
              { value: 'B', label: 'dias úteis' },
              { value: 'C', label: 'dias corridos' },
            ]}
          />
          <span className="muted">a</span>
          <Select
            aria-label="Data base"
            value={v.baseDate}
            onChange={(e) => set({ baseDate: e.target.value as Step['baseDate'] })}
            options={[
              { value: 'ACTIVITY_DATE', label: 'data da atividade' },
              { value: 'CREATION_DATE', label: 'data da criação' },
            ]}
          />
        </div>
      </Field>
      <FormRow>
        <Field label="Prioridade">
          <Select
            value={String(v.priority)}
            onChange={(e) => set({ priority: Number(e.target.value) })}
            options={PRIORITY_LEVELS.map((level) => ({ value: String(level), label: PRIORITY_LABEL[level] }))}
          />
        </Field>
      </FormRow>
      <Field label="Responsável" error={errors.responsibleUserId}>
        <RadioGroup
          vertical
          value={v.responsibleMode}
          onChange={(m) => set({ responsibleMode: m })}
          options={[
            { value: 'CREATOR', label: 'Criador da tarefa' },
            { value: 'ACTIVITY_RESPONSIBLE', label: 'Responsável pela atividade' },
            { value: 'SPECIFIC_USER', label: 'Uma pessoa específica' },
          ]}
        />
        {v.responsibleMode === 'SPECIFIC_USER' && (
          <Autocomplete
            value={user}
            onChange={setUser}
            load={suggest('user')}
            placeholder="Digite o nome da pessoa"
            invalid={!!errors.responsibleUserId}
            aria-label="Pessoa responsável"
          />
        )}
      </Field>
      <div className="row">
        {isNew && (
          <Checkbox
            label="Criar outra"
            checked={another}
            onCheckedChange={(checked) => setAnother(checked === true)}
          />
        )}
        <span className="spacer" />
        <Button variant="cancel" onClick={() => editor.close(onCancel)}>
          Cancelar
        </Button>
        <Button variant="link" onClick={submit}>
          Salvar
        </Button>
      </div>
    </FormStack>
  );
}
