import {
  TableCell as MatrixCell,
  TableHeader as MatrixHeader,
  TableRow as MatrixRow,
  TableHead as MatrixHead,
  TableBody as MatrixBody,
} from '@orvya/ui/shadcn/table';
import { Card, TableSurface } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { Fragment, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Icon, Button, FilterButton, FilterChips, PeriodNav, PageLoading, type FilterGroup } from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/format';
import { useAccounts, useCostCenters } from './api';

/**
 * Tabela do fluxo de caixa: primeira coluna fixa na rolagem horizontal, no fundo do cartão (no escuro, o fundo da
 * página destoava dele); linhas de seção e de total.
 */
const cfTable =
  'text-sm tabular-nums [&_td]:border-b [&_td]:border-border [&_td]:p-2 [&_td]:text-right [&_td]:whitespace-nowrap ' +
  '[&_th]:border-b [&_th]:border-border [&_th]:bg-muted [&_th]:p-2 [&_th]:text-right [&_th]:whitespace-nowrap ' +
  '[&_td:first-child]:sticky [&_td:first-child]:left-0 [&_td:first-child]:min-w-[220px] [&_td:first-child]:bg-card [&_td:first-child]:text-left ' +
  '[&_th:first-child]:sticky [&_th:first-child]:left-0 [&_th:first-child]:min-w-[220px] [&_th:first-child]:text-left ' +
  // No celular a coluna presa fica com 144 px e o nome quebra linha: sobra espaço para os meses ao rolar.
  'max-md:[&_:is(td,th):first-child]:min-w-36! max-md:[&_:is(td,th):first-child]:max-w-36 max-md:[&_:is(td,th):first-child]:whitespace-normal';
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
  useEffect(
    () =>
      setStart(
        year === thisYear
          ? Math.max(0, Math.min(12 - WINDOW, thisMonth - 2))
          : year < thisYear
            ? 12 - WINDOW
            : 0,
      ),
    [year, thisYear, thisMonth],
  );
  const params = { year, accountIds: accountId || undefined, costCenterIds: costCenterId || undefined };
  const cf = useQuery({
    queryKey: ['financial', 'cash-flow', params],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<CashFlow>('/financial/cash-flow', params, { signal }),
  });
  const d = cf.data;
  const hasInactive = !accountId && (accounts.data ?? []).some((a) => !a.isActive && Number(a.balance) !== 0);
  const groups: FilterGroup[] = [
    {
      key: 'accountId',
      title: 'Conta',
      allLabel: 'Todas as contas',
      options: (accounts.data ?? []).map((a) => ({ value: a.id, label: a.name })),
    },
    {
      key: 'costCenterId',
      title: 'Centro de custo',
      allLabel: 'Todos os centros de custo',
      options: (centers.data ?? []).map((c) => ({ value: c.id, label: c.name })),
    },
  ];
  const months = d ? d.months.slice(start, start + WINDOW) : [];
  // Colunas: passado → realizado; atual → realizado e previsto; futuro → previsto.
  const cols = months.flatMap((m) =>
    m.kind === 'current'
      ? [
          { m, f: 'realized' as const },
          { m, f: 'forecast' as const },
        ]
      : [{ m, f: m.kind === 'past' ? ('realized' as const) : ('forecast' as const) }],
  );
  const cells = (vals: Cell[], cls?: string, negativeRed = false) =>
    cols.map(({ m, f }) => {
      const v = vals[m.index][f];
      return (
        <MatrixCell
          key={`${m.index}-${f}`}
          className={clsx(
            m.kind === 'current' && cfCurrent,
            cls,
            negativeRed && Number(v) < 0 && 'money-out',
          )}
        >
          {Number(v) === 0 && !negativeRed ? <span className="text-muted-foreground">—</span> : formatBRL(v)}
        </MatrixCell>
      );
    });
  return (
    <div className="stack-sm">
      <div>
        <div className="page-toolbar">
          <PeriodNav
            label={`Fluxo de caixa de ${year}`}
            previousLabel="Ano anterior"
            nextLabel="Próximo ano"
            onPrevious={() => setYear(year - 1)}
            onNext={() => setYear(year + 1)}
          />
          <FilterButton
            title="Filtros do fluxo de caixa"
            groups={groups}
            value={{ accountId, costCenterId }}
            onApply={(next) => {
              setAccountId(next.accountId ?? '');
              setCostCenterId(next.costCenterId ?? '');
            }}
          />
        </div>
        <FilterChips
          className="mt-2"
          groups={groups}
          value={{ accountId, costCenterId }}
          onRemove={(key) => (key === 'accountId' ? setAccountId('') : setCostCenterId(''))}
        />
      </div>
      {cf.isError ? (
        <ErrorCard error={cf.error} onRetry={() => cf.refetch()} />
      ) : !d ? (
        <PageLoading />
      ) : (
        <>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <Button
              variant="link"
              size="sm"
              icon={<Icon name="angle-left" />}
              disabled={start === 0}
              onClick={() => setStart(Math.max(0, start - 1))}
            >
              Meses anteriores
            </Button>
            <Button
              variant="link"
              size="sm"
              iconRight={<Icon name="angle-right" />}
              disabled={start >= 12 - WINDOW}
              onClick={() => setStart(Math.min(12 - WINDOW, start + 1))}
            >
              Próximos meses
            </Button>
          </div>
          <Card flush>
            <TableSurface compact caption={`Fluxo de caixa de ${year}`} className={cfTable}>
              <MatrixHeader>
                <MatrixRow>
                  <MatrixHead scope="col">Descrição</MatrixHead>
                  {cols.map(({ m, f }) => (
                    <MatrixHead
                      key={`${m.index}-${f}`}
                      scope="col"
                      className={clsx(m.kind === 'current' && cfCurrent)}
                    >
                      {m.label}
                      <br />
                      <span className="text-muted-foreground">
                        {f === 'realized' ? 'Realizado' : 'Previsto'}
                      </span>
                    </MatrixHead>
                  ))}
                </MatrixRow>
              </MatrixHeader>
              <MatrixBody>
                <MatrixRow className={cfTotal}>
                  <MatrixCell>Saldo anterior</MatrixCell>
                  {cells(d.openingBalance, undefined, true)}
                </MatrixRow>
                <MatrixRow className={cfSection}>
                  <MatrixCell colSpan={cols.length + 1}>Entradas</MatrixCell>
                </MatrixRow>
                {d.inflows.map((r) => (
                  <MatrixRow key={`in-${r.categoryId}`}>
                    <MatrixCell>
                      <span className={cfDot} style={{ background: r.color }} aria-hidden />
                      {r.parentName ? `${r.parentName} › ${r.name}` : r.name}
                    </MatrixCell>
                    {cells(r.values)}
                  </MatrixRow>
                ))}
                {!d.inflows.length && (
                  <MatrixRow>
                    <MatrixCell className="">Nenhuma entrada no período</MatrixCell>
                    {cells(d.inflowTotal)}
                  </MatrixRow>
                )}
                <MatrixRow className={cfTotal}>
                  <MatrixCell>Total</MatrixCell>
                  {cells(d.inflowTotal, 'money-in')}
                </MatrixRow>
                <MatrixRow className={cfSection}>
                  <MatrixCell colSpan={cols.length + 1}>Saídas</MatrixCell>
                </MatrixRow>
                {d.outflows.map((r) => (
                  <MatrixRow key={`out-${r.categoryId}`}>
                    <MatrixCell>
                      <span className={cfDot} style={{ background: r.color }} aria-hidden />
                      {r.parentName ? `${r.parentName} › ${r.name}` : r.name}
                    </MatrixCell>
                    {cells(r.values)}
                  </MatrixRow>
                ))}
                {!d.outflows.length && (
                  <MatrixRow>
                    <MatrixCell className="">Nenhuma saída no período</MatrixCell>
                    {cells(d.outflowTotal)}
                  </MatrixRow>
                )}
                <MatrixRow className={cfTotal}>
                  <MatrixCell>Total</MatrixCell>
                  {cells(d.outflowTotal, 'money-out')}
                </MatrixRow>
                {d.transfers && (
                  <Fragment>
                    <MatrixRow className={cfSection}>
                      <MatrixCell colSpan={cols.length + 1}>Transferências</MatrixCell>
                    </MatrixRow>
                    <MatrixRow>
                      <MatrixCell>Transferências (líquido)</MatrixCell>
                      {cells(d.transfers, undefined, true)}
                    </MatrixRow>
                  </Fragment>
                )}
                <MatrixRow className={cfSection}>
                  <MatrixCell colSpan={cols.length + 1}>Saldo</MatrixCell>
                </MatrixRow>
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
          </Card>
          <p className="muted" style={{ margin: 0 }}>
            Realizado: pela data da baixa. Previsto: o realizado mais os lançamentos em aberto, pelo
            vencimento. O saldo inicial de cada conta entra no mês do Início cadastrado.
            {hasInactive && ' Os saldos incluem as contas inativas.'}
          </p>
        </>
      )}
    </div>
  );
}
