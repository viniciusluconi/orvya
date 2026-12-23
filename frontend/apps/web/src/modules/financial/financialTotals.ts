import type { KpiTone } from '@orvya/ui';
import type { EntriesPage } from './api';

/**
 * Totais do mês nos indicadores (`Kpi`) de Financeiro › Lançamentos e da Área de trabalho: realizado, a receber e a pagar,
 * com a quantidade de lançamentos, o total de lançamentos (para a participação de cada um) e o tom do indicador. O
 * Realizado soma o que vence no mês, não o que foi baixado nele: `period` diz isso na tela.
 */
export function financialTotals(totals?: EntriesPage['totals']) {
  const items: { label: string; period?: string; value: string; count: number; tone: KpiTone }[] = [
    {
      label: 'Realizado',
      period: 'com vencimento no mês',
      value: totals?.settledBalance ?? '0',
      count: totals?.settledCount ?? 0,
      tone: Number(totals?.settledBalance ?? 0) < 0 ? 'danger' : 'success',
    },
    {
      label: 'A receber',
      value: totals?.inPending ?? '0',
      count: totals?.inPendingCount ?? 0,
      tone: 'warning',
    },
    {
      label: 'A pagar',
      value: totals?.outPending ?? '0',
      count: totals?.outPendingCount ?? 0,
      tone: 'warning',
    },
  ];
  const total = items.reduce((sum, item) => sum + item.count, 0);
  return items.map((item) => ({ ...item, total }));
}
