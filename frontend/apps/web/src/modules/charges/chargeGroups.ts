import type { ChargeGroup } from '@orvya/shared';

/** Cor de cada situação: texto do valor e preenchimento da barra (tokens do tema). */
export const GROUP_TONE: Record<ChargeGroup, { text: string; bar: string; fill: string }> = {
  RECEIVED: { text: 'text-green-700 dark:text-green-400', bar: '[&>[data-slot=progress-indicator]]:bg-green-600', fill: 'var(--color-green-600)' },
  CONFIRMED: { text: 'text-primary-text', bar: '[&>[data-slot=progress-indicator]]:bg-primary-action', fill: 'var(--primary)' },
  PENDING: { text: 'text-amber-700 dark:text-amber-400', bar: '[&>[data-slot=progress-indicator]]:bg-amber-500', fill: 'var(--color-amber-500)' },
  OVERDUE: { text: 'text-destructive', bar: '[&>[data-slot=progress-indicator]]:bg-destructive', fill: 'var(--destructive)' },
};
export const GROUP_HELP: Record<ChargeGroup, string> = {
  RECEIVED: 'Cobranças pagas com o valor já disponível no saldo da conta no provedor (inclui as recebidas em dinheiro ou com baixa manual).',
  CONFIRMED: 'Pagamentos confirmados que aguardam a liberação do valor no saldo (ex.: cartão de crédito).',
  PENDING: 'Cobranças emitidas que ainda não venceram e aguardam o pagamento.',
  OVERDUE: 'Cobranças com o vencimento expirado e sem pagamento.',
};
