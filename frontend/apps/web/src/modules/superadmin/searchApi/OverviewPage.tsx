import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Card, EmptyState, FilterButton, FilterChips, Pagination, SearchBox, Table, Toolbar, type Column, type FilterGroup, COLUMN_WIDTH } from '@orvya/ui';
import { useQueryFilters } from '../ui';
import { BASE, PeriodSelect, QueryState, Status, usd, useData, when, type Period } from './common';
type Row = {
  court: string;
  slug: string;
  acronym: string;
  label: string;
  systemLabel: string;
  status: string;
  message: string;
  success: number;
  notFound: number;
  errors: number;
  total: number;
  lastQueryAt: string | null;
  officesServed: number;
  duplicatesAvoided: number;
  captchaAvoided: number;
  costUsd: number | null;
};
type Overview = {
  summary: { working: number; problem: number; disabled: number; unverified: number };
  courts: Row[];
  captcha: { status: string; message: string };
};
const SEGMENTS = [
  { value: 'STATE', label: 'Justiça Estadual' },
  { value: 'FEDERAL', label: 'Justiça Federal' },
  { value: 'LABOR', label: 'Justiça do Trabalho' },
  { value: 'SUPERIOR', label: 'Superiores e conselhos' },
];
const STATUSES = [
  { value: 'WORKING', label: 'Funcionando' },
  { value: 'UNSTABLE', label: 'Instável' },
  { value: 'ERROR', label: 'Com problema' },
  { value: 'DISABLED', label: 'Desativado' },
  { value: 'UNVERIFIED', label: 'Não verificado' },
];
const segmentOf = (court: string) => (court.startsWith('TJ') ? 'STATE' : court.startsWith('TRT') ? 'LABOR' : /^(JF|TRF)/.test(court) ? 'FEDERAL' : ['STJ', 'TST', 'CNJ'].includes(court) ? 'SUPERIOR' : '');
const number = (value: number) => value.toLocaleString('pt-BR');

/** Tribunais: conectores das consultas públicas, com situação, resultados e custo no período, filtros e busca. */
export default function OverviewPage() {
  const f = useQueryFilters({ period: '7d', q: '', segment: '', status: '', page: '1' });
  const period = (['24h', '7d', '30d', 'all'].includes(f.values.period) ? f.values.period : '7d') as Period;
  const search = f.values.q;
  // Endereços antigos usavam ALL como "todos".
  const segment = f.values.segment === 'ALL' ? '' : f.values.segment;
  const status = f.values.status === 'ALL' ? '' : f.values.status;
  const page = Math.max(1, Number(f.values.page) || 1);
  const [pageSize, setPageSize] = useState(30);
  const q = useData<Overview>('', { period });
  const courts = q.data?.courts ?? [];
  const rows = courts.filter(
    (r) =>
      (!search || `${r.label} ${r.systemLabel}`.toLowerCase().includes(search.toLowerCase()))
      && (!segment || segmentOf(r.court) === segment)
      && (!status || r.status === status),
  );
  const groups: FilterGroup[] = [
    { key: 'segment', title: 'Segmento', allLabel: 'Todos os segmentos', options: SEGMENTS.map((o) => ({ ...o, count: courts.filter((r) => segmentOf(r.court) === o.value).length })) },
    { key: 'status', title: 'Situação', allLabel: 'Todas as situações', options: STATUSES.map((o) => ({ ...o, count: courts.filter((r) => r.status === o.value).length })) },
  ];
  const columns: Column<Row>[] = [
    {
      key: 'court',
      header: 'Tribunal',
      render: (r) => <Link to={`${BASE}/tribunais/${r.slug}`} className="font-semibold text-foreground no-underline hover:underline">{r.label}</Link>,
    },
    { key: 'system', header: 'Sistema', width: COLUMN_WIDTH.short, render: (r) => r.systemLabel },
    { key: 'status', header: 'Situação', width: COLUMN_WIDTH.status, render: (r) => <span title={r.message}><Status value={r.status} /></span> },
    { key: 'success', header: 'Sucesso', width: COLUMN_WIDTH.number, align: 'right', render: (r) => number(r.success) },
    { key: 'notFound', header: 'Não encontrado', width: 128, align: 'right', render: (r) => number(r.notFound) },
    { key: 'errors', header: 'Erros', width: COLUMN_WIDTH.number, align: 'right', render: (r) => <span className={r.errors ? 'text-destructive' : undefined}>{number(r.errors)}</span> },
    { key: 'offices', header: 'Escritórios', width: COLUMN_WIDTH.number, align: 'right', hideBelow: 'xl', render: (r) => number(r.officesServed) },
    { key: 'cost', header: 'Custo (US$)', width: COLUMN_WIDTH.money, align: 'right', hideBelow: 'xl', render: (r) => usd(r.costUsd, 4) },
    { key: 'last', header: 'Última consulta', width: COLUMN_WIDTH.dateTime, render: (r) => <span className="whitespace-nowrap">{when(r.lastQueryAt)}</span> },
  ];
  const filtered = !!(search || segment || status);
  return (
    <Card title="Consultas públicas" flush action={<PeriodSelect value={period} onChange={(value) => f.set({ period: value })} />}>
      <QueryState query={q}>
        <div className="px-5">
          <Toolbar>
            <FilterButton title="Filtros dos tribunais" groups={groups} value={{ segment, status }} onApply={(next) => f.set({ segment: next.segment || null, status: next.status || null })} />
            <SearchBox inputLabel="Buscar tribunal" placeholder="Tribunal ou sistema" value={search} onChange={(value) => f.set({ q: value })} />
            {filtered && <Button variant="link" size="sm" onClick={() => f.set({ q: null, segment: null, status: null })}>Limpar filtros</Button>}
          </Toolbar>
          <FilterChips className="-mt-2 mb-4" groups={groups} value={{ segment, status }} onRemove={(key) => f.set({ [key]: null })} />
        </div>
        <Table
          caption="Tribunais"
          columns={columns}
          rows={rows.slice((page - 1) * pageSize, page * pageSize)}
          rowKey={(r) => r.court}
          empty={<EmptyState compact illustration="filter" title="Nenhum tribunal encontrado" description="Verifique os filtros selecionados." />}
        />
        <div className="px-5">
          <Pagination page={page} pageSize={pageSize} total={rows.length} onPage={(value) => f.set({ page: String(value) }, false)} onPageSize={(size) => { setPageSize(size); f.set({ page: '1' }, false); }} />
        </div>
      </QueryState>
    </Card>
  );
}
