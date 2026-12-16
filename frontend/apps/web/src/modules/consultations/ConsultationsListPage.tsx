import { collectCursorResults } from '@/lib/bulkSelection';
import { BulkTable as Table } from '@/components/BulkTable';
import { Tooltip, COLUMN_WIDTH } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { SearchField } from '@orvya/ui';
import { useDebounced } from '@/lib/useDebounced';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Icon,
  RowMenu,
  Autocomplete,
  Button,
  Checkbox,
  Chip,
  DateInput,
  EmptyState,
  FilterButton,
  FilterChips,
  FilterPanel,
  FilterSection,
  PageHeader,
  Pagination,
  RadioGroup,
  Sub,
  TableCount,
  type AcOption,
  type Column,
} from '@orvya/ui';
import { api } from '@/lib/api';
import { date, relative } from '@/lib/format';
import { suggest } from '@/lib/lookups';
import { useQuickAdd } from '@/app/quickAdd';
import { WAITING_ON_LABEL, type ConsultationListItem, type ConsultationsPage, type WaitingOn } from './types';
import { WaitingBadge } from './WaitingBadge';
import { useTags } from '../tags/api';
import { TagChips, TagDot } from '../tags/TagChips';
import { useTagPrompt } from '../tags/useTagPrompt';
import { titleCell } from '@/modules/matters/styles';

import { AddButton } from '@/components/AddButton';
const STATUS = [
  { value: 'ACTIVE', label: 'Ativos' },
  { value: 'CLOSED', label: 'Encerrados' },
  { value: 'ALL', label: 'Todos' },
] as const;
type Status = (typeof STATUS)[number]['value'];

type Waiting = '' | WaitingOn | 'NONE';
const WAITING: { value: Waiting; label: string }[] = [
  { value: '', label: 'Todos' },
  { value: 'CLIENT', label: WAITING_ON_LABEL.CLIENT },
  { value: 'OFFICE', label: WAITING_ON_LABEL.OFFICE },
  { value: 'NONE', label: 'Sem espera' },
];

interface ConsultationFilters {
  status: Status;
  client: AcOption | null;
  from: string | null;
  to: string | null;
  waitingOn: Waiting;
  tagIds: string[];
}

/** Painel único dos filtros dos atendimentos: situação, período de criação e cliente, aplicados juntos. */
function ConsultationFiltersPanel({
  value,
  onApply,
  onCancel,
}: {
  value: ConsultationFilters;
  onApply: (next: ConsultationFilters) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const set = (patch: Partial<ConsultationFilters>) => setDraft((current) => ({ ...current, ...patch }));
  const tags = useTags();
  return (
    <FilterPanel className="w-[560px]" onCancel={onCancel} onApply={() => onApply(draft)}>
      <FilterSection title="Situação">
        <RadioGroup
          ariaLabel="Situação"
          value={draft.status}
          onChange={(status) => set({ status })}
          options={STATUS.map((x) => ({ value: x.value, label: x.label }))}
        />
      </FilterSection>
      <FilterSection title="De quem é a vez">
        <RadioGroup<Waiting>
          ariaLabel="De quem é a vez"
          value={draft.waitingOn}
          onChange={(waitingOn) => set({ waitingOn })}
          options={WAITING}
        />
      </FilterSection>
      <div className="grid grid-cols-2 items-start gap-3 max-sm:grid-cols-1">
        <FilterSection title="Criados">
          <div className="grid grid-cols-2 gap-2">
            <DateInput
              aria-label="Criados a partir de"
              placeholder="De"
              value={draft.from}
              onChange={(from) => set({ from })}
            />
            <DateInput
              aria-label="Criados até"
              placeholder="Até"
              value={draft.to}
              onChange={(to) => set({ to })}
            />
          </div>
        </FilterSection>
        <FilterSection title="Cliente">
          <Autocomplete
            aria-label="Cliente"
            placeholder="Todos os clientes"
            value={draft.client}
            onChange={(client) => set({ client })}
            load={suggest('contact')}
          />
        </FilterSection>
      </div>
      {!!tags.data?.length && (
        <FilterSection title="Etiquetas">
          <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label="Etiquetas">
            {tags.data.map((tag) => (
              <Checkbox
                key={tag.id}
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <TagDot color={tag.color} />
                    {tag.name}
                  </span>
                }
                checked={draft.tagIds.includes(tag.id)}
                onCheckedChange={(checked) =>
                  set({
                    tagIds:
                      checked === true ? [...draft.tagIds, tag.id] : draft.tagIds.filter((x) => x !== tag.id),
                  })
                }
              />
            ))}
          </div>
        </FilterSection>
      )}
    </FilterPanel>
  );
}

/** Lista de atendimentos (doc 01 §3.14): status, cliente, período; colunas Assunto | Clientes | Último registro | Responsável. */
export default function ConsultationsListPage() {
  const navigate = useNavigate();
  const quickAdd = useQuickAdd();
  const [status, setStatus] = useState<Status>('ACTIVE');
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 350);

  const [client, setClient] = useState<AcOption | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [waitingOn, setWaitingOn] = useState<Waiting>('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const tags = useTags();
  const tagPrompt = useTagPrompt('CONSULTATION');
  const filters = useMemo(
    () => ({
      status,
      q: dq || undefined,
      clientId: client?.id,
      from: from ?? undefined,
      to: to ?? undefined,
      waitingOn: waitingOn || undefined,
      tagIds: tagIds.length ? tagIds.join(',') : undefined,
    }),
    [status, dq, client, from, to, waitingOn, tagIds],
  );
  const {
    query,
    rows: items,
    total,
    data,
    pagination,
  } = usePagedQuery({
    queryKey: ['consultations', filters],
    queryFn: (page, signal) =>
      api.get<ConsultationsPage>('/consultations', { ...filters, ...page }, { signal }),
  });
  const grand = data?.grandTotal ?? 0;
  const add = () => quickAdd('CONSULTATION');

  const columns: Column<ConsultationListItem>[] = [
    {
      key: 'subject',
      header: 'Assunto',
      render: (c) => (
        <span className={titleCell}>
          <strong>{c.subject}</strong>
          <Sub>
            {c.status === 'ACTIVE' ? 'Ativo' : `Encerrado em ${date(c.closedAt?.slice(0, 10))}`}
            {c.matter ? ` · ${c.matter.title}` : ''}
          </Sub>
          {(c.waitingOn || !!c.tags?.length) && (
            <span className="mt-1 flex flex-wrap items-center gap-1">
              <WaitingBadge waitingOn={c.waitingOn} since={c.waitingSince} />
              <TagChips tags={c.tags} max={3} />
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'clients',
      width: '21%',
      header: 'Clientes',
      render: (c) => c.clients.map((x) => x.name).join(', '),
    },
    {
      key: 'last',
      header: 'Último registro',
      width: COLUMN_WIDTH.dateTime,
      render: (c) =>
        c.lastNoteAt ? (
          <Tooltip content={new Date(c.lastNoteAt).toLocaleString('pt-BR')}>
            <span>{relative(c.lastNoteAt)}</span>
          </Tooltip>
        ) : (
          '—'
        ),
    },
    {
      key: 'resp',
      header: 'Responsável',
      width: COLUMN_WIDTH.person,
      render: (c) => c.responsibleName ?? '—',
    },
  ];

  const filtering =
    status !== 'ACTIVE' || !!dq || !!client || !!from || !!to || !!waitingOn || tagIds.length > 0;
  if (!query.isLoading && !query.isError && grand === 0 && !filtering)
    return (
      <>
        <PageHeader title="Atendimentos" />
        <EmptyState
          illustration="consultations"
          title="Agilize e organize seus atendimentos"
          description="Registre as conversas com clientes e vincule documentos e atividades."
          action={
            <Button icon={<Icon name="plus" />} onClick={add}>
              Adicionar atendimento
            </Button>
          }
          learnMore={<a href="/app/support">Saiba mais sobre o módulo de atendimentos</a>}
        />
      </>
    );

  return (
    <>
      <PageHeader
        title="Atendimentos"
        actions={
          <>
            <AddButton label="Adicionar atendimento" onClick={add} />
            <RowMenu
              label="Mais ações dos atendimentos"
              items={[
                {
                  label: 'Lixeira',
                  icon: <Icon name="trash-alt" />,
                  onClick: () => navigate('/app/trash?type=CONSULTATION'),
                },
              ]}
            />
          </>
        }
      />
      <SearchField
        inputLabel="Pesquisar atendimentos"
        value={q}
        onChange={(value) => setQ(value)}
        filters={
          <>
            <FilterButton
              title="Filtros dos atendimentos"
              count={[status !== 'ALL', client, from || to, waitingOn, tagIds.length].filter(Boolean).length}
            >
              {(close) => (
                <ConsultationFiltersPanel
                  value={{ status, client, from, to, waitingOn, tagIds }}
                  onCancel={close}
                  onApply={(next) => {
                    setStatus(next.status);
                    setClient(next.client);
                    setFrom(next.from);
                    setTo(next.to);
                    setWaitingOn(next.waitingOn);
                    setTagIds(next.tagIds);
                    close();
                  }}
                />
              )}
            </FilterButton>
            {filtering && (
              <Button
                variant="link"
                size="sm"
                onClick={() => {
                  setQ('');
                  setStatus('ACTIVE');
                  setClient(null);
                  setFrom(null);
                  setTo(null);
                  setWaitingOn('');
                  setTagIds([]);
                }}
              >
                Limpar filtros
              </Button>
            )}
          </>
        }
      />
      {/* A situação padrão (Ativos) também é uma restrição em vigor: aparece como etiqueta, e removê-la mostra todos. */}
      <FilterChips
        className="mt-2"
        groups={[
          {
            key: 'status',
            title: 'Situação',
            options: STATUS.filter((x) => x.value !== 'ALL').map((x) => ({ value: x.value, label: x.label })),
          },
        ]}
        value={{ status: status === 'ALL' ? '' : status }}
        onRemove={() => setStatus('ALL')}
      >
        {(from || to) && (
          <Chip
            filter
            onRemove={() => {
              setFrom(null);
              setTo(null);
            }}
          >{`Criados ${from && to ? `de ${date(from)} a ${date(to)}` : from ? `a partir de ${date(from)}` : `até ${date(to)}`}`}</Chip>
        )}
        {client && <Chip filter onRemove={() => setClient(null)}>{`Cliente: ${client.label}`}</Chip>}
        {waitingOn && (
          <Chip filter onRemove={() => setWaitingOn('')}>
            {WAITING.find((x) => x.value === waitingOn)?.label ?? ''}
          </Chip>
        )}
        {tagIds.map((id) => (
          <Chip key={id} filter onRemove={() => setTagIds(tagIds.filter((x) => x !== id))}>
            {`Etiqueta: ${tags.data?.find((tag) => tag.id === id)?.name ?? ''}`}
          </Chip>
        ))}
      </FilterChips>

      <div style={{ marginTop: 'var(--space-6)' }}>
        <TableCount>
          {total} de {grand} atendimentos
        </TableCount>
      </div>
      <Table
        selectionScope={filters}
        selectionTotal={total}
        loadAll={(signal) =>
          collectCursorResults(
            (cursor) =>
              api.get<ConsultationsPage>('/consultations', { ...filters, cursor, limit: 100 }, { signal }),
            signal,
          )
        }
        onBulkComplete={() => query.refetch()}
        bulkActions={[
          {
            label: 'Etiquetar',
            confirmInPrepare: true,
            prepare: async (rows) => {
              const choice = await tagPrompt.prompt(rows.length);
              if (!choice) return null;
              return async (row) => {
                const result = await api.post<{ failed: { message: string }[] }>('/tags/apply', {
                  entity: 'CONSULTATION',
                  ids: [row.id],
                  ...choice,
                });
                if (result.failed.length) throw new Error(result.failed[0].message);
              };
            },
            run: () => Promise.resolve(),
          },
          {
            label: 'Encerrar atendimentos',
            when: (row) => !!row.permissions?.canEdit && row.status === 'ACTIVE',
            run: (row) => api.post(`/consultations/${row.id}/close`),
          },
          {
            label: 'Reabrir atendimentos',
            when: (row) => !!row.permissions?.canEdit && row.status === 'CLOSED',
            run: (row) => api.post(`/consultations/${row.id}/reopen`),
          },
          {
            label: 'Excluir atendimentos',
            danger: true,
            when: (row) => !!row.permissions?.canDelete,
            run: (row) => api.del(`/consultations/${row.id}`),
          },
        ]}
        caption="Atendimentos"
        columns={columns}
        rows={items}
        rowKey={(c) => c.id}
        loading={query.isLoading || query.isPlaceholderData}
        error={query.isError ? <ErrorCard error={query.error} onRetry={() => query.refetch()} /> : undefined}
        onRowClick={(c) => navigate(`/app/consultations/${c.id}`)}
        empty={<EmptyState compact filtered title="Nenhum atendimento encontrado" />}
      />
      <Pagination {...pagination} />
      {tagPrompt.element}
    </>
  );
}
