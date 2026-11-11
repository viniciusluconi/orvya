import { ExpandableSearch } from '@orvya/ui';
import { useUrlState } from '@/lib/useUrlState';
import { TabPanel } from '@orvya/ui';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { Link, useNavigate } from 'react-router-dom';
import { PUBLICATION_STATUS_LABEL } from '@orvya/shared';
import { Icon, Badge, BulkBar, Checkbox, Counter, Banner, Button, Dropdown, EmptyState, IconButton, PageHeader, Pagination, Select, Skeleton, Tabs, Toolbar, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { collectCursorResults } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { useMe, usePerms } from '@/lib/auth';
import { date, dateTime } from '@/lib/format';
import { AssignModal } from './AssignModal';
import { BulkPublicationActivities } from './BulkPublicationActivities';
import { ImportModal } from './ImportModal';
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

/** Publicações — tratamento (doc 01 §3.11): Recebidas → Concluídas | Dispensadas; as que não são do escritório saem do app. */
export default function PublicationsPage() {
  const me = useMe();
  const perms = usePerms();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = useUrlState<Status>('status', 'RECEIVED', (value): value is Status => ['RECEIVED', 'ASSIGNED', 'REJECTED'].includes(value));
  const [q, setQ] = useState(new URLSearchParams(window.location.search).get('q') ?? '');
  const [term, setTerm] = useUrlState('q', '');
  const [period, setPeriod] = useUrlState('period', 'all', (value): value is string => PERIODS.some(period => period.value === value));
  const [assign, setAssign] = useState<Publication | null>(null);
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [activitiesQueue, setActivitiesQueue] = useState<string[]>([]);
  useEffect(() => setQ(term), [term]);
  const canAccess = perms.can('publications.access');
  const noPlan = (me.plan?.limits.publicationNames ?? 0) === 0;

  const counts = useQuery({ queryKey: ['publications', 'counts'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<PublicationCounts>('/publications/counts', undefined, { signal }), enabled: canAccess });
  const { query: list, pagination } = usePagedQuery({
    queryKey: ['publications', 'list', status, term, period],
    queryFn: (page, signal) => api.get<PublicationsPage>('/publications', { status, q: term, period, ...page }, { signal }),
    enabled: canAccess,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['publications'] });

  // Seleção múltipla como na lista de processos. Concluídas não aceitam mudança de situação, então ficam sem
  // seleção; trocar de aba ou de filtro limpa a seleção.
  const selectable = status !== 'ASSIGNED' && !perms.readOnly;
  useEffect(() => setSelected([]), [status, term, period]);
  const allResults = useAllResultsSelection({
    scope: [status, term, period],
    selected,
    onChange: setSelected,
    loadAll: (signal) => collectCursorResults((cursor) => api.get<PublicationsPage>('/publications', { status, q: term, period, cursor, limit: 100 }, { signal }), signal),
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
        if (done < ids.length) toast.loading(`${running(ids.length)}… ${done} de ${ids.length}`, { id: toastId });
      }
    } finally {
      setBulkBusy(false);
    }
    const ok = ids.length - failed.length;
    if (!failed.length) toast.success(`${pubs(ok)} ${ok === 1 ? one : many} com sucesso.`, { id: toastId });
    else if (ok) toast.warning(`${ok} de ${ids.length} publicações ${many}. ${failed.length} não ${failed.length === 1 ? 'pôde ser alterada' : 'puderam ser alteradas'}.`, { id: toastId, description: `${errorText} As que falharam permanecem selecionadas.` });
    else toast.error(failed.length === 1 ? 'A publicação não foi alterada.' : `Nenhuma das ${failed.length} publicações foi alterada.`, { id: toastId, description: errorText });
    setSelected(failed);
    refresh();
  };
  const confirmDiscard = (count: number) =>
    confirm({ title: count > 1 ? `Dispensar ${count} publicações?` : 'Dispensar publicação?', message: count > 1 ? 'Elas ficarão na aba Dispensadas e poderão ser restauradas.' : 'Ela ficará na aba Dispensadas e poderá ser restaurada.', confirmLabel: 'Dispensar' });
  const confirmNotOurs = (count: number) =>
    confirm({
      title: count > 1 ? `Estas ${count} publicações não são do escritório?` : 'Esta publicação não é do escritório?',
      message: `Use quando ${count > 1 ? 'elas chegaram' : 'ela chegou'} por engano (homônimo ou outro advogado). ${count > 1 ? 'As publicações serão excluídas' : 'A publicação será excluída'} do aplicativo e não voltará nas próximas capturas. Esta ação não pode ser desfeita.`,
      confirmLabel: 'Excluir do aplicativo',
      danger: true,
    });
  const bulkActions = [
    ...(status === 'RECEIVED'
      ? [
          { label: 'Adicionar atividades', icon: <Icon name="add_task" size={16} />, onClick: () => setActivitiesQueue([...selected]) },
          { label: 'Concluir', onClick: () => runBulk('complete') },
          { label: 'Dispensar', onClick: async () => (await confirmDiscard(selected.length)) && runBulk('discard') },
        ]
      : [{ label: 'Restaurar', onClick: () => runBulk('restore') }]),
    { label: 'Não é do escritório (excluir)', danger: true, onClick: async () => (await confirmNotOurs(selected.length)) && runBulk('exclude') },
  ];

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: Action }) => api.post(`/publications/${id}/${action}`),
    onMutate: ({ action }) => toast.loading(action === 'discard' ? 'Dispensando publicação…' : action === 'complete' ? 'Concluindo publicação…' : action === 'exclude' ? 'Excluindo publicação do aplicativo…' : 'Restaurando publicação…'),
    onSuccess: (_d, v, id) => {
      toast.success(
        v.action === 'discard'
          ? 'A publicação foi dispensada.'
          : v.action === 'complete'
            ? 'A publicação foi concluída.'
            : v.action === 'exclude'
              ? 'A publicação foi excluída do aplicativo.'
              : 'A publicação voltou para Recebidas.',
        { id },
      );
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  if (!canAccess)
    return (
      <>
        <PageHeader title="Publicações" />
        <EmptyState illustration="lock" title="Você não tem acesso às publicações" description="Seu perfil de acesso não permite ver e tratar publicações. Fale com o administrador do escritório." />
      </>
    );

  const c = counts.data;
  const isEmpty = c && c.RECEIVED + c.ASSIGNED + c.REJECTED === 0;
  const items = list.data?.items ?? [];
  const pageIds = items.map((p) => p.id);
  const pageChecked = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));

  return (
    <>
      <PageHeader
        title="Publicações"
        actions={
          <>
            <Button variant="outline" icon={<Icon name="upload_file" size={16} />} onClick={() => setImporting(true)} disabled={perms.readOnly}>
              Importar
            </Button>
            <IconButton label="Configurar publicações" onClick={() => navigate('/app/publications/settings')}>
              <Icon name="settings" size={18} />
            </IconButton>
          </>
        }
      />
      {noPlan && (
        <Banner action={<Button onClick={() => navigate('/app/plan')}>Conhecer planos</Button>}>
          Módulo exclusivo dos planos pagos. Contrate um plano com nomes de pesquisa para receber publicações automaticamente — a importação manual continua disponível.
        </Banner>
      )}
      {counts.isLoading ? (
        <Skeleton count={4} height={48} />
      ) : isEmpty ? (
        <EmptyState
          illustration="publications"
          title="Receba e trate as publicações do seu escritório"
          description="Cadastre os nomes que deseja acompanhar nos diários oficiais. As publicações chegam aqui para você atribuir a processos, gerar prazos e audiências, ou descartar."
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
          <Tabs<Status> idPrefix="tabs-publicationspage-1"
            value={status}
            onChange={setStatus}
            ariaLabel="Situação das publicações"
            items={(['RECEIVED', 'ASSIGNED', 'REJECTED'] as Status[]).map((k) => ({
              key: k,
              label: k === 'RECEIVED' ? 'Recebidas' : k === 'ASSIGNED' ? 'Concluídas' : 'Dispensadas',
              badge: c && k === 'RECEIVED' ? <Counter value={c[k]} /> : undefined,
            }))}
          /><TabPanel idPrefix="tabs-publicationspage-1" value={status}>
          <Toolbar>
            <form
              className="page-toolbar-group"
              onSubmit={(e) => {
                e.preventDefault();
                setTerm(q.trim());
              }}
            >
              <div style={{ width: 200 }}>
                <Select aria-label="Período" options={PERIODS} value={period} onChange={(e) => setPeriod(e.target.value)} />
              </div>
              <ExpandableSearch inputLabel="Pesquisar publicações" value={q} onChange={(value) => setQ(value)} onClear={() => { setQ(''); setTerm(''); }} />
            </form>
          </Toolbar>
          {list.isLoading ? (
            <Skeleton count={3} height={120} />
          ) : list.isError ? (
            <EmptyState compact illustration={null} title="Não foi possível carregar as publicações" description={errorMessage(list.error)} action={<Button variant="outline" onClick={() => list.refetch()}>Tentar novamente</Button>} />
          ) : items.length === 0 ? (
            term || period !== 'all' ? (
              <EmptyState compact illustration="search" title="Nenhuma publicação encontrada" description="Verifique os filtros selecionados." />
            ) : status === 'RECEIVED' ? (
              <EmptyState compact illustration="alerts-ok" title="Tudo tratado por aqui!" description="Não há publicações aguardando tratamento." />
            ) : (
              <EmptyState compact illustration="publications" title={`Nenhuma publicação ${status === 'ASSIGNED' ? 'concluída' : 'dispensada'}`} />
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
                      size="lg"
                      label="Selecionar todos desta página"
                      checked={pageChecked}
                      indeterminate={!pageChecked && pageIds.some((id) => selected.includes(id))}
                      disabled={bulkBusy || allResults.loading}
                      onCheckedChange={(checked) =>
                        setSelected(checked === true ? [...new Set([...selected, ...pageIds])] : selected.filter((id) => !pageIds.includes(id)))
                      }
                    />
                  </div>
                </>
              )}
              <ul aria-label="Publicações" className="m-0 min-w-0 list-none border-t border-border p-0">
              {items.map((p) => (
                <PublicationListItem
                  key={p.id}
                  p={p}
                  readOnly={perms.readOnly}
                  busy={bulkBusy || (act.isPending && act.variables?.id === p.id)}
                  selection={
                    selectable
                      ? {
                          checked: selected.includes(p.id),
                          disabled: bulkBusy || allResults.loading,
                          onChange: (checked) => setSelected(checked ? [...selected, p.id] : selected.filter((id) => id !== p.id)),
                        }
                      : undefined
                  }
                  onAddActivity={() => setAssign(p)}
                  onComplete={() => act.mutate({ id: p.id, action: 'complete' })}
                  onDiscard={async () => {
                    if (await confirmDiscard(1)) act.mutate({ id: p.id, action: 'discard' });
                  }}
                  onRestore={() => act.mutate({ id: p.id, action: 'restore' })}
                  onNotOurs={async () => {
                    if (await confirmNotOurs(1)) act.mutate({ id: p.id, action: 'exclude' });
                  }}
                />
              ))}
              </ul>
              <Pagination {...pagination} />
            </>
          )}
        </TabPanel></div>
      )}
      {assign && (
        <AssignModal
          publication={assign}
          onClose={() => setAssign(null)}
          onDone={() => {
            setAssign(null);
            refresh();
          }}
        />
      )}
      {activitiesQueue.length > 0 && <BulkPublicationActivities ids={activitiesQueue} onClose={() => setActivitiesQueue([])} onProcessed={id => { setSelected(current => current.filter(item => item !== id)); refresh(); }} />}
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
  readOnly,
  busy,
  selection,
  onAddActivity,
  onComplete,
  onDiscard,
  onRestore,
  onNotOurs,
}: {
  p: Publication;
  readOnly: boolean;
  busy: boolean;
  selection?: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void };
  onAddActivity: () => void;
  onComplete: () => void;
  onDiscard: () => void;
  onRestore: () => void;
  onNotOurs: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const content = useMemo(() => publicationText(p.content), [p.content]);
  const long = content.length > 420;
  const disabled = readOnly || busy;
  return (
    <li className="group/row flex min-w-0 items-start gap-3 border-b border-border px-[var(--size-list-inset)] py-3 hover:bg-list-hover">
      {selection && (
        <Checkbox
          size="lg"
          className="h-8 shrink-0"
          aria-label={`Selecionar publicação de ${date(p.publishedAt)}${p.cnjFormatted ? ` do processo ${p.cnjFormatted}` : ''}`}
          checked={selection.checked}
          disabled={selection.disabled}
          onCheckedChange={(checked) => selection.onChange(checked === true)}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <strong className="inline-flex h-8 items-center">{date(p.publishedAt)}</strong>
            {p.journal && <span className="muted">{p.journal}</span>}
            {p.cnjFormatted && (
              <span className="inline-flex flex-wrap items-center gap-0.5 tabular-nums">
                <Icon name="gavel" size={14} aria-hidden /> {p.cnjFormatted}
              </span>
            )}
            <Badge tone={p.status === 'RECEIVED' ? 'info' : p.status === 'ASSIGNED' ? 'success' : 'neutral'}>{PUBLICATION_STATUS_LABEL[p.status]}</Badge>
          </div>
          {/* Ações no hover (sempre visíveis no toque): três no tratamento, mais o "não é do escritório". */}
          <div className="list-actions pointer-events-none ml-auto flex flex-none items-center translate-x-2 opacity-0 group-hover/row:pointer-events-auto group-hover/row:translate-x-0 group-hover/row:opacity-100 group-focus-within/row:pointer-events-auto group-focus-within/row:translate-x-0 group-focus-within/row:opacity-100 max-md:pointer-events-auto max-md:translate-x-0 max-md:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:translate-x-0 pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100">
            {p.status === 'RECEIVED' && (
              <>
                <IconButton label={p.matter ? `Concluir no processo ${p.matter.label}` : 'Concluir'} variant="ghost" size="icon-sm" onClick={onComplete} disabled={disabled}>
                  <Icon name="done_outline" size={20} />
                </IconButton>
                <IconButton label="Adicionar atividade" variant="ghost" size="icon-sm" onClick={onAddActivity} disabled={disabled}>
                  <Icon name="calendar_add_on" size={20} />
                </IconButton>
                <IconButton label="Dispensar" variant="ghost" size="icon-sm" onClick={onDiscard} disabled={disabled}>
                  <Icon name="check_indeterminate_small" size={20} />
                </IconButton>
              </>
            )}
            {p.status === 'REJECTED' && (
              <IconButton label="Restaurar" variant="ghost" size="icon-sm" onClick={onRestore} disabled={disabled}>
                <Icon name="restart_alt" size={20} />
              </IconButton>
            )}
            {p.status !== 'ASSIGNED' && (
              <Dropdown
                align="end"
                trigger={(tp) => (
                  <IconButton label="Mais ações" variant="ghost" size="icon-sm" disabled={disabled} {...tp}>
                    <Icon name="more_vert" size={20} />
                  </IconButton>
                )}
                items={[{ label: 'Não é do escritório (excluir)', icon: <Icon name="delete" size={16} />, danger: true, onClick: onNotOurs }]}
              />
            )}
          </div>
        </div>
        <p className="m-0 text-sm leading-[1.55] [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground">{content ? expanded || !long ? content : `${content.slice(0, 420)}…` : 'Conteúdo da publicação não informado.'}</p>
        {long && (
          <Button variant="link" size="sm" className="self-start" onClick={() => setExpanded((e) => !e)}>
            {expanded ? 'Mostrar menos' : 'Ler publicação completa'}
          </Button>
        )}
        <div className="flex flex-wrap gap-4 text-sm">
          {p.matter ? (
            <span className="text-primary-text">
              <Link className="font-normal no-underline hover:underline focus-visible:underline" to={`/app/matters/${p.matter.id}`}>
                {[`Ficha ${p.matter.recordNumber}`, p.matter.sublabel || p.cnjFormatted, p.matter.label].filter(Boolean).join(' - ')}
              </Link>
              {p.activitiesCount ? ` · ${p.activitiesCount} atividade(s) criada(s)` : ''}
            </span>
          ) : p.status === 'RECEIVED' && p.matterSuggestion ? (
            // Há processo com o número, mas sem vínculo automático (ex.: mais de um com o mesmo CNJ): a atribuição já o sugere.
            <span className="muted">
              Processo com este número:{' '}
              <Link className="font-normal no-underline hover:underline focus-visible:underline" to={`/app/matters/${p.matterSuggestion.id}`}>
                {[`Ficha ${p.matterSuggestion.recordNumber}`, p.matterSuggestion.label].filter(Boolean).join(' - ')}
              </Link>
            </span>
          ) : (
            p.status === 'RECEIVED' && p.cnjNumber && <span className="muted">Nenhum processo cadastrado com este número.</span>
          )}
          {p.treatedByName && p.treatedAt && (
            <span className="muted">
              {p.status === 'ASSIGNED' ? 'Concluída' : 'Dispensada'} por {p.treatedByName} em {dateTime(p.treatedAt)}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

/** Converte o conteúdo importado em texto e elimina linhas vazias acumuladas. */
function publicationText(value: string): string {
  let text = value;
  if (/<\/?(?:p|div|span|br|table|td|tr|ul|ol|li|h[1-6]|script|style)\b/i.test(text)) {
    const template = document.createElement('template');
    template.innerHTML = text;
    const fragment = template.content;
    fragment.querySelectorAll('script, style, template').forEach((node) => node.remove());
    fragment.querySelectorAll('br').forEach((node) => node.replaceWith('\n'));
    fragment.querySelectorAll('p, div, tr, li, h1, h2, h3, h4, h5, h6').forEach((node) => node.append('\n'));
    text = fragment.textContent ?? '';
  }
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n(?:[ \t]*\n)+/g, '\n\n').trim();
}
