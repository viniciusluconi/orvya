import { useRecordSelection } from '@/components/BulkTable';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Icon,
  Checkbox,
  RowActionButton,
  Button,
  Dropdown,
  EmptyState,
  Pagination,
  RichTextView,
  useConfirm,
  useToast,
  Badge,
  Select,
  Skeleton,
  RowMenu,
  rowActionsClass,
  type BadgeTone,
  type MenuItem,
} from '@orvya/ui';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@orvya/ui/shadcn/table';
import { cn } from '@orvya/ui/lib/utils';
import { ACTIVITY_STATUS_LABEL, ACTIVITY_TYPE_LABEL, type MovementHearingSuggestion } from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { usePerms } from '@/lib/auth';
import { HearingSuggestionBadges } from '../alerts/HearingSuggestions';
import { instanceLabel, plural } from './types';
import { MovementModal } from './MatterSubFormModal';
import {
  CourtDocumentLinks,
  CourtDocumentsList,
  CourtDocumentsToggle,
  useCourtDocumentsOf,
} from './MovementCourtDocuments';
import type { MatterDetail, Movement } from './types';
import { SectionAction } from '@/components/SectionAction';

interface Page {
  items: Movement[];
  nextCursor: string | null;
  total: number;
}

export type MovementActivityKind = 'DEADLINE' | 'HEARING' | 'TASK';

/** Tempo do realce no andamento aberto pela notificação. */
const FOCUS_MS = 2000;

/**
 * Separa o andamento como os tribunais exibem: nome do movimento (1ª linha em negrito no texto
 * importado), complemento e a linha final "Movimentado por", que vira coluna própria.
 */
export function parseMovement(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const strong = doc.body.querySelector('strong, b')?.textContent?.trim() ?? '';
  doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  doc.querySelectorAll('p, div, li, tr, h1, h2, h3, h4, h5, h6').forEach((el) => el.append('\n'));
  const lines = (doc.body.textContent ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const by = /^movimentado por:\s*(.+)$/i.exec(lines.at(-1) ?? '')?.[1]?.trim() ?? null;
  if (by) lines.pop();
  const titled = !!strong && lines[0] === strong;
  return { title: titled ? lines[0] : '', body: (titled ? lines.slice(1) : lines).join('\n'), by };
}

/**
 * Destaque por tipo, com regra fixa sobre o nome do movimento (como o filtro "De decisão" do eproc e os
 * realces do Projudi): audiências, intimações e prazos, e decisões. O complemento não entra na regra.
 */
/** Selo de cada tipo, no Badge do design system: o que corre prazo em âmbar, decisões em azul e audiências em cinza. */
const MOVEMENT_KINDS: { label: string; test: RegExp; skip?: RegExp; tone: BadgeTone }[] = [
  { label: 'Audiência', test: /AUDIENCIA/, tone: 'neutral' },
  { label: 'Intimação', test: /INTIMA|CITACAO|CITAD|NOTIFICA/, tone: 'warning' },
  { label: 'Prazo', test: /PRAZO/, tone: 'warning' },
  {
    label: 'Decisão',
    test: /SENTENCA|DECISAO|DESPACHO|ACORDAO|JULGAD|LIMINAR|TUTELA|HOMOLOG/,
    // "Conclusos para despacho", "remetidos para sentença": os autos só foram ao juiz.
    skip: /CONCLUS|REMETID|REMESSA|AGUARD/,
    tone: 'info',
  },
];
export function movementKind(title: string) {
  const name = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (!name) return null;
  return MOVEMENT_KINDS.find((kind) => kind.test.test(name) && !kind.skip?.test(name)) ?? null;
}

/** Destaca todas as ocorrências da pesquisa no texto. */
function Highlight({ text, term }: { text: string; term: string }) {
  const needle = term.trim().toLocaleLowerCase('pt-BR');
  if (!needle) return <>{text}</>;
  const lower = text.toLocaleLowerCase('pt-BR');
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
    if (at > from) parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="bg-accent text-accent-foreground">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

/**
 * Os tribunais mostram o complemento inteiro; aqui textos muito longos (sentenças, despachos) param em
 * 4 linhas com "Ler mais" para a lista continuar escaneável. Com pesquisa ativa, mostra tudo.
 */
function Expandable({
  children,
  contentKey,
  clamp,
  open: forced,
  className,
}: {
  children: ReactNode;
  contentKey: string;
  clamp: string;
  open?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const expanded = open || !!forced;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded || typeof ResizeObserver === 'undefined') return;
    const check = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, contentKey]);
  return (
    <>
      <div ref={ref} className={cn(className, !expanded && clamp)}>
        {children}
      </div>
      {!forced && (open || overflowing) && (
        <Button
          variant="link"
          size="sm"
          className="mt-1 h-auto p-0"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Ler menos' : 'Ler mais'}
        </Button>
      )}
    </>
  );
}

function MovementText({
  movement,
  parsed,
  query = '',
  lead,
}: {
  movement: Movement;
  parsed: ReturnType<typeof parseMovement>;
  query?: string;
  /** Antes do título, no fluxo do texto (o "+" dos documentos do tribunal). */
  lead?: ReactNode;
}) {
  const term = query.trim();
  // Registro manual sem pesquisa: mantém a formatação do editor.
  if (movement.source === 'MANUAL' && !term)
    return (
      <Expandable contentKey={movement.contentHtml} clamp="max-h-[5.5rem] overflow-hidden">
        <RichTextView html={movement.contentHtml} />
      </Expandable>
    );
  const kind = movementKind(parsed.title);
  return (
    <>
      {!parsed.title && lead}
      {parsed.title && (
        // O selo do tipo (prazo, intimação…) vem no fim do título, no fluxo do texto: acompanha a última linha quando o
        // título quebra (desde 28/11/2026; antes ficava antes do título).
        <p className="m-0 text-sm font-normal [overflow-wrap:anywhere]">
          {lead && (
            // Caixa da altura de uma linha do título, com o "+" no centro dela, subida 1 px: o centro da linha inclui o
            // espaço das descendentes, e o "+" fica no meio das letras (maiúsculas, como vêm os títulos dos tribunais).
            <span className="mr-1 inline-flex h-[1lh] -translate-y-px items-center align-top">{lead}</span>
          )}
          <Highlight text={parsed.title} term={term} />
          {kind && (
            <Badge tone={kind.tone} className="ml-2 align-middle">
              {kind.label}
            </Badge>
          )}
        </p>
      )}
      {parsed.body && (
        <Expandable
          contentKey={parsed.body}
          clamp="line-clamp-4"
          open={!!term}
          // Com o "+" antes do título (12 px + 4 px), a descrição recua o mesmo tanto e começa alinhada ao título.
          className={cn(
            'text-sm whitespace-pre-line',
            parsed.title && 'mt-0.5 text-muted-foreground',
            parsed.title && lead && 'pl-4',
          )}
        >
          <Highlight text={parsed.body} term={term} />
        </Expandable>
      )}
    </>
  );
}

function MovementActions({
  movement,
  onEdit,
  onDelete,
  onCreateActivity,
}: {
  movement: Movement;
  onEdit?: (m: Movement) => void;
  onDelete?: (m: Movement) => void;
  onCreateActivity?: (m: Movement, kind: MovementActivityKind) => void;
}) {
  const perms = usePerms();
  const kinds =
    onCreateActivity && !perms.readOnly
      ? (['DEADLINE', 'HEARING', 'TASK'] as const).filter((kind) => perms.canCreateActivity(kind))
      : [];
  const manage: MenuItem[] = [
    {
      label: 'Editar andamento',
      onClick: () => onEdit?.(movement),
      hidden: !onEdit || perms.readOnly || !movement.permissions?.canEdit,
    },
    {
      label: 'Excluir andamento',
      danger: true,
      onClick: () => onDelete?.(movement),
      hidden: !onDelete || perms.readOnly || !movement.permissions?.canDelete,
    },
  ].filter((item) => !item.hidden);
  return (
    // A regra única das ações de linha (`rowActionsClass`): surgem no hover/foco da linha; no celular e em telas de
    // toque ficam visíveis. Com um menu aberto, continuam visíveis para o menu não perder a âncora.
    <div
      className={cn(
        rowActionsClass,
        'flex items-center justify-end gap-0.5',
        'has-[[aria-haspopup=menu][aria-expanded=true]]:pointer-events-auto has-[[aria-haspopup=menu][aria-expanded=true]]:translate-x-0 has-[[aria-haspopup=menu][aria-expanded=true]]:opacity-100',
      )}
    >
      {kinds.length > 0 && (
        <Dropdown
          align="end"
          trigger={(p) => (
            <RowActionButton label="Criar atividade a partir do andamento" size="icon-sm" {...p}>
              <Icon name="list-plus" />
            </RowActionButton>
          )}
          items={kinds.map((kind) => ({
            label: `Criar ${ACTIVITY_TYPE_LABEL[kind].toLowerCase()}`,
            onClick: () => onCreateActivity!(movement, kind),
          }))}
        />
      )}
      {manage.length > 0 && <RowMenu label="Mais ações do andamento" items={manage} />}
    </div>
  );
}

/**
 * Única visualização de andamentos do app, no formato das consultas processuais dos tribunais
 * (e-SAJ, eproc, Projudi): tabela do mais recente para o mais antigo com Evento | Data | Movimento |
 * Movimentado por. Em espaços estreitos a data e o evento sobem para a célula do movimento. A coluna
 * Evento só aparece quando algum andamento da lista tem número (PJe e e-SAJ não numeram os eventos).
 */
export function MovementList({
  items,
  caption,
  query,
  showMatter,
  instanceOf,
  onEdit,
  onDelete,
  onCreateActivity,
  onBulkComplete,
  selectionScope,
  selectable = true,
  focusedId,
  rowExtra,
  matterId,
}: {
  items: Movement[];
  caption: string;
  /**
   * Processo dos andamentos (aba Andamentos e Visão geral): com ele, os documentos do tribunal já vêm listados, sem o
   * "+". Sem ele (Histórico geral, vários processos), cada andamento abre a sua lista pelo "+".
   */
  matterId?: string;
  focusedId?: string;
  rowExtra?: (m: Movement) => ReactNode;
  onBulkComplete?: () => unknown;
  selectionScope?: unknown;
  /** Mostra as caixas de seleção e a exclusão em lote. */
  selectable?: boolean;
  query?: string;
  showMatter?: boolean;
  instanceOf?: (m: Movement) => string | null;
  onEdit?: (m: Movement) => void;
  onDelete?: (m: Movement) => void;
  onCreateActivity?: (m: Movement, kind: MovementActivityKind) => void;
}) {
  const hasActions = !!(onEdit || onDelete || onCreateActivity);
  const perms = usePerms();
  const canBulkDelete = selectable && !!onDelete && !perms.readOnly;
  const selection = useRecordSelection({
    rows: items,
    rowKey: (row) => row.id,
    scope: selectionScope,
    onComplete: onBulkComplete,
    actions: canBulkDelete
      ? [
          {
            label: 'Excluir andamentos',
            one: 'Excluir andamento',
            danger: true,
            when: (row) => !!row.permissions?.canDelete,
            run: (row) => api.del(`/matters/${row.matterId}/movements/${row.id}`),
          },
        ]
      : [],
  });
  const hasEvents = items.some((mv) => mv.eventNumber != null);
  // Recuo da primeira coluna de texto: Evento ou, sem ela, Data.
  const firstInset = canBulkDelete ? 'pl-0' : 'pl-(--movement-inset)';
  const focusedRow = useRef<HTMLTableRowElement>(null);
  // Andamentos com a lista de documentos do tribunal aberta pelo "+" antes do título.
  const [docsOpen, setDocsOpen] = useState<ReadonlySet<string>>(() => new Set());
  const courtDocs = useCourtDocumentsOf(matterId, items);
  const toggleDocs = (id: string) =>
    setDocsOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  useEffect(() => {
    if (!focusedId) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    focusedRow.current?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }, [focusedId]);
  return (
    // Sem rolagem horizontal: as colunas se reorganizam pelo container. Fora de cartões, a tabela fica num quadro com
    // borda e raio, como as listas (`.movement-list` em styles/global.css), e o texto ganha o recuo da lista.
    <div className="movement-list @container min-w-0 [&>[data-slot=table-container]]:overflow-visible">
      {canBulkDelete && (
        <>
          {selection.bar}
          <div className="mb-3">{selection.pageCheckbox}</div>
        </>
      )}
      <Table>
        <TableCaption className="sr-only">{caption}</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {canBulkDelete && (
              <TableHead className="w-10">
                <span className="sr-only">Seleção</span>
              </TableHead>
            )}
            {hasEvents && (
              <TableHead className={cn('hidden w-24 @md:table-cell', firstInset)}>Evento</TableHead>
            )}
            <TableHead className={cn('hidden w-28 @md:table-cell', !hasEvents && firstInset)}>Data</TableHead>
            <TableHead className={cn(!canBulkDelete && '@max-md:pl-(--movement-inset)')}>Movimento</TableHead>
            <TableHead className="hidden w-48 @2xl:table-cell">Movimentado por</TableHead>
            {hasActions && (
              <TableHead className="w-0">
                <span className="sr-only">Ações</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((mv) => {
            const parsed = parseMovement(mv.contentHtml);
            const by = mv.source === 'AUTOMATIC' ? parsed.by : (mv.responsibleName ?? mv.createdByName);
            const [day, time = ''] = dateTime(mv.occurredAt)
              .split(',')
              .map((part) => part.trim());
            // Data sem horário informado pelo tribunal chega à meia-noite: mostra só o dia.
            const hour = time === '00:00' ? '' : time;
            const instance = instanceOf?.(mv);
            return (
              <TableRow
                key={mv.id}
                ref={mv.id === focusedId ? focusedRow : undefined}
                data-focused={mv.id === focusedId || undefined}
                data-state={selection.selected.includes(mv.id) ? 'selected' : undefined}
                {...(canBulkDelete ? selection.rowProps(mv) : undefined)}
                className="movement-row group/row hover:bg-list-hover focus-within:bg-list-hover"
              >
                {canBulkDelete && (
                  <TableCell className="w-10 align-top">
                    <Checkbox
                      aria-label={`Selecionar andamento de ${dateTime(mv.occurredAt)}`}
                      checked={selection.selected.includes(mv.id)}
                      disabled={selection.busy || !mv.permissions?.canDelete}
                      onCheckedChange={(checked) => selection.toggle(mv, checked === true)}
                    />
                  </TableCell>
                )}
                {hasEvents && (
                  <TableCell
                    className={cn('hidden align-top font-normal tabular-nums @md:table-cell', firstInset)}
                  >
                    {mv.eventNumber ?? '—'}
                  </TableCell>
                )}
                <TableCell
                  className={cn('hidden align-top tabular-nums @md:table-cell', !hasEvents && firstInset)}
                >
                  <span className="block font-normal">{day}</span>
                  {hour && <span className="block text-muted-foreground">{hour}</span>}
                </TableCell>
                <TableCell
                  className={cn(
                    'align-top whitespace-normal [overflow-wrap:anywhere]',
                    !canBulkDelete && '@max-md:pl-(--movement-inset)',
                  )}
                >
                  <span className="mb-1 block text-xs font-normal text-muted-foreground tabular-nums @md:hidden">
                    {mv.eventNumber != null && `Evento ${mv.eventNumber} · `}
                    {day}
                    {hour && ` · ${hour}`}
                  </span>
                  {showMatter && mv.matter && (
                    <Link
                      className="mb-1 block text-sm font-normal"
                      to={`/app/matters/${mv.matter.id}?tab=events`}
                    >
                      {mv.matter.title}
                    </Link>
                  )}
                  <MovementText
                    movement={mv}
                    parsed={parsed}
                    query={query}
                    lead={
                      !matterId &&
                      mv.courtDocuments && (
                        <CourtDocumentsToggle
                          movement={mv}
                          open={docsOpen.has(mv.id)}
                          onToggle={() => toggleDocs(mv.id)}
                        />
                      )
                    }
                  />
                  {(mv.source === 'MANUAL' || mv.shareWithClient || instance || by) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      {mv.source === 'MANUAL' && <Badge wrap>Registro manual</Badge>}
                      {mv.shareWithClient && (
                        <Badge tone="info" wrap>
                          Compartilhado com o cliente
                        </Badge>
                      )}
                      {instance && <span>{instance}</span>}
                      {by && <span className="@2xl:hidden">Movimentado por: {by}</span>}
                    </div>
                  )}
                  {mv.courtDocuments &&
                    (matterId ? (
                      <CourtDocumentLinks movement={mv} items={courtDocs.get(mv.id)} />
                    ) : (
                      <CourtDocumentsList movement={mv} open={docsOpen.has(mv.id)} />
                    ))}
                  {rowExtra?.(mv)}
                </TableCell>
                <TableCell className="hidden align-top whitespace-normal text-muted-foreground [overflow-wrap:anywhere] @2xl:table-cell">
                  {by ?? '—'}
                </TableCell>
                {/* O respiro à direita (p-2 padrão) acomoda o deslize das ações ocultas sem estourar a largura. */}
                {hasActions && (
                  <TableCell className="py-2 align-top">
                    <MovementActions
                      movement={mv}
                      onEdit={onEdit}
                      onDelete={onDelete}
                      onCreateActivity={onCreateActivity}
                    />
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

export function useMovementActions(onChanged: () => void) {
  const confirm = useConfirm();
  const toast = useToast();
  const [editing, setEditing] = useState<Movement | null>(null);
  const remove = async (mv: Movement) => {
    if (
      !(await confirm({
        title: 'Excluir andamento?',
        message: 'Esta ação não poderá ser desfeita.',
        confirmLabel: 'Excluir',
        danger: true,
      }))
    )
      return;
    const id = toast.loading('Excluindo andamento…');
    try {
      await api.del(`/matters/${mv.matterId}/movements/${mv.id}`);
      toast.success('O andamento foi excluído.', { id });
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e), { id });
    }
  };
  const modal = editing ? (
    <MovementModal
      // Outra versão do andamento abre outro formulário, preenchido com ela.
      key={editing.version ?? editing.id}
      matterId={editing.matterId}
      movement={editing}
      onClose={() => setEditing(null)}
      onReload={(current) => {
        setEditing({ ...editing, ...current });
        onChanged();
      }}
      onSaved={() => {
        setEditing(null);
        onChanged();
      }}
    />
  ) : null;
  return { edit: setEditing, remove, modal };
}

/** Audiências criadas a partir do andamento; abrem a atividade por cima da aba, sem sair do processo. */
function MovementActivityLinks({ movement }: { movement: Movement }) {
  const [params] = useSearchParams();
  return movement.linkedActivities?.map((activity) => {
    const next = new URLSearchParams(params);
    next.set('activity', activity.id);
    const label = [
      activity.title,
      activity.startAt && dateTime(activity.startAt),
      activity.status !== 'OPEN' && ACTIVITY_STATUS_LABEL[activity.status],
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      <Link
        key={activity.id}
        to={{ search: next.toString() }}
        preventScrollReset
        className="mt-1.5 flex w-fit max-w-full items-center gap-1.5 text-xs font-normal"
      >
        <Icon name="calendar-check" size="xs" className="shrink-0" aria-hidden />
        <span>{label}</span>
      </Link>
    );
  });
}

/**
 * Abaixo de cada andamento do processo: a audiência criada a partir dele e a sugestão de audiência.
 * As sugestões vêm de consulta à parte porque consideram todos os andamentos, não só os listados.
 */
export function useMovementHearings(matter: { id: string; title: string; cnjNumber: string | null }) {
  const suggestions = useQuery({
    queryKey: ['matters', matter.id, 'hearing-suggestions'],
    queryFn: ({ signal }) =>
      api.get<{ items: MovementHearingSuggestion[] }>(
        `/matters/${matter.id}/hearing-suggestions`,
        undefined,
        { signal },
      ),
  });
  return (movement: Movement) => (
    <>
      <MovementActivityLinks movement={movement} />
      <HearingSuggestionBadges
        origin={{ matter: { id: matter.id, title: matter.title, cnjNumber: matter.cnjNumber } }}
        suggestions={suggestions.data?.items.filter((item) => item.movementId === movement.id) ?? []}
      />
    </>
  );
}

/**
 * Andamentos do processo, com filtro de instância (como os eventos da consulta processual dos tribunais). A mesma
 * listagem serve à aba Publicações (`kind="publications"`): só as publicações vinculadas, que ficam fora dos Andamentos.
 */
export function MatterEvents({
  matter,
  kind = 'movements',
  onCreateActivity,
  onChanged,
}: {
  matter: MatterDetail;
  kind?: 'movements' | 'publications';
  onCreateActivity?: (m: Movement, kind: MovementActivityKind) => void;
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const perms = usePerms();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const set = (key: string, value: string, preventScrollReset = false) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true, preventScrollReset },
    );
  const instanceId = params.get('movementInstance') ?? '';
  // Vem do link da notificação: mostra a lista completa, na página do andamento, e o realça.
  const movementId = params.get('movementId') ?? '';
  const publications = kind === 'publications';
  const filters = {
    instanceId: instanceId || undefined,
    source: publications ? 'PUBLICATION' : 'NOT_PUBLICATION',
  };
  const located = useQuery({
    queryKey: ['matters', matter.id, 'movements', 'position', movementId, filters],
    queryFn: ({ signal }) =>
      api.get<{ position: number }>(`/matters/${matter.id}/movements/${movementId}/position`, filters, {
        signal,
      }),
    enabled: !!movementId,
    gcTime: 0,
  });
  const { query, pagination } = usePagedQuery({
    queryKey: ['matters', matter.id, 'movements', filters],
    queryFn: (page, signal) =>
      api.get<Page>(`/matters/${matter.id}/movements`, { ...filters, ...page }, { signal }),
    enabled: !movementId || !located.isPending,
  });
  const movementHearings = useMovementHearings(matter);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['matters', matter.id] });
    onChanged();
  };
  const actions = useMovementActions(refresh);
  // Sincronizar com o tribunal (17/12/2026, no lugar do "+"): antecipa a coleta do monitoramento, que traz
  // andamentos, documentos, partes com CPF/CNPJ e valor da causa. A coleta roda no worker; a lista recarrega
  // algumas vezes nos minutos seguintes para mostrar o que chegar.
  const [syncing, setSyncing] = useState(false);
  const [syncedAt, setSyncedAt] = useState(0);
  // Só onde o servidor aceita: processo ativo, com monitoramento ligado e fora da suspensão pela cota, para quem edita.
  const monitored =
    (matter.isMonitored && matter.monitorStatus !== 'SUSPENDED') ||
    matter.instances.some((i) => i.isMonitored && i.status !== 'SUSPENDED');
  const canSync =
    !publications &&
    !perms.readOnly &&
    matter.type === 'LAWSUIT' &&
    !!matter.cnjNumber &&
    matter.status === 'ACTIVE' &&
    monitored &&
    matter.permissions.canEdit &&
    perms.feature('lawsuitSearch');
  const sync = async () => {
    setSyncing(true);
    const id = toast.loading('Sincronizando com o tribunal…');
    try {
      const r = await api.post<{ queued: number; running: number }>(`/matters/${matter.id}/sync`);
      toast.success(
        r.queued
          ? 'Sincronização iniciada. Os andamentos, documentos e partes chegam em alguns minutos.'
          : 'O processo já está sendo sincronizado com o tribunal.',
        { id },
      );
      setSyncedAt(Date.now());
    } catch (e) {
      toast.error(errorMessage(e), { id });
    } finally {
      setSyncing(false);
    }
  };
  useEffect(() => {
    if (!syncedAt) return;
    const timers = [30_000, 90_000, 180_000].map((ms) => window.setTimeout(refresh, ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [syncedAt]);
  const items = query.data?.items ?? [];
  const focusPage = located.data && Math.floor(located.data.position / pagination.pageSize) + 1;
  const locating = !!movementId && !located.isError && focusPage !== pagination.page;
  const [focusedId, setFocusedId] = useState('');
  useEffect(() => {
    if (!movementId) return;
    if (located.isError) {
      toast.error(errorMessage(located.error));
      set('movementId', '', true);
    } else if (focusPage && focusPage !== pagination.page) {
      pagination.onPage(focusPage);
    } else if (focusPage && !query.isFetching) {
      // O parâmetro sai da URL para recarregar sem repetir o realce e permitir novo clique na notificação.
      // Sem o `preventScrollReset`, a troca de URL volta ao topo e interrompe a rolagem até o andamento.
      set('movementId', '', true);
      if (items.some((mv) => mv.id === movementId)) setFocusedId(movementId);
    }
  }, [movementId, located.isError, focusPage, pagination.page, query.isFetching]);
  useEffect(() => {
    if (!focusedId) return;
    const timer = window.setTimeout(() => setFocusedId(''), FOCUS_MS);
    return () => window.clearTimeout(timer);
  }, [focusedId]);
  const instances = new Map(
    matter.instances.map((i) => [
      i.id,
      `${i.kind === 'APPEAL' ? 'Recurso' : 'Desdobramento'} · ${instanceLabel(i.instance)}`,
    ]),
  );
  return (
    <div className="min-w-0">
      {/* Uma linha só: instância, contagem e, logo depois dela, o botão de sincronizar (22/12/2026; antes, à direita). */}
      <div className="page-toolbar mb-3">
        {matter.instances.length > 0 && (
          <Select
            aria-label={publications ? 'Instância das publicações' : 'Instância dos andamentos'}
            value={instanceId}
            onChange={(e) => set('movementInstance', e.target.value)}
            options={[
              { value: '', label: 'Todas as instâncias' },
              { value: 'ROOT', label: 'Processo principal' },
              ...matter.instances.map((i) => ({ value: i.id, label: instances.get(i.id)! })),
            ]}
          />
        )}
        {!query.isLoading && !locating && items.length > 0 && (
          <span className="text-sm text-muted-foreground">
            {publications
              ? plural(query.data?.total ?? items.length, 'publicação', 'publicações')
              : plural(query.data?.total ?? items.length, 'andamento', 'andamentos')}
          </span>
        )}
        {canSync && (
          <div className="flex">
            {/* `icon-xs`: fora da altura de 38 px dos controles da barra; a linha fica na altura do texto sem o seletor. */}
            <SectionAction
              icon="sync-alt"
              label="Sincronizar com o tribunal"
              onClick={sync}
              disabled={syncing}
              spinning={syncing}
            />
          </div>
        )}
      </div>
      {query.isLoading || locating ? (
        <Skeleton count={4} height={64} />
      ) : query.isError && !query.data ? (
        <ErrorCard error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <>
          {!items.length ? (
            <EmptyState
              compact
              illustration="history"
              title={publications ? 'Nenhuma publicação vinculada' : 'Nenhum andamento encontrado'}
            />
          ) : (
            <MovementList
              items={items}
              caption={publications ? 'Publicações do processo' : 'Andamentos do processo'}
              matterId={matter.id}
              selectable={false}
              instanceOf={(mv) => (mv.instanceId ? (instances.get(mv.instanceId) ?? null) : null)}
              onEdit={actions.edit}
              onDelete={actions.remove}
              onCreateActivity={onCreateActivity}
              focusedId={focusedId}
              rowExtra={movementHearings}
            />
          )}
          <Pagination {...pagination} />
        </>
      )}
      {actions.modal}
    </div>
  );
}
