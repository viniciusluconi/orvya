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
export const GROUP_HELP: Record<ChargeGroup, string> = {
  RECEIVED: 'Cobranças pagas com o valor já disponível no saldo da conta no provedor (inclui as recebidas em dinheiro ou com baixa manual).',
  CONFIRMED: 'Pagamentos confirmados que aguardam a liberação do valor no saldo (ex.: cartão de crédito).',
  PENDING: 'Cobranças emitidas que ainda não venceram e aguardam o pagamento.',
  OVERDUE: 'Cobranças com o vencimento expirado e sem pagamento.',
};
