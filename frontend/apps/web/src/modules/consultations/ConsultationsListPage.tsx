import { collectCursorResults } from '@/lib/bulkSelection';
import { BulkTable as Table } from '@/components/BulkTable';
import { Tooltip, COLUMN_WIDTH } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { SearchField } from '@orvya/ui';
import { useDebounced } from '@/lib/useDebounced';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { Icon, Autocomplete, Button, DateInput, Dropdown, EmptyState, PageHeader, Pagination, Sub, TableCount, type AcOption, type Column } from '@orvya/ui';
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

/** Lista de atendimentos (doc 01 §3.14): status, cliente, período; colunas Assunto | Clientes | Último registro | Responsável. */
export default function ConsultationsListPage() {
  const navigate = useNavigate();
  const quickAdd = useQuickAdd();
  const [status, setStatus] = useState<'ACTIVE' | 'CLOSED' | 'ALL'>('ACTIVE');
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 350);

  const [client, setClient] = useState<AcOption | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const filters = useMemo(() => ({ status, q: dq || undefined, clientId: client?.id, from: from ?? undefined, to: to ?? undefined }), [status, dq, client, from, to]);
  const { query, rows: items, total, data, pagination } = usePagedQuery({
    queryKey: ['consultations', filters],
    queryFn: (page, signal) => api.get<ConsultationsPage>('/consultations', { ...filters, ...page }, { signal }),
  });
  const grand = data?.grandTotal ?? 0;
  const add = () => quickAdd('CONSULTATION');

  const columns: Column<ConsultationListItem>[] = [
    {
      key: 'subject',
      header: 'Assunto', width: COLUMN_WIDTH.primary,
      render: (c) => (
        <span className={titleCell}>
          <strong>{c.subject}</strong>
          <Sub>{c.status === 'ACTIVE' ? 'Atendimento ativo' : `Encerrado em ${date(c.closedAt?.slice(0, 10))}`}{c.matter ? ` · ${c.matter.title}` : ''}</Sub>
        </span>
      ),
    },
    { key: 'clients', header: 'Clientes', render: (c) => c.clients.map((x) => x.name).join(', ') },
    { key: 'last', header: 'Último registro', width: COLUMN_WIDTH.dateTime, render: (c) => (c.lastNoteAt ? <Tooltip content={new Date(c.lastNoteAt).toLocaleString('pt-BR')}><span>{relative(c.lastNoteAt)}</span></Tooltip> : '—') },
    { key: 'resp', header: 'Responsável', width: COLUMN_WIDTH.person, render: (c) => c.responsibleName ?? '—' },
  ];

  const filtering = status !== 'ACTIVE' || !!dq || !!client || !!from || !!to;
  if (!query.isLoading && !query.isError && grand === 0 && !filtering)
    return (
      <>
        <PageHeader title="Atendimentos" />
        <EmptyState
          illustration="consultations"
          title="Agilize e organize seus atendimentos"
          description="Registre conversas com seus clientes, adicione documentos e crie atividades de forma descomplicada."
          action={<Button icon={<Icon name="add" size={16} />} onClick={add}>Adicionar atendimento</Button>}
          learnMore={<a href="/app/support">Saiba mais sobre o módulo de atendimentos</a>}
        />
      </>
    );

  return (
    <>
      <PageHeader title="Atendimentos" actions={<AddButton label="Adicionar atendimento" onClick={add} />} />
      <SearchField inputLabel="Pesquisar atendimentos" value={q} onChange={(value) => setQ(value)} filters={
          <>
            <div style={{ width: 170 }}>
              <DateInput aria-label="Criados a partir de" placeholder="De" value={from} onChange={setFrom} />
            </div>
            <div style={{ width: 170 }}>
              <DateInput aria-label="Criados até" placeholder="Até" value={to} onChange={setTo} />
            </div>
            <div style={{ width: 280 }}>
              <Autocomplete aria-label="Cliente" placeholder="Filtrar por cliente" value={client} onChange={setClient} load={suggest('contact')} />
            </div>
            <Dropdown
              align="end"
              trigger={(p) => (
                <Button variant="filter" type="button"  {...p}>
                  {STATUS.find((x) => x.value === status)?.label}
                  <Icon name="keyboard_arrow_down" size={14} />
                </Button>
              )}
              items={STATUS.map((x) => ({ label: x.label, onClick: () => setStatus(x.value) }))}
            />
          </>
        } />

      <div style={{ marginTop: 'var(--space-6)' }}>
        <TableCount>
          {total} de {grand} atendimentos
        </TableCount>
      </div>
      <Table
        selectionScope={filters}
        selectionTotal={total}
        loadAll={signal => collectCursorResults(cursor => api.get<ConsultationsPage>('/consultations', { ...filters, cursor, limit: 100 }, { signal }), signal)}
        onBulkComplete={() => query.refetch()}
        bulkActions={[
          { label: 'Encerrar atendimentos', when: row => !!row.permissions?.canEdit && row.status === 'ACTIVE', run: row => api.post(`/consultations/${row.id}/close`) },
          { label: 'Reabrir atendimentos', when: row => !!row.permissions?.canEdit && row.status === 'CLOSED', run: row => api.post(`/consultations/${row.id}/reopen`) },
          { label: 'Excluir atendimentos', danger: true, when: row => !!row.permissions?.canDelete, run: row => api.del(`/consultations/${row.id}`) },
        ]}
        caption="Atendimentos"
        columns={columns}
        rows={items}
        rowKey={(c) => c.id}
        loading={query.isLoading || query.isPlaceholderData} error={query.isError ? <ErrorCard error={query.error} onRetry={() => query.refetch()} /> : undefined}
        onRowClick={(c) => navigate(`/app/consultations/${c.id}`)}
        empty={<EmptyState compact illustration="filter" title="Nenhum atendimento encontrado" description="Verifique os filtros selecionados." />}
      />
      <Pagination {...pagination} />
    </>
  );
}
