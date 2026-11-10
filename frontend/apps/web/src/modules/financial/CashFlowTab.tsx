import { Card as SurfaceCard } from '@orvya/ui/shadcn/card';
import { TableCell as MatrixCell, TableHeader as MatrixHeader, TableRow as MatrixRow, TableHead as MatrixHead, TableBody as MatrixBody } from '@orvya/ui/shadcn/table';
import { TableSurface } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { Fragment, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Icon, Button, IconButton, Select, Spinner } from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/format';
import { useAccounts, useCostCenters } from './api';
import { financialFilterBar } from './common';

/** Tabela do fluxo de caixa: primeira coluna fixa na rolagem horizontal; linhas de seção e de total. */
const cfTable =
  'text-sm tabular-nums [&_td]:border-b [&_td]:border-border [&_td]:p-2 [&_td]:text-right [&_td]:whitespace-nowrap ' +
  '[&_th]:border-b [&_th]:border-border [&_th]:bg-muted [&_th]:p-2 [&_th]:text-right [&_th]:text-xs [&_th]:font-normal [&_th]:whitespace-nowrap [&_th]:text-muted-foreground [&_th]:uppercase ' +
  '[&_td:first-child]:sticky [&_td:first-child]:left-0 [&_td:first-child]:min-w-[220px] [&_td:first-child]:bg-background [&_td:first-child]:text-left ' +
  '[&_th:first-child]:sticky [&_th:first-child]:left-0 [&_th:first-child]:min-w-[220px] [&_th:first-child]:text-left';
const cfSection = '[&>td]:bg-muted! [&>td]:text-sm [&>td]:font-normal [&>td]:text-muted-foreground';
const cfTotal = '[&>td]:font-semibold';
const cfCurrent = 'bg-accent!';
const cfDot = 'mr-1 inline-block size-2.5 rounded-full align-middle';

interface Cell {
  realized: string;
  forecast: string;
}
interface CatRow {
  categoryId: string;
  name: string;
  color: string;
  parentName: string | null;
  values: Cell[];
}
interface CashFlow {
  year: number;
  currentMonth: number | null;
  months: { index: number; label: string; kind: 'past' | 'current' | 'future' }[];
  openingBalance: Cell[];
  inflows: CatRow[];
  inflowTotal: Cell[];
  outflows: CatRow[];
  outflowTotal: Cell[];
  transfers: Cell[] | null;
  periodBalance: Cell[];
  closingBalance: Cell[];
}

const WINDOW = 5;

/** Fluxo de caixa anual: 2 meses realizados + mês atual (realizado e previsto) + 2 previstos (doc 01 §3.12; F-13). */
export default function CashFlowTab() {
  const accounts = useAccounts();
  const centers = useCostCenters();
  const thisYear = Number(todayIso().slice(0, 4));
  const thisMonth = Number(todayIso().slice(5, 7)) - 1;
  const [year, setYear] = useState(thisYear);
  const [accountId, setAccountId] = useState('');
  const [costCenterId, setCostCenterId] = useState('');
  const [start, setStart] = useState(Math.max(0, Math.min(12 - WINDOW, thisMonth - 2)));
  useEffect(() => setStart(year === thisYear ? Math.max(0, Math.min(12 - WINDOW, thisMonth - 2)) : year < thisYear ? 12 - WINDOW : 0), [year, thisYear, thisMonth]);
  const params = { year, accountIds: accountId || undefined, costCenterIds: costCenterId || undefined };
  const cf = useQuery({ queryKey: ['financial', 'cash-flow', params], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<CashFlow>('/financial/cash-flow', params, { signal }) });
  const d = cf.data;
  const months = d ? d.months.slice(start, start + WINDOW) : [];
  // Colunas: passado → realizado; atual → realizado e previsto; futuro → previsto.
  const cols = months.flatMap((m) => (m.kind === 'current' ? [{ m, f: 'realized' as const }, { m, f: 'forecast' as const }] : [{ m, f: m.kind === 'past' ? ('realized' as const) : ('forecast' as const) }]));
  const cells = (vals: Cell[], cls?: string, negativeRed = false) =>
    cols.map(({ m, f }) => {
      const v = vals[m.index][f];
      return (
        <MatrixCell key={`${m.index}-${f}`} className={clsx(m.kind === 'current' && cfCurrent, cls, negativeRed && Number(v) < 0 && 'money-out')}>
          {Number(v) === 0 && !negativeRed ? <span className="text-muted-foreground">—</span> : formatBRL(v)}
        </MatrixCell>
      );
    });
  return (
    <div className="stack-sm">
      <div className={financialFilterBar} style={{ justifyContent: 'space-between' }}>
        <div className="inline-flex items-center gap-1 text-sm font-normal [&_strong]:min-w-40 [&_strong]:text-center [&_strong]:[font-weight:inherit]">
          <IconButton label="Ano anterior" onClick={() => setYear(year - 1)}><Icon name="chevron_left" size={18} /></IconButton>
          <strong>Fluxo de caixa de {year}</strong>
          <IconButton label="Próximo ano" onClick={() => setYear(year + 1)}><Icon name="chevron_right" size={18} /></IconButton>
        </div>
        <div className="row">
          <div style={{ width: 220 }}>
            <Select aria-label="Conta" value={accountId} onChange={(e) => setAccountId(e.target.value)} options={[{ value: '', label: 'Todas as contas' }, ...(accounts.data ?? []).map((a) => ({ value: a.id, label: a.name }))]} />
          </div>
          <div style={{ width: 220 }}>
            <Select aria-label="Centro de custo" value={costCenterId} onChange={(e) => setCostCenterId(e.target.value)} options={[{ value: '', label: 'Todos os centros de custo' }, ...(centers.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
          </div>
        </div>
      </div>
      {cf.isError ? <ErrorCard error={cf.error} onRetry={() => cf.refetch()} /> : !d ? (
        <Spinner />
      ) : (
        <>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <Button variant="link" size="sm" icon={<Icon name="chevron_left" size={14} />} disabled={start === 0} onClick={() => setStart(Math.max(0, start - 1))}>Meses anteriores</Button>
            <Button variant="link" size="sm" iconRight={<Icon name="chevron_right" size={14} />} disabled={start >= 12 - WINDOW} onClick={() => setStart(Math.min(12 - WINDOW, start + 1))}>Próximos meses</Button>
          </div>
          <SurfaceCard className="overflow-x-auto">
            <TableSurface compact caption={`Fluxo de caixa de ${year}`} className={cfTable}>
              <MatrixHeader>
                <MatrixRow>
                  <MatrixHead scope="col">Descrição</MatrixHead>
                  {cols.map(({ m, f }) => (
                    <MatrixHead key={`${m.index}-${f}`} scope="col" className={clsx(m.kind === 'current' && cfCurrent)}>
                      {m.label}
                      <br />
                      <span className="text-muted-foreground">{f === 'realized' ? 'Realizado' : 'Previsto'}</span>
                    </MatrixHead>
                  ))}
                </MatrixRow>
              </MatrixHeader>
              <MatrixBody>
                <MatrixRow className={cfTotal}>
                  <MatrixCell>Saldo anterior</MatrixCell>
                  {cells(d.openingBalance, undefined, true)}
                </MatrixRow>
                <MatrixRow className={cfSection}><MatrixCell colSpan={cols.length + 1}>Entradas</MatrixCell></MatrixRow>
                {d.inflows.map((r) => (
                  <MatrixRow key={`in-${r.categoryId}`}>
                    <MatrixCell><span className={cfDot} style={{ background: r.color }} aria-hidden />{r.parentName ? `${r.parentName} › ${r.name}` : r.name}</MatrixCell>
                    {cells(r.values)}
                  </MatrixRow>
                ))}
                {!d.inflows.length && <MatrixRow><MatrixCell className="">Nenhuma entrada no período</MatrixCell>{cells(d.inflowTotal)}</MatrixRow>}
                <MatrixRow className={cfTotal}>
                  <MatrixCell>Total</MatrixCell>
                  {cells(d.inflowTotal, 'money-in')}
                </MatrixRow>
                <MatrixRow className={cfSection}><MatrixCell colSpan={cols.length + 1}>Saídas</MatrixCell></MatrixRow>
                {d.outflows.map((r) => (
                  <MatrixRow key={`out-${r.categoryId}`}>
                    <MatrixCell><span className={cfDot} style={{ background: r.color }} aria-hidden />{r.parentName ? `${r.parentName} › ${r.name}` : r.name}</MatrixCell>
                    {cells(r.values)}
                  </MatrixRow>
                ))}
                {!d.outflows.length && <MatrixRow><MatrixCell className="">Nenhuma saída no período</MatrixCell>{cells(d.outflowTotal)}</MatrixRow>}
                <MatrixRow className={cfTotal}>
                  <MatrixCell>Total</MatrixCell>
                  {cells(d.outflowTotal, 'money-out')}
                </MatrixRow>
                {d.transfers && (
                  <Fragment>
                    <MatrixRow className={cfSection}><MatrixCell colSpan={cols.length + 1}>Transferências</MatrixCell></MatrixRow>
                    <MatrixRow>
                      <MatrixCell>Transferências (líquido)</MatrixCell>
                      {cells(d.transfers, undefined, true)}
                    </MatrixRow>
                  </Fragment>
                )}
                <MatrixRow className={cfSection}><MatrixCell colSpan={cols.length + 1}>Saldo</MatrixCell></MatrixRow>
                <MatrixRow className={cfTotal}>
                  <MatrixCell>Saldo do período</MatrixCell>
                  {cells(d.periodBalance, undefined, true)}
                </MatrixRow>
                <MatrixRow className={cfTotal}>
                  <MatrixCell>Saldo final</MatrixCell>
                  {cells(d.closingBalance, undefined, true)}
                </MatrixRow>
              </MatrixBody>
            </TableSurface>
          </SurfaceCard>
          <p className="muted" style={{ margin: 0 }}>
            Realizado considera lançamentos recebidos/pagos pela data da baixa; previsto soma o realizado aos lançamentos em aberto pelo vencimento. Transferências entre contas não entram nos totais por categoria.
          </p>
        </>
      )}
    </div>
  );
}
