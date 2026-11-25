import type { ChargeGroup } from '@orvya/shared';
import type { KpiTone } from '@orvya/ui';

/**
 * Tom de cada situação: o do indicador (`Kpi`: valor e barra) e o preenchimento do gráfico de barras, os mesmos tokens
 * de status do tema (no escuro eles clareiam junto com o valor do indicador).
 */
export const GROUP_TONE: Record<ChargeGroup, { tone: KpiTone; fill: string }> = {
  RECEIVED: { tone: 'success', fill: 'var(--success)' },
  CONFIRMED: { tone: 'accent', fill: 'var(--primary)' },
  PENDING: { tone: 'warning', fill: 'var(--warning)' },
  OVERDUE: { tone: 'danger', fill: 'var(--destructive)' },
};
