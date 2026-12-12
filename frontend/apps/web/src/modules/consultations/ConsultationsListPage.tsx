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
  Autocomplete,
  Button,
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
import type { ConsultationListItem, ConsultationsPage } from './types';
import { titleCell } from '@/modules/matters/styles';

import { AddButton } from '@/components/AddButton';
const STATUS = [
  { value: 'ACTIVE', label: 'Ativos' },
  { value: 'CLOSED', label: 'Encerrados' },
  { value: 'ALL', label: 'Todos' },
] as const;
type Status = (typeof STATUS)[number]['value'];

interface ConsultationFilters {
  status: Status;
  client: AcOption | null;
  from: string | null;
  to: string | null;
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
  const filters = useMemo(
    () => ({
      status,
      q: dq || undefined,
      clientId: client?.id,
      from: from ?? undefined,
      to: to ?? undefined,
    }),
    [status, dq, client, from, to],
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

  const filtering = status !== 'ACTIVE' || !!dq || !!client || !!from || !!to;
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
      <PageHeader title="Atendimentos" actions={<AddButton label="Adicionar atendimento" onClick={add} />} />
      <SearchField
        inputLabel="Pesquisar atendimentos"
        value={q}
        onChange={(value) => setQ(value)}
        filters={
          <>
            <FilterButton
              title="Filtros dos atendimentos"
              count={[status !== 'ALL', client, from || to].filter(Boolean).length}
            >
              {(close) => (
                <ConsultationFiltersPanel
                  value={{ status, client, from, to }}
                  onCancel={close}
                  onApply={(next) => {
                    setStatus(next.status);
                    setClient(next.client);
                    setFrom(next.from);
                    setTo(next.to);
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
    </>
  );
}
