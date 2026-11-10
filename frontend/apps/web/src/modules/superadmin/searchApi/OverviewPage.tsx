import { ExpandableSearch } from '@orvya/ui';
import { useState } from 'react';
import { useQueryFilters } from '../ui';
import { Link } from 'react-router-dom';
import { Card, EmptyState, Field, Pagination, Select, Table, Toolbar, type Column, COLUMN_WIDTH } from '@orvya/ui';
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
export default function OverviewPage() {
  const f = useQueryFilters({ period: '7d', q: '', segment: 'ALL', status: 'ALL', page: '1' });
  const period = (['24h', '7d', '30d', 'all'].includes(f.values.period) ? f.values.period : '7d') as Period;
  const search = f.values.q, segment = f.values.segment, status = f.values.status;
  const page = Math.max(1, Number(f.values.page) || 1);
  const setPeriod = (value: Period) => f.set({ period: value });
  const setSearch = (value: string) => f.set({ q: value });
  const setSegment = (value: string) => f.set({ segment: value });
  const setStatus = (value: string) => f.set({ status: value });
  const setPage = (value: number) => f.set({ page: String(value) }, false);
  const [pageSize, setPageSize] = useState(30);
  const q = useData<Overview>('', { period });
  const rows = (q.data?.courts ?? []).filter(
    (r) =>
      (!search || `${r.label} ${r.systemLabel}`.toLowerCase().includes(search.toLowerCase())) &&
      (segment === 'ALL' ||
        (segment === 'STATE'
          ? r.court.startsWith('TJ')
          : segment === 'LABOR'
            ? r.court.startsWith('TRT')
            : segment === 'FEDERAL'
              ? /^(JF|TRF)/.test(r.court)
              : ['STJ', 'TST', 'CNJ'].includes(r.court))) &&
      (status === 'ALL' || r.status === status),
  );
  const columns: Column<Row>[] = [
    {
      key: 'court',
      header: 'Tribunal',
      render: (r) => <Link to={`${BASE}/tribunais/${r.slug}`}>{r.label}</Link>,
    },
    { key: 'system', header: 'Sistema', width: COLUMN_WIDTH.short, render: (r) => r.systemLabel },
    {
      key: 'status',
      header: 'Situação', width: COLUMN_WIDTH.status,
      render: (r) => (
        <span data-tooltip={r.message}>
          <Status value={r.status} />
        </span>
      ),
    },
    { key: 'success', header: 'Sucesso', width: COLUMN_WIDTH.number, render: (r) => r.success },
    { key: 'notFound', header: 'Não encontrado', width: COLUMN_WIDTH.number, render: (r) => r.notFound },
    { key: 'errors', header: 'Erros', width: COLUMN_WIDTH.number, render: (r) => r.errors },
    { key: 'offices', header: 'Escritórios', width: COLUMN_WIDTH.number, render: (r) => r.officesServed },
    { key: 'cost', header: 'Custo (US$)', width: COLUMN_WIDTH.money, render: (r) => usd(r.costUsd, 4) },
    { key: 'last', header: 'Última consulta', width: COLUMN_WIDTH.dateTime, render: (r) => when(r.lastQueryAt) },
  ];
  return (
    <Card
      title="Consultas públicas"
      action={
        <PeriodSelect
          value={period}
          onChange={(p) => {
            setPeriod(p);
          }}
        />
      }
    >
      <p>
        Consultas diretas aos tribunais para busca por número, cadastro e monitoramento. O JUS.BR atende como
        alternativa quando está configurado.
      </p>
      <QueryState query={q}>
        {q.data && (
          <>
            <div className="mb-4 flex flex-wrap gap-4">
              <span>{q.data.summary.working} funcionando</span>
              <span>{q.data.summary.problem} com problema</span>
              <span>{q.data.summary.disabled} desativados</span>
              <span>{q.data.summary.unverified} não verificados</span>
            </div>
            <Toolbar className="items-end">
              <ExpandableSearch inputLabel="Buscar tribunal" value={search} onChange={(value) => {
                    setSearch(value);
                          }} />
              <Field label="Segmento">
                <Select
                  value={segment}
                  onChange={(e) => {
                    setSegment(e.target.value);
                          }}
                  options={[
                    { value: 'ALL', label: 'Todos' },
                    { value: 'STATE', label: 'Justiça Estadual' },
                    { value: 'FEDERAL', label: 'Justiça Federal' },
                    { value: 'LABOR', label: 'Justiça do Trabalho' },
                    { value: 'SUPERIOR', label: 'Superiores e conselhos' },
                  ]}
                />
              </Field>
              <Field label="Situação">
                <Select
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value);
                          }}
                  options={[
                    { value: 'ALL', label: 'Todas' },
                    ...['WORKING', 'UNSTABLE', 'ERROR', 'DISABLED', 'UNVERIFIED'].map((value) => ({
                      value,
                      label: {
                        WORKING: 'Funcionando',
                        UNSTABLE: 'Instável',
                        ERROR: 'Com problema',
                        DISABLED: 'Desativado',
                        UNVERIFIED: 'Não verificado',
                      }[value]!,
                    })),
                  ]}
                />
              </Field>
            </Toolbar>
            {rows.length ? (
              <>
                <Table
                  caption="Tribunais"
                  columns={columns}
                  rows={rows.slice((page - 1) * pageSize, page * pageSize)}
                  rowKey={(r) => r.court}
                />
                <Pagination page={page} pageSize={pageSize} total={rows.length} onPage={setPage} onPageSize={(size) => { setPageSize(size); f.set({ page: '1' }, false); }} />
              </>
            ) : (
              <EmptyState compact illustration="search" title="Nenhum tribunal corresponde aos filtros" />
            )}
            <p>
              2Captcha:{' '}
              <Link to={`${BASE}/2captcha`}>
                <Status value={q.data.captcha.status} />
              </Link>{' '}
              · {q.data.captcha.message}
            </p>
          </>
        )}
      </QueryState>
    </Card>
  );
}
