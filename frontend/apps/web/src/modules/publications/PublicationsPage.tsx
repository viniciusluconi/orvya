import { SearchBox } from '@orvya/ui';
import { useUrlState } from '@/lib/useUrlState';
import { TabPanel } from '@orvya/ui';
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { Link, useNavigate } from 'react-router-dom';
import { PUBLICATION_STATUS_LABEL } from '@orvya/shared';
import {
  Icon,
  Badge,
  BulkBar,
  Checkbox,
  Banner,
  Button,
  EmptyState,
  FilterButton,
  FilterChips,
  IconButton,
  PageHeader,
  Pagination,
  Skeleton,
  Tabs,
  Toolbar,
  useConfirm,
  useToast,
  type FilterGroup,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { collectCursorResults } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { useMe, usePerms } from '@/lib/auth';
import { date, dateTime } from '@/lib/format';
import { BulkPublicationActivities } from './BulkPublicationActivities';
import { ImportModal } from './ImportModal';
import { publicationText } from './publicationText';
import { CaptainMark } from '@/modules/captain/icons';
import { LEVEL_LABEL, usePublicationTriage, type PublicationTriageItem } from '@/modules/captain/api';
import type { Publication, PublicationCounts } from './types';

type Status = 'RECEIVED' | 'ASSIGNED' | 'REJECTED';
type Action = 'discard' | 'restore' | 'complete' | 'exclude';
type PublicationsPage = { items: Publication[]; nextCursor: string | null; total: number };
/** Ação em lote: texto em andamento e resultado (singular, plural). */
const pubs = (n: number) => `${n} ${n === 1 ? 'publicação' : 'publicações'}`;
const BULK_TEXT: Record<Action, [(n: number) => string, string, string]> = {
  complete: [(n) => `Concluindo ${pubs(n)}`, 'concluída', 'concluídas'],
  discard: [(n) => `Dispensando ${pubs(n)}`, 'dispensada', 'dispensadas'],
  restore: [(n) => `Restaurando ${pubs(n)}`, 'restaurada', 'restauradas'],
  exclude: [(n) => `Excluindo ${pubs(n)} do aplicativo`, 'excluída do aplicativo', 'excluídas do aplicativo'],
};
const PERIODS = [
  { value: 'all', label: 'Todo o período' },
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: '90d', label: 'Últimos 90 dias' },
  { value: '365d', label: 'Últimos 12 meses' },
];
/** Período no botão único de filtros; "Todo o período" é a opção que limpa o grupo. */
const PERIOD_GROUPS: FilterGroup[] = [
  {
    key: 'period',
    title: 'Período',
    options: PERIODS.map((p) => (p.value === 'all' ? { ...p, value: '' } : p)),
  },
];
/** Na linha da lista, o que tem ação própria e não abre a página da publicação. */
const ROW_CONTROLS =
  'a, button, input, select, textarea, label, [role="button"], [role="checkbox"], [role="menuitem"]';

/** Publicações — tratamento (doc 01 §3.11): Recebidas → Concluídas | Dispensadas; as que não são do escritório saem do app. */
export default function PublicationsPage() {
  const me = useMe();
  const perms = usePerms();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = useUrlState<Status>('status', 'RECEIVED', (value): value is Status =>
    ['RECEIVED', 'ASSIGNED', 'REJECTED'].includes(value),
  );
  const [term, setTerm] = useUrlState('q', '');
  const [period, setPeriod] = useUrlState('period', 'all', (value): value is string =>
    PERIODS.some((period) => period.value === value),
  );
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [activitiesQueue, setActivitiesQueue] = useState<string[]>([]);
  const canAccess = perms.can('publications.access');
  const noPlan = (me.plan?.limits.publicationNames ?? 0) === 0;

  const counts = useQuery({
    queryKey: ['publications', 'counts'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PublicationCounts>('/publications/counts', undefined, { signal }),
    enabled: canAccess,
  });
  const { query: list, pagination } = usePagedQuery({
    queryKey: ['publications', 'list', status, term, period],
    queryFn: (page, signal) =>
      api.get<PublicationsPage>('/publications', { status, q: term, period, ...page }, { signal }),
    enabled: canAccess,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['publications'] });
  // A página da publicação recebe a aba, a busca e o período da lista: a anterior e a próxima seguem a mesma lista.
  const publicationHref = (id: string) => {
    const context = new URLSearchParams({ status });
    if (term) context.set('q', term);
    if (period !== 'all') context.set('period', period);
    return `/app/publications/${id}?${context}`;
  };

  // Seleção múltipla como na lista de processos. Concluídas não aceitam mudança de situação, então ficam sem
  // seleção; trocar de aba ou de filtro limpa a seleção.
  const selectable = status !== 'ASSIGNED' && !perms.readOnly;
  useEffect(() => setSelected([]), [status, term, period]);
  const allResults = useAllResultsSelection({
    scope: [status, term, period],
    selected,
    onChange: setSelected,
    loadAll: (signal) =>
      collectCursorResults(
        (cursor) =>
          api.get<PublicationsPage>(
            '/publications',
            { status, q: term, period, cursor, limit: 100 },
            { signal },
          ),
        signal,
      ),
  });
  // Sem endpoint em lote: chama a ação de cada publicação, poucas por vez; as que falham continuam selecionadas.
  const runBulk = async (action: Action) => {
    if (bulkBusy || perms.readOnly) return;
    const ids = [...selected];
    const failed: string[] = [];
    let errorText = '';
    const [running, one, many] = BULK_TEXT[action];
    const toastId = toast.loading(`${running(ids.length)}…`);
    setBulkBusy(true);
    try {
      for (let offset = 0; offset < ids.length; offset += 5) {
        await Promise.all(
          ids.slice(offset, offset + 5).map((id) =>
            api.post(`/publications/${id}/${action}`).catch((e) => {
              failed.push(id);
              errorText ||= errorMessage(e);
            }),
          ),
        );
        const done = Math.min(ids.length, offset + 5);
        if (done < ids.length)
          toast.loading(`${running(ids.length)}… ${done} de ${ids.length}`, { id: toastId });
      }
    } finally {
      setBulkBusy(false);
    }
    const ok = ids.length - failed.length;
    if (!failed.length) toast.success(`${pubs(ok)} ${ok === 1 ? one : many} com sucesso.`, { id: toastId });
    else if (ok)
      toast.warning(
        `${ok} de ${ids.length} publicações ${many}. ${failed.length} não ${failed.length === 1 ? 'pôde ser alterada' : 'puderam ser alteradas'}.`,
        { id: toastId, description: `${errorText} As que falharam permanecem selecionadas.` },
      );
    else
      toast.error(
        failed.length === 1
          ? 'A publicação não foi alterada.'
          : `Nenhuma das ${failed.length} publicações foi alterada.`,
        { id: toastId, description: errorText },
      );
    setSelected(failed);
    refresh();
  };
  const confirmDiscard = (count: number) =>
    confirm({
      title: count > 1 ? `Dispensar ${count} publicações?` : 'Dispensar publicação?',
      message:
        count > 1
          ? 'Elas ficarão na aba Dispensadas e poderão ser restauradas.'
          : 'Ela ficará na aba Dispensadas e poderá ser restaurada.',
      confirmLabel: 'Dispensar',
    });
  const confirmNotOurs = (count: number) =>
    confirm({
      title:
        count > 1
          ? `Estas ${count} publicações não são do escritório?`
          : 'Esta publicação não é do escritório?',
      message: `Use quando ${count > 1 ? 'elas chegaram' : 'ela chegou'} por engano (homônimo ou outro advogado). ${count > 1 ? 'As publicações serão excluídas' : 'A publicação será excluída'} do aplicativo e não voltará nas próximas capturas. Esta ação não pode ser desfeita.`,
      confirmLabel: 'Excluir do aplicativo',
      danger: true,
    });
  const bulkActions = [
    ...(status === 'RECEIVED'
      ? [
          {
            label: 'Adicionar atividades',
            icon: <Icon name="list-plus" />,
            onClick: () => setActivitiesQueue([...selected]),
          },
          { label: 'Concluir', onClick: () => runBulk('complete') },
          {
            label: 'Dispensar',
            onClick: async () => (await confirmDiscard(selected.length)) && runBulk('discard'),
          },
        ]
      : [{ label: 'Restaurar', onClick: () => runBulk('restore') }]),
    {
      label: 'Não é do escritório (excluir)',
      danger: true,
      onClick: async () => (await confirmNotOurs(selected.length)) && runBulk('exclude'),
    },
  ];

  if (!canAccess)
    return (
      <>
        <PageHeader title="Publicações" />
        <EmptyState
          illustration="lock"
          title="Você não tem acesso às publicações"
          description="Seu perfil não permite ver publicações. Fale com o administrador do escritório."
        />
      </>
    );

  const c = counts.data;
  const isEmpty = c && c.RECEIVED + c.ASSIGNED + c.REJECTED === 0;
  const items = list.data?.items ?? [];
  const pageIds = items.map((p) => p.id);
  const pageChecked = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const triage = usePublicationTriage(pageIds);

  return (
    <>
      <PageHeader
        title="Publicações"
        actions={
          <>
            <Button
              variant="outline"
              icon={<Icon name="file-upload" />}
              onClick={() => setImporting(true)}
              disabled={perms.readOnly}
            >
              Importar
            </Button>
            <IconButton label="Configurar publicações" onClick={() => navigate('/app/publications/settings')}>
              <Icon name="cog" />
            </IconButton>
          </>
        }
      />
      {noPlan && (
        <Banner action={<Button onClick={() => navigate('/app/plan')}>Conhecer planos</Button>}>
          A captura automática é dos planos pagos. A importação continua disponível.
        </Banner>
      )}
      {counts.isLoading ? (
        <Skeleton count={4} height={48} />
      ) : isEmpty ? (
        <EmptyState
          illustration="publications"
          title="Receba e trate as publicações do seu escritório"
          description="Cadastre os nomes a acompanhar nos diários oficiais."
          action={
            <div className="row" style={{ justifyContent: 'center' }}>
              <Button onClick={() => navigate('/app/publications/settings')}>Configurar publicações</Button>
              <Button variant="outline" onClick={() => setImporting(true)} disabled={perms.readOnly}>
                Importar publicações
              </Button>
            </div>
          }
        />
      ) : (
        <div className="stack-sm">
          <Tabs<Status>
            idPrefix="tabs-publicationspage-1"
            value={status}
            onChange={setStatus}
            ariaLabel="Situação das publicações"
            items={(['RECEIVED', 'ASSIGNED', 'REJECTED'] as Status[]).map((k) => ({
              key: k,
              label: k === 'RECEIVED' ? 'Recebidas' : k === 'ASSIGNED' ? 'Concluídas' : 'Dispensadas',
            }))}
          />
          <TabPanel idPrefix="tabs-publicationspage-1" value={status}>
            <Toolbar>
              <FilterButton
                title="Filtros das publicações"
                groups={PERIOD_GROUPS}
                value={{ period: period === 'all' ? '' : period }}
                onApply={(next) => setPeriod(next.period || 'all')}
              />
              {/* A busca vale ao parar de digitar, no Enter, ao sair do campo e ao limpar, como nas demais listagens. */}
              <SearchBox inputLabel="Pesquisar publicações" value={term} onCommit={setTerm} />
            </Toolbar>
            <FilterChips
              className="-mt-2 mb-2"
              groups={PERIOD_GROUPS}
              value={{ period: period === 'all' ? '' : period }}
              onRemove={() => setPeriod('all')}
            />
            {list.isLoading ? (
              <Skeleton count={3} height={120} />
            ) : list.isError ? (
              <ErrorCard
                title="Não foi possível carregar as publicações."
                error={list.error}
                onRetry={() => list.refetch()}
              />
            ) : items.length === 0 ? (
              term || period !== 'all' ? (
                <EmptyState compact filtered title="Nenhuma publicação encontrada" />
              ) : status === 'RECEIVED' ? (
                <EmptyState
                  compact
                  illustration="alerts-ok"
                  title="Tudo tratado por aqui!"
                  description="Não há publicações aguardando tratamento."
                />
              ) : (
                <EmptyState
                  compact
                  illustration="publications"
                  title={`Nenhuma publicação ${status === 'ASSIGNED' ? 'concluída' : 'dispensada'}`}
                />
              )
            ) : (
              <>
                {selectable && (
                  <>
                    <BulkBar
                      count={selected.length}
                      onClear={() => setSelected([])}
                      total={list.data?.total}
                      onSelectAll={allResults.selectAll}
                      selectingAll={allResults.loading}
                      disabled={bulkBusy || activitiesQueue.length > 0}
                      actions={bulkActions}
                    />
                    <div className="flex items-center gap-3 px-2 py-2 text-sm text-muted-foreground">
                      <Checkbox
                        label="Selecionar todos desta página"
                        checked={pageChecked}
                        indeterminate={!pageChecked && pageIds.some((id) => selected.includes(id))}
                        disabled={bulkBusy || allResults.loading}
                        onCheckedChange={(checked) =>
                          setSelected(
                            checked === true
                              ? [...new Set([...selected, ...pageIds])]
                              : selected.filter((id) => !pageIds.includes(id)),
                          )
                        }
                      />
                    </div>
                  </>
                )}
                <ul aria-label="Publicações" className="list-frame m-0 min-w-0 list-none p-0">
                  {items.map((p) => (
                    <PublicationListItem
                      key={p.id}
                      p={p}
                      triage={triage[p.id]}
                      selection={
                        selectable
                          ? {
                              checked: selected.includes(p.id),
                              disabled: bulkBusy || allResults.loading,
                              onChange: (checked) =>
                                setSelected(
                                  checked ? [...selected, p.id] : selected.filter((id) => id !== p.id),
                                ),
                            }
                          : undefined
                      }
                      href={publicationHref(p.id)}
                      onOpen={() => navigate(publicationHref(p.id), { state: { fromList: true } })}
                    />
                  ))}
                </ul>
                <Pagination {...pagination} />
              </>
            )}
          </TabPanel>
        </div>
      )}
      {activitiesQueue.length > 0 && (
        <BulkPublicationActivities
          ids={activitiesQueue}
          onClose={() => setActivitiesQueue([])}
          onProcessed={(id) => {
            setSelected((current) => current.filter((item) => item !== id));
            refresh();
          }}
        />
      )}
      {importing && (
        <ImportModal
          onClose={() => setImporting(false)}
          onDone={() => {
            setImporting(false);
            setStatus('RECEIVED');
            refresh();
          }}
        />
      )}
    </>
  );
}

const URGENCY_TONE = { ALTA: 'danger', MEDIA: 'warning', BAIXA: 'neutral' } as const;

function PublicationListItem({
  p,
  triage,
  selection,
  href,
  onOpen,
}: {
  p: Publication;
  /** Triagem do Captain (automática ou do botão), quando houver. */
  triage?: PublicationTriageItem;
  selection?: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void };
  /** Página da publicação, com a aba, a busca e o período da lista para a navegação entre publicações. */
  href: string;
  /** Abre a página da publicação. */
  onOpen: () => void;
}) {
  const content = useMemo(() => publicationText(p.content), [p.content]);
  const processNumber = p.cnjFormatted || p.cnjNumber;
  const matter = p.matter ?? p.matterSuggestion;
  const long = content.length > 420;
  // Clicar na linha abre a página da publicação. Ficam de fora os controles e links (cada um com a sua ação), os menus
  // e diálogos abertos pela linha (em portal, fora do elemento) e o clique que só terminou de selecionar um trecho para copiar. O teclado usa o link "Abrir publicação".
  const openFromRow = (event: MouseEvent<HTMLLIElement>) => {
    const target = event.target as Element;
    if (!event.currentTarget.contains(target) || target.closest(ROW_CONTROLS)) return;
    if (window.getSelection()?.toString()) return;
    onOpen();
  };
  return (
    <li
      className="group/row flex min-w-0 cursor-pointer items-start gap-3 border-b border-border px-[var(--size-list-inset)] py-2.5 hover:bg-list-hover"
      onClick={openFromRow}
    >
      {selection && (
        <Checkbox
          className="h-(--control-h-sm) shrink-0"
          aria-label={`Selecionar publicação de ${date(p.publishedAt)}${processNumber ? ` do processo ${processNumber}` : ''}`}
          checked={selection.checked}
          disabled={selection.disabled}
          onCheckedChange={(checked) => selection.onChange(checked === true)}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-h-(--control-h-sm) flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            <time dateTime={p.publishedAt} className="font-normal tabular-nums">
              {date(p.publishedAt)}
            </time>
            {p.journal && <span className="muted">{p.journal}</span>}
            {processNumber && (
              <span className="font-normal tabular-nums">
                {matter ? (
                  <Link
                    className="text-primary-text hover:underline focus-visible:underline"
                    to={`/app/matters/${matter.id}`}
                  >
                    {/* Vinculada: o título completo do processo; só sugerida (mesmo número), o número. */}
                    {p.matter
                      ? [`Ficha ${p.matter.recordNumber}`, processNumber, p.matter.label]
                          .filter(Boolean)
                          .join(' - ')
                      : processNumber}
                  </Link>
                ) : (
                  processNumber
                )}
              </span>
            )}
            {triage && p.status === 'RECEIVED' && (
              <Badge tone={URGENCY_TONE[triage.urgency]}>
                Urgência {LEVEL_LABEL[triage.urgency].toLowerCase()}
              </Badge>
            )}
            {/* As recebidas não levam selo de situação; concluídas e dispensadas, sim. */}
            {p.status !== 'RECEIVED' && (
              <Badge tone={p.status === 'ASSIGNED' ? 'success' : 'neutral'}>
                {PUBLICATION_STATUS_LABEL[p.status]}
              </Badge>
            )}
          </div>
          {/* À direita: abrir a página (secundário). */}
          <div className="ml-auto flex flex-none items-center gap-2">
            {/* A seta fica sempre visível, mesmo com a linha inteira clicável (só o ícone desde 09/12/2026). */}
            <IconButton asChild label="Abrir publicação" size="icon-xs" variant="outline">
              <Link to={href} state={{ fromList: true }}>
                <Icon name="arrow-right" size="sm" aria-hidden />
              </Link>
            </IconButton>
          </div>
        </div>
        {triage && (triage.actDescription || triage.actLabel || triage.summary) && (
          <p className="m-0 flex min-w-0 items-start gap-1.5 text-sm leading-[1.5]">
            <CaptainMark size={14} className="captain-mark mt-[3px] shrink-0" />
            <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">
              <span className="font-medium">{triage.actDescription || triage.actLabel}</span>
              {triage.deadline && (
                <>
                  {' · prazo sugerido até '}
                  <span className="font-semibold text-primary">{date(triage.deadline.dueDate)}</span>
                </>
              )}
              {triage.summary && <span className="text-muted-foreground"> — {triage.summary}</span>}
            </span>
          </p>
        )}
        <p className="m-0 line-clamp-2 text-sm leading-[1.5] [overflow-wrap:anywhere] text-muted-foreground">
          {content
            ? !long
              ? content
              : `${content.slice(0, 420)}…`
            : 'Conteúdo da publicação não informado.'}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs empty:hidden">
          {/* O processo vinculado já aparece no título; aqui ficam só as atividades criadas. */}
          {p.matter
            ? !!p.activitiesCount && (
                <span className="muted">
                  {p.activitiesCount} {p.activitiesCount === 1 ? 'atividade criada' : 'atividades criadas'}
                </span>
              )
            : p.status === 'RECEIVED' &&
              p.cnjNumber &&
              !p.matterSuggestion && (
                <span className="muted">Nenhum processo cadastrado com este número.</span>
              )}
          {p.treatedByName && p.treatedAt && (
            <span className="muted">
              {p.status === 'ASSIGNED' ? 'Concluída' : 'Dispensada'} por {p.treatedByName} em{' '}
              {dateTime(p.treatedAt)}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}
