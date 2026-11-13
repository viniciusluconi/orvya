import { ActivityBulkScope, useActivitySelection } from '@/modules/activities/ActivityBulk';
import { ActivityResult } from '@/modules/activities/ActivityResult';
import { Checkbox } from '@orvya/ui';
import './kanban.css';
import { Card as ActivityCard } from '@orvya/ui/shadcn/card';
import { Tooltip } from '@orvya/ui';
import { Pagination, TabPanel } from '@orvya/ui';
import { TYPE_TEXT_COLOR } from '@/lib/activityAppearance';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ACTIVITY_TYPE_LABEL, ACTIVITY_TYPES, formatCnj, type ActivityType } from '@orvya/shared';
import {
  Icon,
  Button,
  Counter,
  Badge,
  EmptyState,
  FilterButton,
  FilterChips,
  SearchField,
  Tabs,
  Dropdown,
  IconButton,
  PageHeader,
  Skeleton,
  useConfirm,
  useToast,
  type FilterGroup,
} from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { completeActivity, useCompletionPrompt } from '@/modules/activities/ActivityCompletion';
import { api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { useDebounced } from '@/lib/useDebounced';
import { useMembers } from '@/lib/lookups';
import { TYPE_COLOR, invalidateActivities, useBoards, whenLabel, type Activity, type KanbanBoard, type KanbanColumn, type Page } from '@/modules/activities/api';
import { ResponsibleAvatar } from '@/modules/activities/ResponsibleAvatar';
import { BoardModal } from './BoardModal';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';

import { AddActionButton } from '@/components/AddButton';
/** Botões quadrados da barra de ações do CRM. */
const toolbarButton = 'size-[var(--size-icon-button)] p-0';
/** Linha de informação do cartão (processo/consulta). */
/** Situação no topo do cartão: pílula compacta em negrito, com a cor de cada situação. */
const cardStatus = 'h-5 rounded-full px-2.5 font-normal';
const cardMatter = 'flex w-full min-w-0 items-start gap-2 text-xs leading-4 text-muted-foreground [&>[data-symbol]]:mt-0 [&>span]:min-w-0 [&>span]:[overflow-wrap:anywhere]';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SP = 3 * 3600 * 1000;
const todaySp = () => new Date(Date.now() - SP).toISOString().slice(0, 10);
type Period = 'MONTH' | 'WEEK' | 'ALL';

interface Filters {
  from?: string;
  to?: string;
  responsibleIds?: string;
  types?: string;
  q?: string;
}

export default function KanbanPage() {
  const me = useMe();
  const perms = usePerms();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const askCompletion = useCompletionPrompt();
  const quickAdd = useQuickAdd();
  const { members, name } = useMembers();
  const boards = useBoards();
  const [params, setParams] = useSearchParams();
  const board = boards.data?.find((b) => b.id === params.get('board')) ?? boards.data?.[0];
  const [modal, setModal] = useState<null | { board?: KanbanBoard }>(null);
  const [period, setPeriod] = useState<Period>('ALL');
  const [month, setMonth] = useState(todaySp().slice(0, 7));
  const [people, setPeople] = useState<string[]>([]);
  const [types, setTypes] = useState<ActivityType[]>([...ACTIVITY_TYPES]);

  const [q, setQ] = useState('');
  const [active, setActive] = useState<Activity | null>(null);
  const [moving, setMoving] = useState(false);
  const search = useDebounced(q.trim());
  const writable = !perms.readOnly;
  const canAdd = writable && ACTIVITY_TYPES.some((type) => perms.canCreateActivity(type));
  const selectBoard = (id: string) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    next.set('board', id);
    next.delete('activity');
    return next;
  });
  const hasFilters = period !== 'ALL' || people.length > 0 || types.length < ACTIVITY_TYPES.length || !!q;
  const clearFilters = () => { setPeriod('ALL'); setPeople([]); setTypes([...ACTIVITY_TYPES]);  setQ(''); };
  // Filtros do quadro num só botão: sem tipo marcado valem todos, e "Todo o período" é o padrão.
  const filterGroups: FilterGroup[] = [
    { key: 'people', title: 'Responsáveis', multiple: true, options: members.filter((x) => x.status === 'ACTIVE').map((x) => ({ value: x.userId, label: x.userId === me.user.id ? `${x.name} (eu)` : x.name })) },
    { key: 'period', title: 'Período', options: [{ value: '', label: 'Todo o período' }, { value: 'WEEK', label: 'Esta semana' }, { value: 'MONTH', label: 'Este mês' }] },
    { key: 'types', title: 'Tipos', multiple: true, options: ACTIVITY_TYPES.map((t) => ({ value: t, label: ACTIVITY_TYPE_LABEL[t] })) },
  ];
  const filterValue = { people: people.join(','), period: period === 'ALL' ? '' : period, types: types.length < ACTIVITY_TYPES.length ? types.join(',') : '' };
  const applyFilters = (next: Record<string, string>) => {
    const nextPeriod = (next.period || 'ALL') as Period;
    // Ao escolher "Este mês", o quadro abre no mês atual; quem já navegava pelos meses continua no mês escolhido.
    if (nextPeriod === 'MONTH' && period !== 'MONTH') setMonth(todaySp().slice(0, 7));
    setPeriod(nextPeriod);
    setPeople(next.people ? next.people.split(',') : []);
    const chosen = (next.types ? next.types.split(',') : []) as ActivityType[];
    setTypes(chosen.length ? chosen : [...ACTIVITY_TYPES]);
  };

  const range = useMemo(() => {
    if (period === 'ALL') return {};
    if (period === 'WEEK') {
      const t = todaySp();
      const d = new Date(`${t}T00:00:00Z`);
      const from = new Date(d.getTime() - d.getUTCDay() * 86400000).toISOString().slice(0, 10);
      return { from, to: new Date(new Date(`${from}T00:00:00Z`).getTime() + 6 * 86400000).toISOString().slice(0, 10) };
    }
    const [y, m] = month.split('-').map(Number);
    return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  }, [period, month]);

  const filters: Filters = {
    ...range,
    responsibleIds: people.length ? people.join(',') : undefined,
    types: types.length < 4 ? types.join(',') : undefined,
    q: search || undefined,
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  // Página visível de cada coluna: a posição do cartão solto soma o deslocamento da página.
  const visible = useRef(new Map<string, VisibleCards>());
  const [bulkCards, setBulkCards] = useState<Map<string, Activity[]>>(() => new Map());
  const cardsOf = (colId: string) => visible.current.get(colId) ?? { offset: 0, items: [] };

  const onDragStart = (e: DragStartEvent) => setActive((e.active.data.current?.activity as Activity) ?? null);
  const onDragEnd = async (e: DragEndEvent) => {
    setActive(null);
    const a = e.active.data.current?.activity as Activity | undefined;
    const over = e.over;
    if (!a || !over || !board || !writable || moving) return;
    let columnId: string;
    let position: number;
    if (over.data.current?.type === 'column') {
      columnId = String(over.id);
      const cards = cardsOf(columnId);
      position = cards.offset + cards.items.filter((c) => c.id !== a.id).length;
    } else {
      columnId = over.data.current?.columnId as string;
      const cards = cardsOf(columnId);
      const list = cards.items.filter((c) => c.id !== a.id);
      position = cards.offset + Math.max(0, list.findIndex((c) => c.id === over.id));
    }
    if (!columnId) return;
    if (columnId === a.kanbanColumnId && over.id === a.id) return;
    // Soltar numa coluna que conclui pede o resultado antes; cancelar devolve o cartão à origem.
    const completing = a.status !== 'DONE' && board.columns.find((c) => c.id === columnId)?.mapsToStatus === 'DONE';
    const input = completing ? await askCompletion(a, input => completeActivity(a.id, input)) : null;
    if (completing && !input) return;
    setMoving(true);
    // Arrastar é instantâneo; só a conclusão (com resultado e documentos) mostra o "processando".
    const toastId = input ? toast.loading('Concluindo atividade…') : undefined;
    try {
      await api.post(`/kanban/cards/${a.id}/move`, { columnId, position });
      toast.success(input ? 'Atividade concluída e movida.' : 'Atividade movida.', { id: toastId });
    } catch (err) {
      toast.error(input ? `A atividade foi concluída, mas não foi movida. ${errorMessage(err)}` : errorMessage(err), { id: toastId });
    } finally {
      invalidateActivities(qc);
      setMoving(false);
    }
  };

  const removeBoard = async () => {
    if (!board || board.isDefault) return;
    const ok = await confirm({ title: `Excluir o quadro "${board.name}"?`, message: 'As atividades não serão excluídas, apenas deixarão de aparecer neste quadro.', confirmLabel: 'Excluir mesmo assim', danger: true });
    if (!ok) return;
    const toastId = toast.loading('Excluindo quadro…');
    try {
      await api.del(`/kanban/boards/${board.id}`);
      toast.success('O quadro foi excluído.', { id: toastId });
      setParams({});
      qc.invalidateQueries({ queryKey: ['kanban-boards'] });
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    }
  };

  const firstCol = board?.columns[0];
  const addActivity = (t: ActivityType, col?: KanbanColumn) => quickAdd(t, { kanbanBoardId: board?.id, kanbanColumnId: (col ?? firstCol)?.id });
  const [y, m] = month.split('-').map(Number);
  const shiftMonth = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(d.toISOString().slice(0, 7));
  };

  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-4">
            CRM
            <Dropdown
              trigger={(tp) => (
                <Button variant="outline" className="hidden" iconRight={<Icon name="keyboard_arrow_down" />} {...tp}>
                  {board?.isDefault ? "CRM padrão" : board?.name ?? 'Quadro'}
                </Button>
              )}
              items={[
                ...(boards.data ?? []).map((b) => ({ label: b.isDefault ? "CRM padrão" : b.name, icon: b.id === board?.id ? <Icon name="check" /> : undefined, onClick: () => selectBoard(b.id) })),
                { separator: true },
                { label: 'Novo quadro CRM', disabled: !writable, icon: <Icon name="add" />, onClick: () => setModal({}) },
              ]}
            />
          </span>
        }
        actions={
          <div className="row">
            <Dropdown
              align="end"
              trigger={(tp) => (
                <Button variant="outline" size="icon-sm" className={toolbarButton} aria-label="Opções do quadro CRM" title="Opções do quadro CRM" {...tp}>
                  <Icon name="more_vert" />
                </Button>
              )}
              items={[
                { label: 'Editar quadro CRM', disabled: !writable || !board || board.isDefault, onClick: () => board && setModal({ board }) },
                { label: 'Excluir quadro CRM', disabled: !writable || !board || board.isDefault || !perms.can('admin.access'), onClick: removeBoard },
              ]}
            />
            <Dropdown
              align="end"
              trigger={(tp) => (
                <AddActionButton text="Adicionar atividade" disabled={!board || !canAdd} {...tp} />
              )}
              items={[
                ...ACTIVITY_TYPES.map((t) => ({ label: ACTIVITY_TYPE_LABEL[t], onClick: () => addActivity(t), hidden: !writable || !perms.canCreateActivity(t) })),
                { separator: true },
                { label: 'Novo quadro CRM', disabled: !writable, onClick: () => setModal({}) },
              ]}
            />
          </div>
        }
      />

      <div className="page-toolbar mb-4">
        <FilterButton title="Filtros do CRM" groups={filterGroups} value={filterValue} onApply={applyFilters} />
        {period === 'MONTH' && (
          <span className="inline-flex h-[var(--control-h-md)] items-center gap-0.5 rounded-md border border-input px-0.5">
            <IconButton label="Mês anterior" variant="ghost" onClick={() => shiftMonth(-1)} size="icon-sm">
              <Icon name="chevron_left" />
            </IconButton>
            <span className="min-w-[var(--size-icon-button)] text-center text-sm font-normal">{MONTHS[m - 1]}/{y}</span>
            <IconButton label="Próximo mês" variant="ghost" onClick={() => shiftMonth(1)} size="icon-sm">
              <Icon name="chevron_right" />
            </IconButton>
          </span>
        )}
        <SearchField inputLabel="Pesquisar cartões" value={q} onChange={(value) => setQ(value)} onClear={() => setQ('')} />
        {hasFilters && <Button variant="link" icon={<Icon name="filter_alt_off" />} onClick={clearFilters} className="text-left whitespace-normal">Limpar filtros</Button>}
      </div>
      <FilterChips className="-mt-2 mb-4" groups={filterGroups} value={filterValue} onRemove={(key) => applyFilters({ ...filterValue, [key]: '' })} />

      {!!boards.data?.length && (
        <div className="flex flex-col items-stretch gap-0 border-b border-border md:flex-row md:items-center md:gap-3 [&>button]:shrink-0 [&>button]:self-start [&>button]:max-md:mb-2 md:[&>button]:self-auto">
          <div className="min-w-0 flex-1 overflow-x-auto pt-1 [&_[data-slot=tabs-list]]:border-b-0">
            <Tabs idPrefix="tabs-kanbanpage-1" small ariaLabel="Quadros CRM" value={board?.id ?? ''} onChange={selectBoard} items={boards.data.map((b) => ({ key: b.id, label: b.name }))} />
          </div>
          {writable && <Button variant="link" size="sm" icon={<Icon name="add" />} onClick={() => setModal({})} className="text-left whitespace-normal">Novo quadro CRM</Button>}
        </div>
      )}
      <TabPanel idPrefix="tabs-kanbanpage-1" value={board?.id ?? ''}>
      {boards.isError ? <ErrorCard error={boards.error} onRetry={() => boards.refetch()} /> : boards.isLoading ? (
        <Skeleton height={300} />
      ) : !board ? (
        <EmptyState illustration="kanban" title="Organize seu primeiro quadro CRM" description="Crie etapas para acompanhar as atividades da equipe." action={writable ? <Button onClick={() => setModal({})}>Novo quadro CRM</Button> : undefined} />
      ) : (
        <ActivityBulkScope key={JSON.stringify([board.id, filters])} items={board.columns.flatMap(column => bulkCards.get(column.id) ?? [])}>
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActive(null)}>
          <div className="overflow-x-auto rounded-b-md bg-muted" role="region" aria-label={`Etapas do quadro ${board.name}`} tabIndex={0} aria-busy={moving}>
            <div data-crm-board className="grid min-h-[calc(var(--size-kanban-col-w)*1.5)] min-w-full grid-cols-[minmax(0,1fr)] items-stretch gap-0 bg-background p-0 md:auto-cols-[var(--size-kanban-col-w)] md:grid-flow-col md:grid-cols-none">
              {board.columns.map((col) => (
                <Column key={col.id} board={board} col={col} filters={filters} canAdd={canAdd} writable={writable} moving={moving} onAdd={(type) => addActivity(type, col)} onEdit={() => setModal({ board })} onVisible={(cards) => { visible.current.set(col.id, cards); setBulkCards(previous => { if (JSON.stringify(previous.get(col.id) ?? []) === JSON.stringify(cards.items)) return previous; const next = new Map(previous); next.set(col.id, cards.items); return next; }); }} name={name} meId={me.user.id} hasFilters={hasFilters} />
              ))}
            </div>
          </div>
          <p className="mt-3 mb-0 flex items-center gap-1 text-sm text-muted-foreground"><Icon name="drag_indicator" size="sm" /> Arraste os cartões entre etapas. Pelo teclado, selecione o cartão e pressione Espaço para movê-lo com as setas.</p>
          <DragOverlay>{active ? <Card a={active} name={name} meId={me.user.id} overlay /> : null}</DragOverlay>
        </DndContext>
        </ActivityBulkScope>
      )}
      </TabPanel>
      {modal && (
        <BoardModal
          board={modal.board}
          onClose={() => setModal(null)}
          onSaved={(b) => {
            qc.invalidateQueries({ queryKey: ['kanban-boards'] });
            selectBoard(b.id);
            setModal(null);
          }}
        />
      )}
    </>
  );
}

type VisibleCards = { offset: number; items: Activity[] };

function Column({ board, col, filters, canAdd, writable, moving, onAdd, onEdit, onVisible, name, meId, hasFilters }: {
  board: KanbanBoard; col: KanbanColumn; filters: Filters; canAdd: boolean; writable: boolean; moving: boolean;
  onAdd: (type: ActivityType) => void; onEdit: () => void; onVisible: (cards: VisibleCards) => void; name: (id: string) => string; meId: string;
  hasFilters: boolean;
}) {
  const perms = usePerms();
  const { query: q, rows: items, pagination } = usePagedQuery({
    queryKey: ['kanban-cards', board.id, col.id, filters],
    paginationKey: `kanban-${col.id}`,
    queryFn: (page, signal) => api.get<Page<Activity>>(`/kanban/boards/${board.id}/columns/${col.id}/cards`, { ...filters, ...page }, { signal }),
  });
  const total = q.data?.total;
  // Corpo em bloco: o efeito não pode devolver o retorno de onVisible (o React o chamaria como limpeza).
  useEffect(() => {
    onVisible({ offset: (pagination.page - 1) * pagination.pageSize, items });
  });
  const { setNodeRef, isOver } = useDroppable({ id: col.id, data: { type: 'column' }, disabled: !writable || moving });
  const addMenu = (
    <Dropdown
      trigger={(tp) => <Button variant="outline" className="hidden" block size="sm" disabled={!canAdd} icon={<Icon name="add" />} iconRight={<Icon name="keyboard_arrow_down" />} aria-label={`Nova atividade em ${col.name}`} {...tp}>Nova atividade</Button>}
      items={ACTIVITY_TYPES.map((type) => ({ label: ACTIVITY_TYPE_LABEL[type], hidden: !perms.canCreateActivity(type), onClick: () => onAdd(type) }))}
    />
  );
  return (
    <section className={cn('flex min-w-0 flex-col gap-2 rounded-md p-[var(--space-control)] transition-colors', isOver && 'bg-accent outline-[length:var(--space-1)] -outline-offset-4 outline-primary')} aria-label={`Coluna ${col.name}`}>
      <header className="flex min-h-[var(--control-h-md)] items-center gap-2 px-3 [&>span]:shrink-0">
        <Tooltip content={col.name}><h2 className="m-0 min-w-0 flex-1 overflow-hidden text-sm font-normal! text-ellipsis whitespace-normal text-muted-foreground md:whitespace-nowrap">{col.name}</h2></Tooltip>
        {total !== undefined ? <Counter value={total} /> : <span className="muted">—</span>}
        <Dropdown
          align="end"
          trigger={(tp) => <IconButton variant="ghost" label={`Opções da coluna ${col.name}`} {...tp} size="icon-sm"><Icon name="more_vert" /></IconButton>}
          items={[
            { label: 'Nova atividade', disabled: !canAdd, onClick: () => onAdd(ACTIVITY_TYPES.find((type) => perms.canCreateActivity(type))!) },
            { label: 'Editar etapas do quadro', disabled: !writable || board.isDefault, onClick: onEdit },
            { separator: true },
            { label: col.mapsToStatus === 'DONE' ? 'Conclui as atividades' : 'Mantém as atividades em aberto', disabled: true },
          ]}
        />
      </header>
      {canAdd && addMenu}
      <div ref={setNodeRef} className="flex min-h-[var(--size-table-row-h)] flex-1 flex-col gap-2" aria-busy={q.isFetching}>
        <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
          {q.isError && <ErrorCard error={q.error} onRetry={() => q.refetch()} />}
          {q.isLoading && <Skeleton height={120} count={2} />}
          {items.map((a) => <SortableCard key={a.id} a={a} columnId={col.id} name={name} meId={meId} disabled={!writable || moving || !a.permissions?.canEdit} />)}
        </SortableContext>
        {!q.isLoading && !q.isError && !items.length && (
          <EmptyState compact hideIllustration title={hasFilters ? 'Nenhuma atividade com estes filtros.' : 'Nenhuma atividade nesta etapa.'} description={writable ? `Arraste um cartão para cá${canAdd ? ' ou adicione uma atividade.' : '.'}` : undefined} />
        )}
        <Pagination {...pagination} className="justify-center [&>[role=status]]:basis-full [&>[role=status]]:text-center" />
      </div>
    </section>
  );
}

function SortableCard(props: { a: Activity; columnId: string; name: (id: string) => string; meId: string; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.a.id, disabled: props.disabled, data: { type: 'card', columnId: props.columnId, activity: props.a } });
  return (
    // O card inteiro arrasta (fora dos controles; o título também arrasta). Pelo teclado: foco no card + Espaço.
    <div ref={setNodeRef} {...(!props.disabled ? { ...attributes, role: 'group', 'aria-roledescription': 'cartão arrastável' } : {})} aria-label={!props.disabled ? `Mover atividade ${props.a.title}` : undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/30', isDragging && 'rounded-md opacity-40 outline-2 outline-dashed outline-[var(--input)]')}
      onPointerDown={(event) => {
        const control = (event.target as Element).closest('button, a, input');
        if (!control || control.hasAttribute('data-card-title')) listeners?.onPointerDown?.(event);
      }}
      onKeyDown={(event) => { if (event.target === event.currentTarget) listeners?.onKeyDown?.(event); }}>
      <Card {...props} />
    </div>
  );
}

function Card({ a, name, meId, overlay }: { a: Activity; name: (id: string) => string; meId: string; overlay?: boolean }) {
  const [params, setParams] = useSearchParams();
  const quickAdd = useQuickAdd();
  const perms = usePerms();
  const selection = useActivitySelection();
  const done = a.status !== 'OPEN';
  const open = () => {
    const next = new URLSearchParams(params);
    next.set('activity', a.id);
    setParams(next);
  };
  const context = { matterId: a.matter?.id, matterLabel: a.matter?.title, consultationId: a.consultation?.id, consultationLabel: a.consultation?.subject };
  return (
    <article><ActivityCard className={cn("cursor-grab gap-0 overflow-hidden py-0", overlay && "cursor-grabbing")} style={{ ['--type-color' as string]: TYPE_COLOR[a.type], ['--type-text' as string]: TYPE_TEXT_COLOR[a.type] } as CSSProperties}>
      <div data-crm-card-body className="flex flex-col items-start gap-1.5 px-4 pt-3 pb-3">
        {/* Situação só quando houver (atrasada, concluída ou cancelada). */}
        {(a.overdue || a.status !== 'OPEN') && <div className="flex flex-wrap items-center gap-2">
          {a.overdue && <Badge tone="danger" className={cardStatus}>Atrasada</Badge>}
          {a.status === 'DONE' && <Badge tone="success" className={cardStatus}>Concluída</Badge>}
          {a.status === 'CANCELED' && <Badge tone="neutral" className={cardStatus}>Cancelada</Badge>}
        </div>}
        {/* Checkbox na primeira linha do título; as linhas seguintes do título alinham com o texto. */}
        <div className="mb-1 flex w-full min-w-0 items-start gap-2">
          {selection && !overlay && <Checkbox className="mt-0.5 [&_[role=checkbox]]:text-foreground" aria-label={`Selecionar ${a.title}`} checked={selection.isSelected(a.id)} onCheckedChange={checked => selection.toggle(a.id, checked === true)} />}
          <ShadButton variant="link" data-card-title className={cn("h-auto min-w-0 flex-1 shrink justify-start px-0 py-0 text-left text-sm leading-[1.4] font-semibold whitespace-normal text-foreground no-underline [overflow-wrap:anywhere] hover:text-primary-text hover:no-underline", a.overdue && "text-destructive hover:text-destructive", done && "line-through")} onClick={open}>{a.title}</ShadButton>
        </div>
        {a.matter && <div className={cn(cardMatter, a.overdue && 'text-destructive')}><Icon name="group" size="xs" aria-label="Partes" /><span>{a.matter.title}</span></div>}
        {a.matter?.cnjNumber && <div className={cn(cardMatter, 'tabular-nums', a.overdue && 'text-destructive')}><Icon name="folder_open" size="xs" aria-label="Número do processo" /><span>{formatCnj(a.matter.cnjNumber)}</span></div>}
        {!a.matter && a.consultation && <div className={cn(cardMatter, a.overdue && 'text-destructive')}><Icon name="forum" size="xs" /><span>{a.consultation.subject}</span></div>}
        <div className={cn(cardMatter, a.overdue && 'font-normal text-destructive')}><Icon name="calendar_today" size="xs" /><span>{whenLabel(a) || 'Sem data definida'}</span></div>
      </div>
      <footer className="flex items-center gap-1 border-t border-border px-3 py-1 [&_button]:size-[var(--control-h-sm)] [&_button]:text-foreground">
        <ResponsibleAvatar size="sm" activity={a} name={name} meId={meId} />
        <span className="spacer" />
        {a.commentCount > 0 && <span className="inline-flex items-center gap-0.5 text-sm text-muted-foreground" aria-label={`${a.commentCount} comentário(s)`}><Icon name="comment" size="xs" />{a.commentCount}</span>}
        {!perms.readOnly && a.permissions?.canEdit && perms.canCreateActivity('TASK') && <IconButton variant="ghost" label={`Adicionar subtarefa em ${a.title}`} onClick={() => quickAdd('TASK', { ...context, parentActivityId: a.id })} size="icon-sm"><Icon name="add_task" /></IconButton>}
        {!perms.readOnly && a.matter && <IconButton variant="ghost" label={`Gerar documento para ${a.matter.title}`} onClick={() => quickAdd('DOCUMENT_STANDARD', context)} size="icon-sm"><Icon name="description" /></IconButton>}
        <IconButton variant="ghost" label={`Abrir detalhes de ${a.title}`} onClick={open} size="icon-sm"><Icon name="open_in_new" /></IconButton>
      </footer>
      <ActivityResult activity={a} className="px-4 pb-3" />
    </ActivityCard></article>
  );
}
