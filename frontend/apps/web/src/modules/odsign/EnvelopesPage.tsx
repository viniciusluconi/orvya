import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  activeFilters,
  Autocomplete,
  Banner,
  Button,
  Chip,
  COLUMN_WIDTH,
  EmptyState,
  FilterButton,
  FilterChips,
  FilterSection,
  Icon,
  IconButton,
  REFRESH_BUTTON,
  PageHeader,
  Pagination,
  RowMenu,
  SearchField,
  PageLoading,
  Sub,
  useToast,
  type AcOption,
  type FilterGroup,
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
import { envelopePath, ODSIGN_KEY, useFolderCounts, useOdsignConnection, type EnvelopeItem } from './api';
import { SITUATIONS, type Situation } from './labels';
import { DateTimeCell, StatusCell } from './parts';
import { useEnvelopeActions } from './useEnvelopeActions';
import { ConnectionBanner } from './ConnectionBanner';
import { NotConnected } from './NotConnected';
import { OdsignLogo } from './OdsignLogo';

type Sort = { key: string; dir: 'asc' | 'desc' };
const SITUATION_KEYS: string[] = SITUATIONS.map((s) => s.value);
/** Processo vinculado: o código e o nome (para a etiqueta) no mesmo rascunho do painel. */
const MATTER_FIELDS = ['matterId', 'matterLabel'] as const;
/** Remetente numa caixa só: marcada, a lista mostra os enviados pelo Orvya pela pessoa. */
const SENDER_GROUP: FilterGroup = {
  key: 'sender',
  title: 'Remetente',
  multiple: true,
  options: [{ value: 'mine', label: 'Enviados por mim' }],
};

function matterField(draft: Record<string, string>, set: (patch: Record<string, string>) => void) {
  return (
    <FilterSection title="Processo">
      <Autocomplete
        aria-label="Filtrar por processo"
        placeholder="Todos os processos"
        value={draft.matterId ? { id: draft.matterId, label: draft.matterLabel } : null}
        onChange={(o) => set({ matterId: o?.id ?? '', matterLabel: o?.label ?? '' })}
        load={suggest('matter')}
      />
    </FilterSection>
  );
}

/**
 * Vínculo abaixo do assunto, em 12 px: o ícone fica numa caixa da altura da linha (16 px), centrado no texto, e continua
 * na primeira linha quando o nome quebra (no celular, por exemplo).
 */
const LINK_ITEM = 'inline-flex min-w-0 items-start gap-1';
const LINK_ICON = 'flex h-4 shrink-0 items-center [&_svg]:size-3';

/**
 * Assunto, destinatários e os vínculos do Orvya. O contato vinculado só aparece quando não é um dos destinatários (o
 * nome já está em "Para:"), para a linha não repetir o mesmo nome.
 */
function EnvelopeName({ e }: { e: EnvelopeItem }) {
  const recipients = e.recipientsText.toLocaleLowerCase('pt-BR');
  const contact =
    e.contact && !recipients.includes(e.contact.name.toLocaleLowerCase('pt-BR')) ? e.contact : null;
  return (
    <>
      <Link
        to={envelopePath(e.id)}
        className="font-medium text-foreground no-underline underline-offset-2 hover:text-foreground hover:underline"
        onClick={(ev) => ev.stopPropagation()}
      >
        {e.subject}
      </Link>
      <Sub>{e.recipientsText ? `Para: ${e.recipientsText}` : 'Sem destinatários'}</Sub>
      {(contact || e.matter || e.deletedBy?.name) && (
        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs leading-4 text-muted-foreground">
          {contact && (
            <span className={LINK_ITEM}>
              <span aria-hidden className={LINK_ICON}>
                <Icon name="user" size="xs" />
              </span>
              <span>
                <span className="sr-only">Contato: </span>
                {contact.name}
              </span>
            </span>
          )}
          {e.matter && (
            <span className={LINK_ITEM}>
              <span aria-hidden className={LINK_ICON}>
                <Icon name="folder" size="xs" />
              </span>
              <span>
                <span className="sr-only">Processo: </span>
                {e.matter.title}
              </span>
            </span>
          )}
          {e.deletedBy?.name && (
            <span className={LINK_ITEM}>
              <span aria-hidden className={LINK_ICON}>
                <Icon name="trash-alt" size="xs" />
              </span>
              <span>{`Excluído por ${e.deletedBy.name}`}</span>
            </span>
          )}
        </span>
      )}
    </>
  );
}

/**
 * Assinatura digital: o espelho da conta ODSign do escritório numa lista só, sem as pastas do app do ODSign. A
 * página abre sempre em todos os envelopes; a busca e um botão de filtros (situação, enviados por mim e processo)
 * recortam a lista. O contato não entra no filtro: a aba Assinaturas do contato e a busca pelos destinatários cobrem.
 * A situação vai no endereço (`?situacao=`, e o `?pasta=` dos links antigos), para os atalhos da Área de trabalho;
 * Excluídos é uma das situações. Cada linha tem o botão principal da situação e o menu Mais ações, só com o que funciona
 * pelo Orvya.
 */
export default function EnvelopesPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const perms = usePerms();
  const [params, setParams] = useSearchParams();
  const connection = useOdsignConnection();
  const connected = !!connection.data?.connected;
  // Com a conexão parada (reconectar, conta parada, desfeita no ODSign), o espelho continua: a lista abre com o aviso.
  const hasMirror = connected || !!connection.data?.status;
  const situationParam = params.get('situacao') ?? params.get('pasta');
  const situation = (situationParam && SITUATION_KEYS.includes(situationParam) ? situationParam : '') as
    Situation | '';
  const deleted = situation === 'deleted';
  const counts = useFolderCounts(hasMirror);
  const [q, setQ] = useState('');
  const [sender, setSender] = useState<'all' | 'mine'>('all');
  const [matter, setMatter] = useState<AcOption | null>(null);
  // A ordem padrão da API, explícita: o título da coluna (e o seletor do celular) mostra a ordem de verdade.
  const [sort, setSort] = useState<Sort>({ key: 'updated', dir: 'desc' });
  const dq = useDebounced(q);
  const actions = useEnvelopeActions({ connected });

  // Sem recorte de data: a lista vem da alteração mais recente para a mais antiga, e a paginação cuida do resto.
  const filters = {
    folder: situation || 'all',
    q: dq || undefined,
    period: 'all',
    sender,
    matterId: matter?.id,
    sort: sort.key,
    dir: sort.dir,
  };
  const narrowed = !!(dq || sender !== 'all' || matter);
  const hasFilters = narrowed || !!situation;
  const {
    query: list,
    rows,
    total,
    pagination,
  } = usePagedQuery({
    queryKey: ['odsign', 'envelopes', filters],
    queryFn: (page, signal) =>
      api.get<{ items: EnvelopeItem[]; nextCursor: string | null; total: number }>(
        '/odsign/envelopes',
        { ...filters, ...page },
        { signal },
      ),
    enabled: connection.isSuccess,
  });

  const sync = useMutation({
    mutationFn: () => api.post<{ imported: number; updated: number }>('/odsign/sync'),
    onMutate: () => toast.loading('Conferindo os envelopes no ODSign…', { id: 'odsign-sync' }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ODSIGN_KEY });
      const changed = r.imported + r.updated;
      toast.success(
        changed
          ? `Lista atualizada: ${r.imported} novo(s) e ${r.updated} alterado(s).`
          : 'A lista já estava em dia com o ODSign.',
        { id: 'odsign-sync' },
      );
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

  /** A situação fica no endereço, sem criar um passo no histórico a cada troca de filtro. */
  const setSituation = (next: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete('pasta');
        if (next) n.set('situacao', next);
        else n.delete('situacao');
        return n;
      },
      { replace: true },
    );
  const clearFilters = () => {
    setQ('');
    setSituation('');
    setSender('all');
    setMatter(null);
  };

  // Situações com o total de cada uma (sem os demais filtros), como os números das pastas do app do ODSign.
  const groups: FilterGroup[] = [
    {
      key: 'situation',
      title: 'Situação',
      options: [
        { value: '', label: 'Todas', count: counts.data?.all },
        ...SITUATIONS.map((s) => ({ value: s.value, label: s.label, count: counts.data?.[s.value] })),
      ],
    },
    SENDER_GROUP,
  ];
  const filterValue = {
    situation,
    sender: sender === 'all' ? '' : sender,
    matterId: matter?.id ?? '',
    matterLabel: matter?.label ?? '',
  };

  if (connection.isLoading) return <PageLoading />;
  if (connection.isError) return <ErrorCard error={connection.error} onRetry={() => connection.refetch()} />;
  if (!hasMirror)
    return (
      <NotConnected
        canManage={!!connection.data?.canManage}
        available={connection.data?.oauthAvailable !== false}
        provision={connection.data?.provision}
      />
    );

  const lastSyncAt = connection.data?.lastSyncAt;
  const newEnvelope = (
    <Button
      icon={<Icon name="paper-plane" />}
      disabled={perms.readOnly}
      title={perms.readOnly ? 'Escritório em modo somente leitura' : undefined}
      onClick={() => navigate('/app/odsign/new')}
    >
      Enviar para assinatura
    </Button>
  );
  const clear = (label: string) => (
    <Button variant="outline" onClick={clearFilters}>
      {label}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-x-3">
            Assinatura digital
            {/* Logotipo do ODSign depois do título (decorativo), monocromático no cinza claro (neutral-400) e com o símbolo
                na altura das maiúsculas do título (20 px de caixa, 17 px de símbolo; desde 16/12/2026, antes 14 px e nas
                cores da marca), centrado pelo meio do símbolo. */}
            <OdsignLogo mono className="h-5 text-[color:var(--identity-neutral-400)]" />
          </span>
        }
        actions={
          <>
            {/* Só ícone, como os botões do cabeçalho do app (IconButton padrão: redondo, sem fundo e com o fundo de
                hover); o nome fica na dica e no leitor de tela. */}
            <IconButton
              label="Exportar CSV"
              icon={<Icon name="download" />}
              onClick={() =>
                toast
                  .promise(api.download('/odsign/envelopes/export', filters, 'envelopes.csv'), {
                    loading: 'Gerando o CSV…',
                    success: 'CSV baixado.',
                  })
                  .catch(() => undefined)
              }
            />
            {connection.data?.canManage && (
              <IconButton label="Configurações do ODSign" onClick={() => navigate('/app/odsign/settings')}>
                <Icon name="cog" />
              </IconButton>
            )}
            {newEnvelope}
          </>
        }
      />
      <ConnectionBanner connection={connection.data} />
      {importing && (
        <Banner tone="progress" title="Importando os envelopes da conta ODSign" className="mb-4" />
      )}
      <div className="stack-sm">
        <SearchField
          inputLabel="Pesquisar envelopes"
          placeholder="Pesquisar envelopes"
          value={q}
          onChange={setQ}
          onClear={() => setQ('')}
          filters={
            <>
              <FilterButton
                title="Filtros dos envelopes"
                groups={groups}
                fields={matterField}
                fieldKeys={MATTER_FIELDS}
                value={filterValue}
                count={activeFilters(groups, filterValue).length + (matter ? 1 : 0)}
                onApply={(next) => {
                  setSituation(next.situation ?? '');
                  setSender(next.sender === 'mine' ? 'mine' : 'all');
                  setMatter(next.matterId ? { id: next.matterId, label: next.matterLabel } : null);
                }}
              />
              {hasFilters && (
                <Button variant="link" size="sm" onClick={clearFilters}>
                  Limpar filtros
                </Button>
              )}
            </>
          }
        />
        <FilterChips
          groups={groups}
          value={filterValue}
          onRemove={(key) => (key === 'situation' ? setSituation('') : setSender('all'))}
        >
          {matter && <Chip filter onRemove={() => setMatter(null)}>{`Processo: ${matter.label}`}</Chip>}
        </FilterChips>
        {/* O total e, ao lado, quando a lista foi atualizada, com o Atualizar para conferir na hora. */}
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>
            {total} {total === 1 ? 'envelope' : 'envelopes'}
          </span>
          {(lastSyncAt || connected) && (
            <span className="inline-flex items-center gap-1">
              <span aria-live="polite">
                {sync.isPending ? 'Atualizando…' : lastSyncAt ? `Atualizado ${relative(lastSyncAt)}` : ''}
              </span>
              {connected && (
                <IconButton
                  label="Atualizar"
                  size="icon-xs"
                  className={REFRESH_BUTTON}
                  loading={sync.isPending}
                  onClick={() => sync.mutate()}
                >
                  <Icon name="sync-alt" />
                </IconButton>
              )}
            </span>
          )}
        </div>
        <BulkTable<EnvelopeItem>
          caption={deleted ? 'Envelopes excluídos' : 'Envelopes'}
          rows={rows}
          rowKey={(e) => e.id}
          // Caixa de seleção em cada linha e as ações em lote; trocar a busca ou um filtro limpa a seleção.
          getRowLabel={(e) => e.subject}
          bulkActions={actions.bulk}
          selectionScope={{ situation, q: dq, sender, matterId: matter?.id }}
          selectionTotal={total}
          loadAll={(signal) =>
            collectCursorResults(
              (cursor) =>
                api.get<{ items: EnvelopeItem[]; nextCursor: string | null }>(
                  '/odsign/envelopes',
                  { ...filters, cursor, limit: 100 },
                  { signal },
                ),
              signal,
            )
          }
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
              key: 'subject',
              header: 'Nome',
              sortable: true,
              render: (e) => <EnvelopeName e={e} />,
            },
            {
              key: 'status',
              header: 'Estado',
              sortable: true,
              // Mais larga que o selo padrão: embaixo vem "Aguardando" com o nome de quem está na vez, que cabe numa
              // linha nos nomes de até ~4 palavras (nomes maiores quebram).
              width: 296,
              render: (e) => <StatusCell e={e} />,
            },
            // Nos excluídos, a data (e a ordem) é a da exclusão.
            deleted
              ? {
                  key: 'updated',
                  header: 'Excluído em',
                  sortable: true,
                  width: COLUMN_WIDTH.dateTime,
                  render: (e) => <DateTimeCell value={e.deletedAt ?? null} />,
                }
              : {
                  key: 'updated',
                  header: 'Última alteração',
                  sortable: true,
                  width: COLUMN_WIDTH.dateTime,
                  render: (e) => <DateTimeCell value={e.updatedAt} />,
                },
          ]}
          actions={(e) => {
            const main = actions.primary(e);
            return (
              <div className="flex items-center gap-1">
                {main && (
                  <IconButton label={main.label} onClick={main.run}>
                    <Icon name={main.icon} />
                  </IconButton>
                )}
                {/* O menu não repete o botão principal da linha. */}
                <RowMenu
                  items={actions.menu(e, { withPrimary: true })}
                  label={`Mais ações de ${e.subject}`}
                />
              </div>
            );
          }}
          empty={
            !hasFilters ? (
              <EmptyState
                compact
                illustration="documents"
                title="Nenhum envelope ainda"
                action={newEnvelope}
              />
            ) : deleted && !narrowed ? (
              <EmptyState
                compact
                illustration="documents"
                title="Nenhum envelope excluído"
                action={clear('Ver todos os envelopes')}
              />
            ) : (
              <EmptyState
                compact
                filtered
                title="Nenhum envelope encontrado"
                action={clear('Limpar filtros')}
              />
            )
          }
        />
        <Pagination {...pagination} />
      </div>
      {actions.dialogs}
    </>
  );
}
