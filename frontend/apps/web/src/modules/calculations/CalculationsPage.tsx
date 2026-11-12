import { collectNumberedResults } from '@/lib/bulkSelection';
import { BulkTable as Table } from '@/components/BulkTable';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Badge, Button, Dropdown, EmptyState, Icon, PageHeader, Pagination, SearchField, Sub,
  type BadgeTone, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { titleCell } from '@/modules/matters/styles';

import { AddActionButton } from '@/components/AddButton';
export const STATUS: Record<string, string> = {
  DRAFT: 'Rascunho',
  COMPUTED: 'Calculado',
  STALE: 'Índices revisados — recalcule',
};
const STATUS_TONE: Record<string, BadgeTone> = { DRAFT: 'neutral', COMPUTED: 'success', STALE: 'warning' };
const STATUS_OPTS = [{ value: '', label: 'Todas as situações' }, ...Object.entries(STATUS).map(([value, label]) => ({ value, label }))];

type Item = {
  id: string;
  description: string;
  status: string;
  updateDate: string;
  grandTotalDisplay: string | null;
  matter: { title: string } | null;
  contact: { name: string } | null;
};
type CalcPage = { items: Item[]; total: number; offset: number; limit: number };

const brl = (value: string | null) => (value === null ? '—' : Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

/** Lista de cálculos no mesmo padrão da listagem de processos (cabeçalho, busca com filtros, contador e tabela). */
export default function CalculationsPage() {
  const navigate = useNavigate();
  const perms = usePerms();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') ?? '';
  const appliedQ = sp.get('q') ?? '';
  const [q, setQ] = useState(appliedQ);
  const queryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { clearTimeout(queryTimer.current); setQ(appliedQ); }, [appliedQ]);
  useEffect(() => () => clearTimeout(queryTimer.current), []);
  const setParam = (key: string, value: string) => setSp((previous) => { const copy = new URLSearchParams(previous); if (value) copy.set(key, value); else copy.delete(key); return copy; }, { replace: true });
  const updateQ = (text: string) => { setQ(text); clearTimeout(queryTimer.current); queryTimer.current = setTimeout(() => setParam('q', text.trim()), 350); };
  const links = { matterId: sp.get('matterId'), contactId: sp.get('contactId') };

  const { query, rows: items, total, pagination } = usePagedQuery({
    queryKey: ['calculations', appliedQ, status, links.matterId, links.contactId],
    queryFn: ({ limit }, signal, offset) => api.get<CalcPage>('/calculations', { q: appliedQ || undefined, status: status || undefined, ...links, offset, limit }, { signal }),
  });
  // Total sem filtros: decide entre o estado vazio do módulo e "nenhum resultado" e alimenta o "X de Y".
  const grand = useQuery({
    queryKey: ['calculations', 'grand-total'],
    queryFn: ({ signal }) => api.get<CalcPage>('/calculations', { limit: 1 }, { signal }),
  });
  const grandTotal = grand.data?.total ?? total;
  const filtering = !!appliedQ || !!status || !!links.matterId || !!links.contactId;
  const moduleEmpty = !query.isLoading && !query.isError && grand.data?.total === 0;
  const add = () => navigate(`/app/calculos/novo?${new URLSearchParams(Object.entries(links).filter(([, v]) => v) as [string, string][])}`);
  const addButton = (
    <Button icon={<Icon name="add" size={20} />} disabled={perms.readOnly} onClick={add}>
      Adicionar cálculo
    </Button>
  );

  const columns: Column<Item>[] = [
    {
      key: 'description',
      header: 'Descrição',
      render: (r) => (
        <span className={titleCell}>
          <strong>{r.description || 'Cálculo sem descrição'}</strong>
          {(r.matter || r.contact) && <Sub>{[r.matter?.title, r.contact?.name].filter(Boolean).join(' · ')}</Sub>}
        </span>
      ),
    },
    { key: 'status', header: 'Situação', width: COLUMN_WIDTH.status, render: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{STATUS[r.status] ?? r.status}</Badge> },
    { key: 'updateDate', header: 'Data de atualização', width: COLUMN_WIDTH.date, render: (r) => r.updateDate.slice(0, 10).split('-').reverse().join('/') },
    { key: 'total', header: 'Total', width: COLUMN_WIDTH.money, align: 'right', render: (r) => <span className="whitespace-nowrap tabular-nums">{brl(r.grandTotalDisplay)}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Cálculos"
        actions={<AddActionButton text="Novo cálculo" disabled={perms.readOnly} onClick={add} />}
      />

      {moduleEmpty && !filtering ? (
        <EmptyState
          illustration="calculations"
          title="Faça cálculos de débitos no Orvya"
          description="Corrija valores com índices oficiais, aplique juros e gere a memória de cálculo para anexar aos processos."
          action={addButton}
        />
      ) : (
        <>
          <SearchField
            inputLabel="Pesquisar cálculos"
            onClear={() => updateQ('')}
            value={q}
            onChange={(value) => updateQ(value)}
            filters={
              <Dropdown
                align="end"
                trigger={(p) => (
                  <Button variant="filter" type="button" {...p}>
                    {STATUS_OPTS.find((o) => o.value === status)?.label}
                    <Icon name="keyboard_arrow_down" size={14} />
                  </Button>
                )}
                items={STATUS_OPTS.map((o) => ({ label: o.label, onClick: () => setParam('status', o.value) }))}
              />
            }
          />

          {/* Contador só com busca/filtro ativo; o espaçamento acima da tabela se mantém. */}
          <div className={filtering ? 'mt-5 mb-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground' : 'mt-5'}>
            {filtering && (
              <>
                <Icon name="format_list_bulleted" size={16} aria-hidden />
                <span>{total} de {grandTotal} cálculos</span>
              </>
            )}
          </div>

          <Table
            selectionScope={{ appliedQ, status, ...links }}
            selectionTotal={total}
            loadAll={signal => collectNumberedResults(async page => {
              const result = await api.get<CalcPage>('/calculations', { q: appliedQ || undefined, status: status || undefined, ...links, offset: (page - 1) * 100, limit: 100 }, { signal });
              return { ...result, pageSize: 100 };
            }, signal)}
            onBulkComplete={() => { void query.refetch(); void grand.refetch(); }}
            bulkActions={perms.readOnly ? [] : [
              { label: 'Baixar PDFs', when: row => row.status !== 'DRAFT', run: row => api.download(`/calculations/${row.id}/pdf`) },
              { label: 'Duplicar cálculos', run: row => api.post(`/calculations/${row.id}/duplicate`) },
              { label: 'Recalcular', run: row => api.post(`/calculations/${row.id}/run`) },
              { label: 'Excluir cálculos', danger: true, run: row => api.del(`/calculations/${row.id}`) },
            ]}
            caption="Cálculos"
            columns={columns}
            rows={items}
            rowKey={(r) => r.id}
            loading={query.isLoading || query.isPlaceholderData}
            error={query.isError ? <ErrorCard error={query.error} onRetry={() => query.refetch()} /> : undefined}
            onRowClick={(r) => navigate(`/app/calculos/${r.id}`)}
            getRowLabel={(r) => r.description || 'Cálculo sem descrição'}
            empty={<EmptyState compact illustration="filter" title="Nenhum cálculo encontrado" description="Verifique os filtros selecionados." />}
          />
          <Pagination {...pagination} />
        </>
      )}
    </>
  );
}
