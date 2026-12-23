import { SearchBox } from '@orvya/ui';
import { useUrlState } from '@/lib/useUrlState';
import { TabPanel } from '@orvya/ui';
import { useEffect, useMemo, useState, type ComponentProps, type MouseEvent } from 'react';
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
  type IconName,
  PageHeader,
  Pagination,
  Skeleton,
  Tabs,
  Toolbar,
  useConfirm,
  useToast,
  type FilterGroup,
  useContextMenu,
  type MenuItem,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { collectCursorResults } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { useMe, usePerms } from '@/lib/auth';
import { date, dateTime } from '@/lib/format';
import { BulkPublicationActivities } from './BulkPublicationActivities';
import { AssignModal } from './AssignModal';
import { ImportModal } from './ImportModal';
import { useAutoLinkMatter } from './autoLinkMatter';
import { publicationText } from './publicationText';
import { CaptainMark } from '@/modules/captain/icons';
import {
  useCaptainFeature,
  usePublicationTriage,
  type PublicationTriageItem,
} from '@/modules/captain/api';
import type { Publication, PublicationCounts } from './types';

type Status = 'RECEIVED' | 'ASSIGNED' | 'REJECTED';
/**
 * Abas da lista: todas (a padrão, desde 15/12/2026), intimações e as demais publicações (pelo tipo da comunicação do
 * DJEN). O `ALL` é o mesmo valor que a API e a página da publicação já tratam como "sem filtro de tipo".
 */
type Kind = 'ALL' | 'INTIMATION' | 'PUBLICATION';
const KINDS: { key: Kind; label: string; icon: IconName }[] = [
  { key: 'ALL', label: 'Todas', icon: 'layer-group' },
  { key: 'INTIMATION', label: 'Intimação', icon: 'gavel' },
  { key: 'PUBLICATION', label: 'Publicação', icon: 'newspaper' },
];
/**
 * Situações num botão de filtro próprio depois da busca, com a situação ativa como título (desde 15/12/2026; antes, a
 * barra lateral secundária e, antes dela, as abas da lista). "Recebidas" é a padrão: no filtro ela vale '' (a opção do
 * topo, sem o "Todos").
 */
const STATUSES: { key: Status; label: string }[] = [
  { key: 'RECEIVED', label: 'Recebidas' },
  { key: 'ASSIGNED', label: 'Concluídas' },
  { key: 'REJECTED', label: 'Dispensadas' },
];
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
  const [kind, setKind] = useUrlState<Kind>('kind', 'ALL', (value): value is Kind =>
    ['ALL', 'INTIMATION', 'PUBLICATION'].includes(value),
  );
  const [term, setTerm] = useUrlState('q', '');
  const [period, setPeriod] = useUrlState('period', 'all', (value): value is string =>
    PERIODS.some((period) => period.value === value),
  );
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [activitiesQueue, setActivitiesQueue] = useState<string[]>([]);
  // "Atividade sugerida": a publicação aberta no Adicionar atividades com o prazo sugerido pelo Assistente.
  const [suggestedFor, setSuggestedFor] = useState<{
    publication: Publication;
    deadline: { title: string; dueDate: string };
  } | null>(null);
  const canAccess = perms.can('publications.access');
  const noPlan = (me.plan?.limits.publicationNames ?? 0) === 0;

  // Contagens das abas: as recebidas de cada uma vão no rótulo da aba; as da aba aberta, na barra lateral.
  const countsOf = (k: Kind) => ({
    queryKey: ['publications', 'counts', k],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PublicationCounts>('/publications/counts', { kind: k }, { signal }),
    enabled: canAccess,
  });
  const allCounts = useQuery(countsOf('ALL'));
  const intimationCounts = useQuery(countsOf('INTIMATION'));
  const publicationCounts = useQuery(countsOf('PUBLICATION'));
  const countsByKind = { ALL: allCounts, INTIMATION: intimationCounts, PUBLICATION: publicationCounts };
  const counts = countsByKind[kind];
  const { query: list, pagination } = usePagedQuery({
    queryKey: ['publications', 'list', kind, status, term, period],
    queryFn: (page, signal) =>
      api.get<PublicationsPage>('/publications', { kind, status, q: term, period, ...page }, { signal }),
    enabled: canAccess,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['publications'] });
  // A página da publicação recebe a aba, a busca e o período da lista: a anterior e a próxima seguem a mesma lista.
  const publicationHref = (id: string) => {
    // Na aba Todas o tipo fica de fora, como a página da publicação faz na volta para a lista.
    const context = new URLSearchParams(kind === 'ALL' ? { status } : { kind, status });
    if (term) context.set('q', term);
    if (period !== 'all') context.set('period', period);
    return `/app/publications/${id}?${context}`;
  };

  // Seleção múltipla como na lista de processos. Concluídas não aceitam mudança de situação, então ficam sem
  // seleção; trocar de aba ou de filtro limpa a seleção.
  const selectable = status !== 'ASSIGNED' && !perms.readOnly;
  useEffect(() => setSelected([]), [kind, status, term, period]);
  const allResults = useAllResultsSelection({
    scope: [kind, status, term, period],
    selected,
    onChange: setSelected,
    loadAll: (signal) =>
      collectCursorResults(
        (cursor) =>
          api.get<PublicationsPage>(
            '/publications',
            { kind, status, q: term, period, cursor, limit: 100 },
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
  // Ação de uma publicação, pelos botões do bloco: as mesmas confirmações e chamadas da ação em lote.
  const runOne = async (id: string, action: Action) => {
    if (action === 'discard' && !(await confirmDiscard(1))) return;
    if (action === 'exclude' && !(await confirmNotOurs(1))) return;
    const [running, one] = BULK_TEXT[action];
    const toastId = toast.loading(`${running(1)}…`);
    try {
      await api.post(`/publications/${id}/${action}`);
      toast.success(`Publicação ${one} com sucesso.`, { id: toastId });
      setSelected((current) => current.filter((item) => item !== id));
      refresh();
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    }
  };
  // Buscar o processo nos tribunais e cadastrar exige criar registros (a mesma permissão do Monitor de buscas).
  const canFindMatter = perms.can('records.create') && !perms.readOnly;
  const autoLink = useAutoLinkMatter(refresh);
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

  /** Botão direito: as ações em lote que cabem na situação da publicação clicada, só nela. */
  const rowActions = (p: Publication): MenuItem[] => {
    if (!selectable || bulkBusy || p.status === 'ASSIGNED') return [];
    const received = p.status === 'RECEIVED';
    return [
      {
        label: 'Adicionar atividades',
        icon: <Icon name="list-plus" />,
        hidden: !received,
        onClick: () => setActivitiesQueue([p.id]),
      },
      { label: 'Concluir', hidden: !received, onClick: () => void runOne(p.id, 'complete') },
      { label: 'Dispensar', hidden: !received, onClick: () => void runOne(p.id, 'discard') },
      { label: 'Restaurar', hidden: received, onClick: () => void runOne(p.id, 'restore') },
      { separator: true },
      {
        label: 'Não é do escritório (excluir)',
        danger: true,
        onClick: () => void runOne(p.id, 'exclude'),
      },
    ];
  };
  const context = useContextMenu();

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
  // Situação no próprio botão (o título é a situação ativa), com as contagens da aba aberta.
  const statusGroups: FilterGroup[] = [
    {
      key: 'status',
      title: 'Situação',
      options: STATUSES.map(({ key, label }) => ({
        value: key === 'RECEIVED' ? '' : key,
        label,
        count: c?.[key],
      })),
    },
  ];
  const statusLabel = STATUSES.find(({ key }) => key === status)?.label ?? 'Recebidas';
  const periodValue = { period: period === 'all' ? '' : period };
  const total = (x?: PublicationCounts) => (x ? x.RECEIVED + x.ASSIGNED + x.REJECTED : 0);
  // Vazia só quando não há nada nos dois tipos: com intimações e sem publicações (ou o contrário), a aba vazia mostra
  // o aviso dela.
  const isEmpty =
    !!intimationCounts.data &&
    !!publicationCounts.data &&
    total(intimationCounts.data) + total(publicationCounts.data) === 0;
  const items = list.data?.items ?? [];
  const pageIds = items.map((p) => p.id);
  const pageChecked = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const triage = usePublicationTriage(pageIds);
  const captain = useCaptainFeature('triage');
  // "Atividade sugerida" só nas recebidas com prazo sugerido pelo Assistente e para quem pode tratar.
  const suggestionFor = (p: Publication) => {
    const deadline = triage[p.id]?.deadline;
    return !perms.readOnly && p.status === 'RECEIVED' && deadline
      ? () => setSuggestedFor({ publication: p, deadline })
      : undefined;
  };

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
      {captain.visible && captain.status?.triagePaused && (
        <Banner tone="warning">
          A triagem automática parou até o dia 1º: acabou a parte dos créditos do Assistente que ela pode usar no
          mês. As publicações chegam sem urgência, resumo nem prazo sugerido, inclusive as urgentes.
          {captain.usable && ' Para analisar uma delas, abra-a e use «Resumir e sugerir prazo».'}
        </Banner>
      )}
      {intimationCounts.isLoading || publicationCounts.isLoading ? (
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
          {/* Abas do tipo da comunicação (11/12/2026; Todas, a padrão, desde 15/12/2026), com as recebidas de cada
              uma; as situações (Recebidas, Concluídas, Dispensadas) ficam num botão de filtro próprio depois da busca,
              com a ativa como título e Recebidas como padrão (até 15/12/2026, na barra lateral secundária). */}
          <Tabs<Kind>
            idPrefix="tabs-publicationspage-1"
            value={kind}
            onChange={setKind}
            ariaLabel="Tipo das publicações"
            items={KINDS.map(({ key, label, icon }) => ({
              key,
              label,
              icon: <Icon name={icon} />,
              count: countsByKind[key].data?.RECEIVED,
            }))}
          />
          <TabPanel idPrefix="tabs-publicationspage-1" value={kind}>
            <div className="flex min-w-0 flex-col gap-4">
              <Toolbar>
                <FilterButton
                  title="Filtros das publicações"
                  groups={PERIOD_GROUPS}
                  value={periodValue}
                  onApply={(next) => setPeriod(next.period || 'all')}
                />
                {/* A busca vale ao parar de digitar, no Enter, ao sair do campo e ao limpar, como nas demais listagens. */}
                <SearchBox inputLabel="Pesquisar publicações" value={term} onCommit={setTerm} />
                <FilterButton
                  label={statusLabel}
                  title="Situação das publicações"
                  groups={statusGroups}
                  value={{ status: status === 'RECEIVED' ? '' : status }}
                  count={0}
                  onApply={(next) => setStatus((next.status || 'RECEIVED') as Status)}
                />
              </Toolbar>
              <FilterChips
                className="-mt-2 mb-2"
                groups={PERIOD_GROUPS}
                value={periodValue}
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
                  {/* Cada publicação num bloco próprio (11/12/2026; antes, linhas num quadro só). */}
                  {context.menu}
                  <ul aria-label="Publicações" className="m-0 flex min-w-0 list-none flex-col gap-3 p-0">
                    {items.map((p) => (
                      <PublicationListItem
                        key={p.id}
                        p={p}
                        rowProps={{
                          onContextMenu: (event) => context.open(event, p.id, () => rowActions(p)),
                        }}
                        menuOpen={context.openKey === p.id}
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
                        onAction={perms.readOnly ? undefined : (action) => runOne(p.id, action)}
                        onFindMatter={canFindMatter && p.cnjNumber ? () => autoLink.start(p) : undefined}
                        onSuggested={suggestionFor(p)}
                        findingMatter={autoLink.running === p.id}
                        findBusy={!!autoLink.running}
                      />
                    ))}
                  </ul>
                  <Pagination {...pagination} />
                </>
              )}
            </div>
          </TabPanel>
        </div>
      )}
      {suggestedFor && (
        <AssignModal
          publication={suggestedFor.publication}
          title="Atividade sugerida"
          captainSuggestions={[
            {
              type: 'DEADLINE',
              title: suggestedFor.deadline.title,
              dueDate: suggestedFor.deadline.dueDate,
              reason: 'Sugerida pelo Assistente.',
            },
          ]}
          onClose={() => setSuggestedFor(null)}
          onDone={() => {
            setSuggestedFor(null);
            refresh();
          }}
        />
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

function PublicationListItem({
  p,
  rowProps,
  menuOpen,
  triage,
  selection,
  href,
  onOpen,
  onAction,
  onFindMatter,
  onSuggested,
  findingMatter,
  findBusy,
}: {
  p: Publication;
  /** Menu do botão direito sobre o bloco. */
  rowProps?: ComponentProps<'li'>;
  menuOpen?: boolean;
  /** Triagem do Assistente (automática ou do botão), quando houver. */
  triage?: PublicationTriageItem;
  selection?: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void };
  /** Página da publicação, com a aba, a busca e o período da lista para a navegação entre publicações. */
  href: string;
  /** Abre a página da publicação. */
  onOpen: () => void;
  /** Concluir, dispensar, restaurar ou excluir esta publicação (sem ele, só leitura). */
  onAction?: (action: Action) => Promise<void>;
  /** Busca o processo nos tribunais pelo número, cadastra e vincula (sem processo vinculado nem sugerido). */
  onFindMatter?: () => void;
  /** Abre o Adicionar atividades com o prazo sugerido pelo Assistente (só quando há sugestão). */
  onSuggested?: () => void;
  findingMatter: boolean;
  findBusy: boolean;
}) {
  const content = useMemo(() => publicationText(p.content), [p.content]);
  const [busy, setBusy] = useState<Action | null>(null);
  const processNumber = p.cnjFormatted || p.cnjNumber;
  const long = content.length > 420;
  const unlinked = !p.matter && !p.matterSuggestion && p.status !== 'ASSIGNED';
  const act = (action: Action) => async () => {
    if (!onAction || busy) return;
    setBusy(action);
    try {
      await onAction(action);
    } finally {
      setBusy(null);
    }
  };
  // Clicar no bloco abre a página da publicação. Ficam de fora os controles (cada um com a sua ação), os menus e
  // diálogos abertos pelo bloco (em portal, fora do elemento) e o clique que só terminou de selecionar um trecho para
  // copiar. O teclado usa o link "Abrir publicação".
  const openFromRow = (event: MouseEvent<HTMLLIElement>) => {
    const target = event.target as Element;
    if (!event.currentTarget.contains(target) || target.closest(ROW_CONTROLS)) return;
    if (window.getSelection()?.toString()) return;
    onOpen();
  };
  const actions: { action: Action; label: string; danger?: boolean; primary?: boolean }[] =
    p.status === 'RECEIVED'
      ? [
          { action: 'complete', label: 'Concluir', primary: true },
          { action: 'discard', label: 'Dispensar' },
          { action: 'exclude', label: 'Não é do escritório', danger: true },
        ]
      : p.status === 'REJECTED'
        ? [
            { action: 'restore', label: 'Restaurar' },
            { action: 'exclude', label: 'Não é do escritório', danger: true },
          ]
        : [];
  return (
    <li
      {...rowProps}
      data-menu-open={menuOpen || undefined}
      className="group/row flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 shadow-[0_1px_3px_color-mix(in_srgb,var(--foreground)_8%,transparent)]"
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
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* A seta fica sempre no canto de cima, à direita, mesmo quando o título do processo quebra a linha. */}
        <div className="flex min-h-(--control-h-sm) items-start justify-between gap-3">
          <div className="flex min-h-(--control-h-sm) min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            <time dateTime={p.publishedAt} className="font-normal tabular-nums">
              {date(p.publishedAt)}
            </time>
            {p.journal && <span className="muted">{p.journal}</span>}
            {/* Na aba Publicação, o tipo da comunicação (Citação, Edital…), quando o DJEN informou. */}
            {p.communicationType && !/^intima/i.test(p.communicationType) && (
              <span className="muted">{p.communicationType}</span>
            )}
            {/* O processo em texto comum, sem link (11/12/2026): vinculado, o título completo; só sugerido (mesmo
                número), o número. */}
            {processNumber && (
              <span className="font-normal text-foreground tabular-nums [overflow-wrap:anywhere]">
                {p.matter
                  ? [`Ficha ${p.matter.recordNumber}`, processNumber, p.matter.label]
                      .filter(Boolean)
                      .join(' - ')
                  : processNumber}
              </span>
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
            {/* A seta fica sempre visível, mesmo com o bloco inteiro clicável (só o ícone desde 09/12/2026). Sem fundo em
                repouso nem no hover (11/12/2026): no hover só o ícone escurece. `icon-link` é a variante que o CSS dos
                botões só de ícone não pinta de cinza. */}
            <IconButton
              asChild
              label="Abrir publicação"
              size="icon-xs"
              variant="icon-link"
              className="text-muted-foreground hover:text-foreground dark:hover:text-foreground"
            >
              <Link to={href} state={{ fromList: true }}>
                <Icon name="arrow-right" size="sm" aria-hidden />
              </Link>
            </IconButton>
          </div>
        </div>
        <p className="m-0 line-clamp-2 text-sm leading-[1.5] [overflow-wrap:anywhere] text-muted-foreground">
          {content
            ? !long
              ? content
              : `${content.slice(0, 420)}…`
            : 'Conteúdo da publicação não informado.'}
        </p>
        {/* Leitura do Assistente: no tom claro do Assistente (o fundo e a borda do .captain-chip), destacada da publicação e
            logo abaixo da prévia do texto dela (11/12/2026). */}
        {triage && (triage.actDescription || triage.actLabel || triage.summary) && (
          <p className="m-0 flex min-w-0 items-start gap-1.5 rounded-lg border border-(--captain-line) bg-(--captain-soft) px-2.5 py-1.5 text-sm leading-[1.5]">
            <CaptainMark size={16} className="captain-mark mt-0.5 shrink-0" />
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
        {/* Ações da publicação em botões compactos ("Concluir" no azul do botão primário do app); sem processo vinculado,
            buscar e vincular o processo pelo número. O bloco não muda de fundo no hover (11/12/2026). */}
        {((onAction && actions.length > 0) || (unlinked && onFindMatter) || onSuggested) && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {/* Com sugestão do Assistente: o botão na cor do Assistente (o .captain-chip), com a marca dele, primeiro. No hover, o
                mesmo azul um pouco mais escuro (8% do azul do Assistente); ao clicar, encolhe a 97% como os demais botões.
                O `!` vence o fundo do .captain-chip, que fica fora das camadas. */}
            {onSuggested && (
              <button
                type="button"
                onClick={onSuggested}
                className="captain-chip inline-flex h-(--control-h-sm) cursor-pointer items-center gap-1.5 rounded-control-md border px-3.5 text-sm font-medium whitespace-nowrap transition-[background-color,transform] duration-100 ease-out hover:bg-[color-mix(in_oklch,var(--captain-soft),var(--captain-accent)_8%)]! active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
              >
                <CaptainMark size={14} className="" />
                Atividade sugerida
              </button>
            )}
            {onAction &&
              actions.map(({ action, label, danger, primary }) => (
                <Button
                  key={action}
                  size="xs"
                  variant={primary ? 'default' : 'outline'}
                  loading={busy === action}
                  disabled={!!busy && busy !== action}
                  onClick={act(action)}
                  // O `!` vence a cor que o chatwoot.css dá aos botões outline (fora das camadas).
                  className={cn(danger && 'text-destructive! hover:text-destructive!')}
                >
                  {label}
                </Button>
              ))}
            {unlinked && onFindMatter && (
              <Button
                size="xs"
                variant="outline"
                icon={<Icon name="search" />}
                loading={findingMatter}
                disabled={findBusy && !findingMatter}
                onClick={onFindMatter}
                className="sm:ml-auto"
              >
                {findingMatter ? 'Buscando processo…' : 'Buscar e vincular processo'}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
