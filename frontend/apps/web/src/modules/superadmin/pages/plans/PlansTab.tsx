import { effectivePlanPromo } from '@orvya/shared';
import { DragHandle, FormModal, SearchBox, type FilterGroup, type MenuItem } from '@orvya/ui';
import { LayersIcon } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { useEffect, useState, type CSSProperties } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Modal,
  Segmented,
  Skeleton,
  TextInput,
  Toolbar,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { api, ApiError, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import { PlanCards, toCardData, type Cycle } from '@/modules/plan/PlanCards';
import { ErrorCard, useQueryFilters, useSaPerms } from '../../ui';
import { annualInfo, type PlanAdmin } from '../../billing/shared';
import { CYCLE_OPTIONS } from '../../format';
import { EntityCard, ENTITY_CARD_GRID, FilterSectionLayout } from '../../kit';

// Planos — doc 05 §4.5.

const DEFAULTS = { active: '', public: '', q: '' };
/** A situação (`active` e `public`) fica no menu lateral, não nos filtros: "Limpar filtros" a mantém. */
const KEEP = ['active', 'public'];
const SITUATIONS = [
  { value: 'SELLING', label: 'Vendendo', filter: { active: 'true', public: 'true' } },
  { value: 'INTERNAL', label: 'Interno', filter: { active: 'true', public: 'false' } },
  { value: 'ARCHIVED', label: 'Arquivado', filter: { active: 'false', public: null } },
];
const SITUATION_GROUP: FilterGroup = {
  key: 'situation',
  title: 'Situação',
  allLabel: 'Todas as situações',
  options: SITUATIONS,
};

/**
 * Planos à venda, internos e arquivados (separados por situação no menu lateral), em cartões na ordem de venda
 * (arrastáveis); o cartão abre a gaveta do plano.
 */
export function PlansTab({
  onOpen,
  preview,
  onPreviewClose,
}: {
  onOpen: (id: string) => void;
  preview: boolean;
  onPreviewClose: () => void;
}) {
  const f = useQueryFilters(DEFAULTS, KEEP);
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const query = {
    active: f.values.active || undefined,
    public: f.values.public || undefined,
    q: f.values.q || undefined,
  };
  const q = useQuery({
    queryKey: ['sa', 'plans', 'list', query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PlanAdmin[]>('/superadmin/plans', query, { signal }),
  });
  const [rows, setRows] = useState<PlanAdmin[]>([]);
  const [dup, setDup] = useState<PlanAdmin | null>(null);
  useEffect(() => setRows(q.data ?? []), [q.data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['sa', 'plans'] });
  const situation =
    SITUATIONS.find(
      ({ filter }) => filter.active === f.values.active && (filter.public ?? '') === f.values.public,
    )?.value ?? '';
  // A ordem vale para a lista inteira: só dá para reordenar sem busca e sem situação escolhida (`active` ou `public`).
  const bySituation = !!(f.values.active || f.values.public);
  const canReorder = perms.canBilling && !f.hasFilters && !bySituation;
  const reorderHint = bySituation
    ? f.hasFilters
      ? 'Limpe os filtros e escolha “Todas as situações” para reordenar.'
      : 'Escolha “Todas as situações” para reordenar.'
    : f.hasFilters
      ? 'Limpe os filtros para reordenar.'
      : null;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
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
        if (
          await confirm({
            title: 'Este plano possui assinaturas',
            message:
              'Planos com assinaturas não podem ser excluídos. Deseja arquivá-lo (inativo e não público)?',
            confirmLabel: 'Arquivar',
          })
        )
          archive.mutate(p);
      } else toast.error(errorMessage(e), { id });
    },
  });

  return (
    <>
      <FilterSectionLayout
        group={SITUATION_GROUP}
        value={situation}
        onChange={(next) =>
          f.set(SITUATIONS.find((option) => option.value === next)?.filter ?? { active: null, public: null })
        }
      >
        <Toolbar>
          <SearchBox inputLabel="Buscar plano" value={f.values.q} onCommit={(value) => f.set({ q: value })} />
          {f.hasFilters && (
            <Button variant="link" size="sm" onClick={f.clear}>
              Limpar filtros
            </Button>
          )}
          {perms.canBilling && reorderHint && (
            <span className="text-sm text-muted-foreground">{reorderHint}</span>
          )}
        </Toolbar>
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={q.refetch} />
        ) : q.isLoading ? (
          <div className={ENTITY_CARD_GRID}>
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} height={220} />
            ))}
          </div>
        ) : rows.length === 0 ? (
          f.hasFilters ? (
            <EmptyState
              filtered
              title="Nenhum plano encontrado"
              action={
                <Button variant="outline" onClick={f.clear}>
                  Limpar filtros
                </Button>
              }
            />
          ) : bySituation ? (
            // A situação do menu lateral não é filtro: o vazio diz só que não há plano nela.
            <EmptyState illustration="plans" title="Nenhum plano nesta situação" />
          ) : (
            <EmptyState
              illustration="plans"
              title="Nenhum plano cadastrado"
              action={
                perms.canBilling ? (
                  <AddButton label="Adicionar plano" onClick={() => onOpen('new')} />
                ) : undefined
              }
            />
          )
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={rows.map((r) => r.id)} strategy={rectSortingStrategy}>
              <ul aria-label="Planos da plataforma" className={cn(ENTITY_CARD_GRID, 'm-0 list-none p-0')}>
                {rows.map((p) => (
                  <PlanCard
                    key={p.id}
                    plan={p}
                    draggable={canReorder}
                    onOpen={() => onOpen(p.id)}
                    menu={[
                      { label: perms.canBilling ? 'Editar' : 'Abrir', onClick: () => onOpen(p.id) },
                      { label: 'Duplicar', onClick: () => setDup(p), hidden: !perms.canBilling },
                      {
                        label: 'Arquivar',
                        hidden: !perms.canBilling || (!p.isActive && !p.isPublic),
                        onClick: async () => {
                          if (
                            await confirm({
                              title: `Arquivar o plano ${p.name}?`,
                              message: 'O plano deixa de ser oferecido; os assinantes atuais são mantidos.',
                              confirmLabel: 'Arquivar',
                            })
                          )
                            archive.mutate(p);
                        },
                      },
                      {
                        label: 'Excluir',
                        danger: true,
                        hidden: !perms.canBilling,
                        onClick: async () => {
                          if (p.everSubscribed) {
                            if (
                              await confirm({
                                title: 'Este plano possui assinaturas',
                                message: 'Planos com assinaturas não podem ser excluídos. Deseja arquivá-lo?',
                                confirmLabel: 'Arquivar',
                              })
                            )
                              archive.mutate(p);
                            return;
                          }
                          if (
                            await confirm({
                              title: `Excluir o plano ${p.name}?`,
                              message: 'Esta ação não pode ser desfeita.',
                              confirmLabel: 'Excluir',
                              danger: true,
                            })
                          )
                            remove.mutate(p);
                        },
                      },
                    ]}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        )}
      </FilterSectionLayout>
      {preview && (
        <PreviewModal
          plans={(q.data ?? []).filter((p) => p.isActive && p.isPublic)}
          onClose={() => onPreviewClose()}
        />
      )}
      {dup && <DuplicateModal plan={dup} onClose={() => setDup(null)} onDone={(id) => onOpen(id)} />}
    </>
  );
}

/**
 * Cartão do plano: nome e descrição, situação (e promoção vigente), o preço mensal em destaque com o anual abaixo, e no
 * rodapé assinantes, código e ordem. Com permissão, sem busca e com todas as situações, a alça à esquerda arrasta o
 * cartão para reordenar.
 */
function PlanCard({
  plan: p,
  draggable,
  onOpen,
  menu,
}: {
  plan: PlanAdmin;
  draggable: boolean;
  onOpen: () => void;
  menu: MenuItem[];
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: p.id,
    disabled: !draggable,
  });
  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition };
  const m = p.prices.find((x) => x.cycle === 'MONTHLY');
  const y = p.prices.find((x) => x.cycle === 'YEARLY');
  const monthly = m ? (effectivePlanPromo(m) ?? m.value) : undefined;
  const yearly = y ? (effectivePlanPromo(y) ?? y.value) : undefined;
  const ai = annualInfo(monthly, yearly);
  const promo = (m && effectivePlanPromo(m) !== null) || (y && effectivePlanPromo(y) !== null);
  return (
    <li ref={setNodeRef} style={style} className={cn('min-w-0', isDragging && 'relative z-20 opacity-80')}>
      <EntityCard
        title={p.name}
        icon={<LayersIcon />}
        iconActive={p.isActive}
        description={p.description ?? p.audience ?? undefined}
        onOpen={onOpen}
        menu={menu}
        leading={
          draggable ? <DragHandle label={`Reordenar ${p.name}`} {...attributes} {...listeners} /> : undefined
        }
        status={
          <>
            <Badge tone={p.isActive ? 'success' : 'neutral'}>
              {!p.isActive ? 'Arquivado' : p.isPublic ? 'Vendendo' : 'Interno'}
            </Badge>
            {promo && <Badge tone="info">Em promoção</Badge>}
          </>
        }
        facts={[
          { label: 'Assinantes', value: p.subscribers },
          { label: 'Código', value: <code className="text-xs">{p.code}</code> },
          { label: 'Ordem', value: p.sortOrder + 1 },
        ]}
      >
        <p className="m-0 font-heading text-2xl font-semibold tabular-nums">
          {monthly !== undefined ? money(monthly) : '—'}
          {monthly !== undefined && (
            <span className="ml-1 font-sans text-sm font-normal text-muted-foreground">/mês</span>
          )}
        </p>
        <p className="m-0 mt-1 text-sm text-muted-foreground">
          {yearly !== undefined && Number(yearly) > 0 ? (
            <>
              Anual {money(yearly)} · equivale a {money(ai.perMonth)}/mês
            </>
          ) : (
            'Sem preço anual'
          )}
        </p>
      </EntityCard>
    </li>
  );
}

function PreviewModal({ plans, onClose }: { plans: PlanAdmin[]; onClose: () => void }) {
  const [cycle, setCycle] = useState<Cycle>('MONTHLY');
  return (
    <Modal open onClose={onClose} title="Pré-visualização — Escolha o seu plano" size="full">
      <div className="stack-sm">
        <Segmented<Cycle>
          ariaLabel="Ciclo de cobrança"
          value={cycle}
          onChange={setCycle}
          options={CYCLE_OPTIONS as { value: Cycle; label: string }[]}
        />
        {plans.length === 0 ? (
          <EmptyState compact illustration="plans" title="Nenhum plano ativo e público" />
        ) : (
          <PlanCards
            plans={plans.map((p) => toCardData(p))}
            cycle={cycle}
            renderAction={() => (
              <Button block variant="default" disabled>
                Contratar
              </Button>
            )}
          />
        )}
      </div>
    </Modal>
  );
}

function DuplicateModal({
  plan,
  onClose,
  onDone,
}: {
  plan: PlanAdmin;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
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
    <FormModal
      open
      onClose={onClose}
      title={`Duplicar ${plan.name}`}
      confirmLabel="Duplicar"
      loading={m.isPending}
      disabled={!valid}
      onConfirm={() => m.mutate()}
    >
      <Field label="Nome" required>
        <TextInput aria-label="Nome" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </Field>
    </FormModal>
  );
}
