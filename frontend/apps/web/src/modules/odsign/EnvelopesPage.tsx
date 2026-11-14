import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  activeFilters, Autocomplete, Banner, Button, Chip, COLUMN_WIDTH, EmptyState, FilterButton, FilterChips, FilterSection, Icon, IconButton, PageHeader, Pagination, RowMenu,
  SearchField, SecondarySidebar, Spinner, Sub, TableCount, Tooltip, useToast, type AcOption, type FilterGroup, type TabItem,
} from '@orvya/ui';
import { BulkTable } from '@/components/BulkTable';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { collectCursorResults } from '@/lib/bulkSelection';
import { suggest } from '@/lib/lookups';
import { useDebounced } from '@/lib/useDebounced';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { relative } from '@/lib/format';
import { envelopePath, ODSIGN_KEY, useFolderCounts, useOdsignConnection, type EnvelopeItem, type Folder } from './api';
import { FOLDERS, PERIOD_OPTIONS, STATUS_FILTER_OPTIONS } from './labels';
import { DateTimeCell, StatusCell } from './parts';
import { useEnvelopeActions } from './useEnvelopeActions';
import { NotConnected } from './NotConnected';

type Sort = { key: string; dir: 'asc' | 'desc' };
const FOLDER_KEYS = FOLDERS.map((f) => f.key);

/** Filtros dos envelopes num só botão: última alteração, remetente e estado (vários). */
const ENVELOPE_GROUPS: FilterGroup[] = [
  { key: 'period', title: 'Última alteração', options: PERIOD_OPTIONS.map((o) => (o.value === 'all' ? { ...o, value: '' } : o)) },
  { key: 'sender', title: 'Remetente', options: [{ value: '', label: 'Todos os remetentes' }, { value: 'mine', label: 'Enviados por mim' }] },
  { key: 'status', title: 'Estado', multiple: true, options: STATUS_FILTER_OPTIONS },
];
/** Na pasta Excluídos, o período é o da exclusão. */
const DELETED_GROUPS: FilterGroup[] = ENVELOPE_GROUPS.map((g) => (g.key === 'period' ? { ...g, title: 'Data da exclusão' } : g));
/** Contato e processo vinculados: o código e o nome (para a etiqueta) no mesmo rascunho do painel. */
const LINK_FIELDS = ['contactId', 'contactLabel', 'matterId', 'matterLabel'] as const;

function envelopeFields(draft: Record<string, string>, set: (patch: Record<string, string>) => void) {
  return (
    <>
      <FilterSection title="Contato">
        <Autocomplete aria-label="Filtrar por contato" placeholder="Todos os contatos" value={draft.contactId ? { id: draft.contactId, label: draft.contactLabel } : null} onChange={(o) => set({ contactId: o?.id ?? '', contactLabel: o?.label ?? '' })} load={suggest('contact')} />
      </FilterSection>
      <FilterSection title="Processo">
        <Autocomplete aria-label="Filtrar por processo" placeholder="Todos os processos" value={draft.matterId ? { id: draft.matterId, label: draft.matterLabel } : null} onChange={(o) => set({ matterId: o?.id ?? '', matterLabel: o?.label ?? '' })} load={suggest('matter')} />
      </FilterSection>
    </>
  );
}

/**
 * ODSign › Envelopes: o espelho da conta ODSign do escritório, no formato da lista do app do ODSign (pastas, busca,
 * período, remetente e estado; Nome com "Para:", Estado com a barra de progresso, Última alteração e o botão
 * principal conforme a situação), com os componentes do Orvya.
 */
export default function EnvelopesPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const perms = usePerms();
  const [params, setParams] = useSearchParams();
  const connection = useOdsignConnection();
  const connected = !!connection.data?.connected;
  const folderParam = params.get('pasta') as Folder | null;
  const folder: Folder = folderParam && FOLDER_KEYS.includes(folderParam) ? folderParam : 'all';
  const counts = useFolderCounts(connected);
  const [q, setQ] = useState('');
  const [period, setPeriod] = useState('6m');
  const [sender, setSender] = useState<'all' | 'mine'>('all');
  const [statuses, setStatuses] = useState<string[]>([]);
  const [contact, setContact] = useState<AcOption | null>(null);
  const [matter, setMatter] = useState<AcOption | null>(null);
  const [sort, setSort] = useState<Sort | null>(null);
  const dq = useDebounced(q);
  const actions = useEnvelopeActions({ connected });

  const filters = {
    folder, q: dq || undefined, period, sender, status: statuses.length ? statuses.join(',') : undefined,
    contactId: contact?.id, matterId: matter?.id, sort: sort?.key, dir: sort?.dir,
  };
  const hasFilters = !!(dq || period !== '6m' || sender !== 'all' || statuses.length || contact || matter);
  const { query: list, rows, total, pagination } = usePagedQuery({
    queryKey: ['odsign', 'envelopes', filters],
    queryFn: (page, signal) => api.get<{ items: EnvelopeItem[]; nextCursor: string | null; total: number }>('/odsign/envelopes', { ...filters, ...page }, { signal }),
    enabled: connection.isSuccess,
  });

  const sync = useMutation({
    mutationFn: () => api.post<{ imported: number; updated: number }>('/odsign/sync'),
    onMutate: () => toast.loading('Conferindo os envelopes no ODSign…', { id: 'odsign-sync' }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ODSIGN_KEY });
      const changed = r.imported + r.updated;
      toast.success(changed ? `Lista atualizada: ${r.imported} novo(s) e ${r.updated} alterado(s).` : 'A lista já estava em dia com o ODSign.', { id: 'odsign-sync' });
    },
    onError: (e) => toast.error(errorMessage(e), { id: 'odsign-sync' }),
  });

  // Primeira abertura depois de conectar: a importação roda em segundo plano; a lista se atualiza sozinha por um tempo.
  const importing = connected && !connection.data?.lastSyncAt;
  useEffect(() => {
    if (!importing) return;
    const timer = setInterval(() => qc.invalidateQueries({ queryKey: ODSIGN_KEY }), 5000);
    return () => clearInterval(timer);
  }, [importing, qc]);

  const clearFilters = () => { setQ(''); setPeriod('6m'); setSender('all'); setStatuses([]); setContact(null); setMatter(null); };
  // Rascunho do painel único: "Qualquer data" e "Todos os remetentes" são as opções que limpam o grupo.
  const filterValue = {
    period: period === 'all' ? '' : period, sender: sender === 'all' ? '' : sender, status: statuses.join(','),
    contactId: contact?.id ?? '', contactLabel: contact?.label ?? '', matterId: matter?.id ?? '', matterLabel: matter?.label ?? '',
  };
  const folderLabel = FOLDERS.find((f) => f.key === folder)!.label;
  const groups = folder === 'deleted' ? DELETED_GROUPS : ENVELOPE_GROUPS;
  // O contador das pastas é o mesmo das abas e dos itens do menu secundário (`count`).
  const items: TabItem<Folder>[] = FOLDERS.map((f) => ({
    key: f.key,
    label: f.label,
    count: ['action', 'drafts', 'expiring'].includes(f.key) && counts.data?.[f.key] ? counts.data[f.key] : undefined,
  }));

  if (connection.isLoading) return <Spinner />;
  if (connection.isError) return <ErrorCard error={connection.error} onRetry={() => connection.refetch()} />;
  if (!connected) return <NotConnected canManage={!!connection.data?.canManage} />;

  const newEnvelope = (
    <Button icon={<Icon name="send" />} disabled={perms.readOnly} title={perms.readOnly ? 'Escritório em modo somente leitura' : undefined} onClick={() => navigate('/app/odsign/new')}>
      Enviar para assinatura
    </Button>
  );

  return (
    <>
      <PageHeader
        title="ODSign"
        subtitle="Envelopes de assinatura eletrônica da conta ODSign do escritório."
        actions={
          <>
            {/* Só ícone, como a engrenagem das configurações; o nome fica na dica e no leitor de tela. */}
            <IconButton label="Atualizar" variant="outline" icon={<Icon name="refresh" />} loading={sync.isPending} onClick={() => sync.mutate()} />
            <IconButton
              label="Exportar CSV"
              variant="outline"
              icon={<Icon name="download" />}
              onClick={() => toast.promise(api.download('/odsign/envelopes/export', filters, 'envelopes.csv'), { loading: 'Gerando o CSV…', success: 'CSV baixado.' }).catch(() => undefined)}
            />
            {connection.data?.canManage && (
              <IconButton label="Configurações do ODSign" variant="outline" onClick={() => navigate('/app/odsign/settings')}><Icon name="settings" /></IconButton>
            )}
            {newEnvelope}
          </>
        }
      />
      {connection.data?.status === 'INVALID' && (
        <Banner tone="danger" title="O ODSign recusou o token da integração" className="mb-4" action={connection.data.canManage ? <Button size="sm" onClick={() => navigate('/app/odsign/settings')}>Conectar novo token</Button> : undefined}>
          {connection.data.canManage ? 'Envios e downloads estão parados até um novo token ser conectado.' : 'Envios e downloads estão parados. Peça a um administrador do escritório para conectar um novo token.'}
        </Banner>
      )}
      {importing && (
        <Banner tone="progress" title="Importando os envelopes da conta ODSign" className="mb-4">
          Os envelopes que o token alcança aparecem aqui em instantes. Os próximos chegam pelos webhooks e pela conferência a cada 30 minutos.
        </Banner>
      )}
      <SecondarySidebar ariaLabel="Pastas de envelopes" items={items} value={folder} onChange={(key) => setParams((p) => { const n = new URLSearchParams(p); if (key === 'all') n.delete('pasta'); else n.set('pasta', key); return n; })}>
        <h2 className="m-0 font-heading text-xl font-semibold">{folderLabel}</h2>
        <SearchField
          inputLabel="Pesquisar envelopes"
          placeholder="Pesquisar envelopes"
          value={q}
          onChange={setQ}
          onClear={() => setQ('')}
          filters={
            <>
              <FilterButton title="Filtros dos envelopes" groups={groups} fields={envelopeFields} fieldKeys={LINK_FIELDS} value={filterValue} count={activeFilters(groups, filterValue).length + [contact, matter].filter(Boolean).length} onApply={(next) => {
                setPeriod(next.period || 'all');
                setSender(next.sender === 'mine' ? 'mine' : 'all');
                setStatuses(next.status ? next.status.split(',') : []);
                setContact(next.contactId ? { id: next.contactId, label: next.contactLabel } : null);
                setMatter(next.matterId ? { id: next.matterId, label: next.matterLabel } : null);
              }} />
              {hasFilters && <Button variant="link" size="sm" onClick={clearFilters}>Limpar filtros</Button>}
            </>
          }
        />
        <FilterChips groups={groups} value={filterValue} onRemove={(key) => (key === 'period' ? setPeriod('all') : key === 'sender' ? setSender('all') : setStatuses([]))}>
          {contact && <Chip filter onRemove={() => setContact(null)}>{`Contato: ${contact.label}`}</Chip>}
          {matter && <Chip filter onRemove={() => setMatter(null)}>{`Processo: ${matter.label}`}</Chip>}
        </FilterChips>
        <TableCount>
          {total} {total === 1 ? 'envelope' : 'envelopes'}
          {connection.data?.lastSyncAt && <span className="text-muted-foreground"> · conferido no ODSign {relative(connection.data.lastSyncAt)}</span>}
        </TableCount>
        <BulkTable<EnvelopeItem>
          caption={folderLabel}
          rows={rows}
          rowKey={(e) => e.id}
          // Caixa de seleção em cada linha e as ações em lote; trocar de pasta ou de filtro limpa a seleção.
          getRowLabel={(e) => e.subject}
          bulkActions={actions.bulk}
          selectionScope={{ folder, q: dq, period, sender, statuses, contactId: contact?.id, matterId: matter?.id }}
          selectionTotal={total}
          loadAll={(signal) => collectCursorResults((cursor) => api.get<{ items: EnvelopeItem[]; nextCursor: string | null }>('/odsign/envelopes', { ...filters, cursor, limit: 100 }, { signal }), signal)}
          onBulkComplete={() => qc.invalidateQueries({ queryKey: ODSIGN_KEY })}
          loading={list.isLoading}
          refreshing={list.isFetching && !list.isLoading}
          error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
          onRowClick={(e) => navigate(envelopePath(e.id))}
          rowLabel={(e) => `Abrir envelope ${e.subject}`}
          sort={sort}
          onSort={setSort}
          actionsVisibility="always"
          columns={[
            {
              key: 'subject', header: 'Nome', sortable: true, width: COLUMN_WIDTH.primary,
              render: (e) => (
                <>
                  <Link to={envelopePath(e.id)} className="font-normal text-foreground no-underline underline-offset-2 hover:text-foreground hover:underline" onClick={(ev) => ev.stopPropagation()}>{e.subject}</Link>
                  <Sub>
                    {e.recipientsText ? `Para: ${e.recipientsText}` : 'Sem destinatários'}
                    {(e.contact || e.matter) && (
                      <span className="ml-2 inline-flex items-center gap-1">
                        <Icon name="link" size="xs" aria-hidden />
                        {[e.contact?.name, e.matter?.title].filter(Boolean).join(' · ')}
                      </span>
                    )}
                    {e.deletedBy?.name && (
                      <span className="ml-2 inline-flex items-center gap-1">
                        <Icon name="delete" size="xs" aria-hidden />
                        {`Excluído por ${e.deletedBy.name}`}
                      </span>
                    )}
                  </Sub>
                </>
              ),
            },
            { key: 'status', header: 'Estado', sortable: true, render: (e) => <StatusCell e={e} /> },
            // Na pasta Excluídos, a data (e a ordem) é a da exclusão.
            folder === 'deleted'
              ? { key: 'updated', header: 'Excluído em', sortable: true, width: COLUMN_WIDTH.dateTime, render: (e) => <DateTimeCell value={e.deletedAt ?? null} /> }
              : { key: 'updated', header: 'Última alteração', sortable: true, width: COLUMN_WIDTH.dateTime, render: (e) => <DateTimeCell value={e.updatedAt} /> },
          ]}
          actions={(e) => {
            const main = actions.primary(e);
            return (
              <div className="flex items-center gap-1">
                {main && (
                  <Tooltip content={main.label === 'Assinar' ? 'Abre o envelope no ODSign para você assinar' : undefined}>
                    <Button variant="outline" className="min-w-24" onClick={main.run}>{main.label}</Button>
                  </Tooltip>
                )}
                <RowMenu items={actions.menu(e)} label={`Mais ações de ${e.subject}`} />
              </div>
            );
          }}
          empty={
            folder === 'deleted' && !hasFilters
              ? <EmptyState compact illustration="documents" title="Nenhum envelope excluído" description="Os envelopes excluídos do Orvya ficam aqui e voltam para as pastas com Restaurar. A data é a da exclusão e começa em Últimos 6 meses: troque para Qualquer data para ver os mais antigos." />
              : hasFilters || folder !== 'all'
              ? <EmptyState compact illustration="filter" title="Nenhum envelope encontrado" description="Confira a pasta e os filtros. A data começa em Últimos 6 meses: troque para Qualquer data para ver os antigos." />
              : <EmptyState compact illustration="documents" title="Nenhum envelope ainda" description="Envie um documento para assinatura: os envelopes enviados pelo Orvya e os da conta ODSign aparecem aqui." action={newEnvelope} />
          }
        />
        <Pagination {...pagination} />
      </SecondarySidebar>
      {actions.dialogs}
    </>
  );
}
