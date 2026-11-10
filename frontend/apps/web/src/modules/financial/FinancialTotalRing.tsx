import { CountValueRing } from '@/components/SummaryRing';
import type { EntriesPage } from './api';

const GREEN = { color: 'var(--color-green-600)', textClass: 'text-green-700 dark:text-green-400' };
const AMBER = { color: 'var(--color-amber-500)', textClass: 'text-amber-700 dark:text-amber-400' };
const RED = { color: 'var(--destructive)', textClass: 'text-destructive' };

export function financialTotals(totals?: EntriesPage['totals']) {
  const items = [
    { label: 'Realizado', help: 'Recebimentos menos pagamentos já liquidados no mês.', value: totals?.settledBalance ?? '0', count: totals?.settledCount ?? 0, ...(Number(totals?.settledBalance ?? 0) < 0 ? RED : GREEN) },
    { label: 'A receber', help: 'Lançamentos de entrada em aberto com vencimento no mês.', value: totals?.inPending ?? '0', count: totals?.inPendingCount ?? 0, ...AMBER },
    { label: 'A pagar', help: 'Lançamentos de saída em aberto com vencimento no mês.', value: totals?.outPending ?? '0', count: totals?.outPendingCount ?? 0, ...AMBER },
  ];
  const total = items.reduce((sum, item) => sum + item.count, 0);
  return items.map((item) => ({ ...item, total }));
}

export function FinancialTotalRing({ item, showValue = true, loading = false }: {
  item: ReturnType<typeof financialTotals>[number];
  showValue?: boolean;
  loading?: boolean;
}) {
  return (
    <CountValueRing count={item.count} total={item.total} color={item.color} value={item.value} textClass={item.textClass} showValue={showValue} loading={loading} />
  );
}
