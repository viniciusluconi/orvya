import { effectivePlanPromo } from '@orvya/shared';
import { Card as SurfaceCard } from '@orvya/ui/shadcn/card';
import { TableHeader as MatrixHeader, TableRow as MatrixRow, TableHead as MatrixHead, TableBody as MatrixBody, TableCell as MatrixCell } from '@orvya/ui/shadcn/table';
import { FilterSearchInput } from '../ui';
import { TableSurface } from '@orvya/ui';
import { useEffect, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Icon, Badge, Button, Card, Dropdown, EmptyState, Field, Modal, PageHeader, Segmented, Select, Skeleton, TextInput, Toolbar, useConfirm, useToast } from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { api, ApiError, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import { PlanCards, toCardData, type Cycle } from '@/modules/plan/PlanCards';
import { ActionModal, ErrorCard, useQueryFilters, useSaPerms } from '../ui';
import { FilterItem, annualInfo, type PlanAdmin } from '../billing/shared';
import { CYCLE_OPTIONS } from '../format';

// Planos — doc 05 §4.5.

const DEFAULTS = { active: '', public: '', q: '' };
/** Colunas numéricas alinhadas à direita (sobrepõe o alinhamento padrão das células do TableSurface). */
const right = 'text-right!';
const sub = 'block text-sm text-muted-foreground';
const SITUATIONS = [
  { value: 'SELLING', label: 'Vendendo', filter: { active: 'true', public: 'true' } },
  { value: 'INTERNAL', label: 'Interno', filter: { active: 'true', public: 'false' } },
  { value: 'ARCHIVED', label: 'Arquivado', filter: { active: 'false', public: null } },
];

export default function PlansPage() {
  const f = useQueryFilters(DEFAULTS);
  const perms = useSaPerms();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const query = { active: f.values.active || undefined, public: f.values.public || undefined, q: f.values.q || undefined };
  const q = useQuery({ queryKey: ['sa', 'plans', 'list', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<PlanAdmin[]>('/superadmin/plans', query, { signal }) });
  const [rows, setRows] = useState<PlanAdmin[]>([]);
  const [preview, setPreview] = useState(false);
  const [dup, setDup] = useState<PlanAdmin | null>(null);
  useEffect(() => setRows(q.data ?? []), [q.data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['sa', 'plans'] });
  const canReorder = perms.canBilling && !f.hasFilters;

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const reorder = useMutation({
    mutationFn: (ids: string[]) => api.post('/superadmin/plans/reorder', { ids }),
    onSuccess: () => {
      toast.success('Ordem dos planos salva.');
      refresh();
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setRows(q.data ?? []);
    },
  });
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = rows.findIndex((r) => r.id === e.active.id);
    const to = rows.findIndex((r) => r.id === e.over!.id);
    const next = arrayMove(rows, from, to);
    setRows(next);
    reorder.mutate(next.map((r) => r.id));
  };

  const archive = useMutation({
    mutationFn: (p: PlanAdmin) => api.post(`/superadmin/plans/${p.id}/archive`),
    onMutate: () => toast.loading('Arquivando plano…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Plano arquivado.', { id });
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: (p: PlanAdmin) => api.del(`/superadmin/plans/${p.id}`),
    onMutate: () => toast.loading('Excluindo plano…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Plano excluído.', { id });
      refresh();
    },
    onError: async (e, p, id) => {
      if (e instanceof ApiError && e.code === 'PLAN_HAS_SUBSCRIPTIONS') {
        // A confirmação explica o impedimento; o arquivamento abre o próprio aviso.
        toast.dismiss(id);
        if (await confirm({ title: 'Este plano possui assinaturas', message: 'Planos com assinaturas não podem ser excluídos. Deseja arquivá-lo (inativo e não público)?', confirmLabel: 'Arquivar' })) archive.mutate(p);
      } else toast.error(errorMessage(e), { id });
    },
  });

  return (
    <>
      <PageHeader
        title="Planos"
        actions={
          <div className="row">
            <Button variant="outline" icon={<Icon name="visibility" size={16} />} onClick={() => setPreview(true)}>
              Ver página de planos
            </Button>
            {perms.canBilling && <AddButton label="Adicionar plano" onClick={() => navigate('/superadmin/plans/new')} />}
          </div>
        }
      />
      <Toolbar className="items-end">
        <FilterItem label="Situação" width={160}>
          <Select
            aria-label="Situação"
            placeholder="Todas"
            value={SITUATIONS.find(({ filter }) => filter.active === f.values.active && (filter.public ?? '') === f.values.public)?.value ?? ''}
            onChange={(e) => f.set(SITUATIONS.find((option) => option.value === e.target.value)?.filter ?? { active: null, public: null })}
            options={SITUATIONS}
          />
        </FilterItem>
        {perms.canBilling && f.hasFilters && <span className="muted" >Limpe os filtros para reordenar.</span>}
        <FilterSearchInput inputLabel="Buscar plano" value={f.values.q} onCommit={(value) => f.set({ q: value })} />
        {f.hasFilters && <Button variant="link" onClick={f.clear}>Limpar filtros</Button>}
      </Toolbar>
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : q.isLoading ? (
        <Card>
          <Skeleton count={8} height={20} />
        </Card>
      ) : rows.length === 0 ? (
        f.hasFilters ? (
          <EmptyState title="Nenhum resultado para os filtros aplicados." action={<Button variant="outline" onClick={f.clear}>Limpar filtros</Button>} />
        ) : (
          <EmptyState title="Nenhum plano cadastrado." action={perms.canBilling ? <AddButton label="Adicionar plano" onClick={() => navigate('/superadmin/plans/new')} /> : undefined} />
        )
      ) : (
        <SurfaceCard className="overflow-x-auto">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <TableSurface compact caption="Planos da plataforma" >
              <MatrixHeader>
                <MatrixRow>
                  <MatrixHead aria-label="Ordem" />
                  <MatrixHead scope="col">Nome</MatrixHead>
                  <MatrixHead scope="col">Situação</MatrixHead>
                  <MatrixHead scope="col" className={right}>Mensal</MatrixHead>
                  <MatrixHead scope="col" className={right}>Anual</MatrixHead>
                  <MatrixHead scope="col" className={right}>Assinantes</MatrixHead>
                  <MatrixHead aria-label="Ações" />
                </MatrixRow>
              </MatrixHeader>
              <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
                <MatrixBody>
                  {rows.map((p) => (
                    <PlanRow
                      key={p.id}
                      plan={p}
                      draggable={canReorder}
                      onOpen={() => navigate(`/superadmin/plans/${p.id}`)}
                      actions={
                        <Dropdown
                          align="end"
                          trigger={(tp) => (
                            <Button variant="ghost" aria-label="Ações" {...tp} size="icon">
                              <Icon name="more_vert" size={16} />
                            </Button>
                          )}
                          items={[
                            { label: perms.canBilling ? 'Editar' : 'Abrir', onClick: () => navigate(`/superadmin/plans/${p.id}`) },
                            { label: 'Duplicar', onClick: () => setDup(p), hidden: !perms.canBilling },
                            {
                              label: 'Arquivar',
                              hidden: !perms.canBilling || (!p.isActive && !p.isPublic),
                              onClick: async () => {
                                if (await confirm({ title: `Arquivar o plano ${p.name}?`, message: 'O plano deixa de ser oferecido; os assinantes atuais são mantidos.', confirmLabel: 'Arquivar' })) archive.mutate(p);
                              },
                            },
                            {
                              label: 'Excluir',
                              danger: true,
                              hidden: !perms.canBilling,
                              onClick: async () => {
                                if (p.everSubscribed) {
                                  if (await confirm({ title: 'Este plano possui assinaturas', message: 'Planos com assinaturas não podem ser excluídos. Deseja arquivá-lo?', confirmLabel: 'Arquivar' })) archive.mutate(p);
                                  return;
                                }
                                if (await confirm({ title: `Excluir o plano ${p.name}?`, message: 'Esta ação não pode ser desfeita.', confirmLabel: 'Excluir', danger: true })) remove.mutate(p);
                              },
                            },
                          ]}
                        />
                      }
                    />
                  ))}
                </MatrixBody>
              </SortableContext>
            </TableSurface>
          </DndContext>
        </SurfaceCard>
      )}
      {preview && <PreviewModal plans={(q.data ?? []).filter((p) => p.isActive && p.isPublic)} onClose={() => setPreview(false)} />}
      {dup && <DuplicateModal plan={dup} onClose={() => setDup(null)} onDone={(id) => navigate(`/superadmin/plans/${id}`)} />}
    </>
  );
}

function PlanRow({ plan: p, draggable, onOpen, actions }: { plan: PlanAdmin; draggable: boolean; onOpen: () => void; actions: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: p.id, disabled: !draggable });
  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition };
  const m = p.prices.find((x) => x.cycle === 'MONTHLY');
  const y = p.prices.find((x) => x.cycle === 'YEARLY');
  const ai = annualInfo(m ? effectivePlanPromo(m) ?? m.value : undefined, y ? effectivePlanPromo(y) ?? y.value : undefined);
  return (
    <MatrixRow ref={setNodeRef} style={style}>
      <MatrixCell>
        {draggable ? (
          <Button variant="ghost" className="cursor-grab active:cursor-grabbing" aria-label={`Arrastar ${p.name}`} {...attributes} {...listeners} size="icon-sm">
            <Icon name="drag_indicator" size={16} />
          </Button>
        ) : (
          <span className="muted">{p.sortOrder + 1}</span>
        )}
      </MatrixCell>
      <MatrixCell>
        <Button variant="link" onClick={onOpen} className="text-left whitespace-normal">
          {p.name}
        </Button>
        {p.highlightTag && <span className={sub}>{p.highlightTag}</span>}
      </MatrixCell>
      <MatrixCell><Badge tone={p.isActive ? 'success' : 'neutral'}>{!p.isActive ? 'Arquivado' : p.isPublic ? 'Vendendo' : 'Interno'}</Badge></MatrixCell>
      <MatrixCell className={right}>{m ? money(effectivePlanPromo(m) ?? m.value) : '—'}</MatrixCell>
      <MatrixCell className={right}>
        {y ? money(effectivePlanPromo(y) ?? y.value) : '—'}
        {y && Number(y.value) > 0 && <span className={sub}>equivale a {money(ai.perMonth)}/mês</span>}
      </MatrixCell>
      <MatrixCell className={right}>{p.subscribers}</MatrixCell>
      <MatrixCell>{actions}</MatrixCell>
    </MatrixRow>
  );
}

function PreviewModal({ plans, onClose }: { plans: PlanAdmin[]; onClose: () => void }) {
  const [cycle, setCycle] = useState<Cycle>('MONTHLY');
  return (
    <Modal open onClose={onClose} title="Pré-visualização — Escolha o seu plano" width={1100}>
      <div className="stack-sm">
        <Segmented<Cycle> ariaLabel="Ciclo de cobrança" value={cycle} onChange={setCycle} options={CYCLE_OPTIONS as { value: Cycle; label: string }[]} />
        {plans.length === 0 ? <p className="muted">Nenhum plano ativo e público.</p> : <PlanCards plans={plans.map((p) => toCardData(p))} cycle={cycle} renderAction={() => <Button block variant="default" disabled>Contratar</Button>} />}
      </div>
    </Modal>
  );
}

function DuplicateModal({ plan, onClose, onDone }: { plan: PlanAdmin; onClose: () => void; onDone: (id: string) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState(`${plan.name} (cópia)`.slice(0, 60));
  const valid = name.trim().length >= 2;
  const m = useMutation({
    mutationFn: () => api.post<PlanAdmin>(`/superadmin/plans/${plan.id}/duplicate`, { name }),
    onMutate: () => toast.loading('Duplicando plano…'),
    onSuccess: (p, _v, id) => {
      toast.success('Plano duplicado.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'plans'] });
      onClose();
      onDone(p.id);
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <ActionModal open onClose={onClose} title={`Duplicar ${plan.name}`} risk="info" confirmLabel="Duplicar" loading={m.isPending} disabled={!valid} onConfirm={() => m.mutate()}>
      <Field label="Nome" required>
        <TextInput aria-label="Nome" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </Field>
    </ActionModal>
  );
}
