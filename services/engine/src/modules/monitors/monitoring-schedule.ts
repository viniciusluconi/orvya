import { AppError } from '../../core/errors';
import { nextDayStart } from '../search-api/engine/lib/dates';

// Compatibilidade com o estado já persistido, que ainda não tem uma coluna para o código do erro.
export const MONITORING_DAILY_QUOTA_MESSAGE = 'Limite diário de consultas judiciais atingido.';
/** Teto diário do conector do tribunal (`DAILY_LIMIT`), a mensagem gravada em `lastError`. */
export const MONITORING_COURT_DAILY_LIMIT_MESSAGE = 'Limite diário de consultas do conector atingido.';
/** Fila de vagas do conector cheia ou login da conta em espera (`BUSY`/`LOGIN_COOLDOWN`). */
export const MONITORING_COURT_BUSY_MESSAGE = 'Consultas ao tribunal adiadas pela capacidade do conector.';

/** Adiamentos que valem até o fim do dia (cotas diárias): a rodada manual não os antecipa. */
export const MONITORING_DAILY_DEFERRAL_MESSAGES: readonly string[] = [
  MONITORING_DAILY_QUOTA_MESSAGE,
  MONITORING_COURT_DAILY_LIMIT_MESSAGE,
];

/**
 * Adiamentos por capacidade (cota do JUS.BR, teto e vagas do conector): nada indica que o processo
 * ou a conexão com o tribunal falharam. Antes, a cota esgotada marcava o processo como "Falha de
 * conexão com o tribunal" na carteira inteira.
 */
export const MONITORING_DEFERRAL_MESSAGES: readonly string[] = [
  ...MONITORING_DAILY_DEFERRAL_MESSAGES,
  MONITORING_COURT_BUSY_MESSAGE,
];

/** Códigos do `AppError` que adiam a coleta por capacidade, sem falha do processo. */
export const MONITORING_DEFERRAL_CODES: ReadonlySet<string> = new Set(['JUSBR_QUOTA', 'COURT_CAPACITY']);

export function isMonitoringDeferral(error: unknown): boolean {
  return error instanceof AppError && MONITORING_DEFERRAL_CODES.has(error.code);
}

export function isDeferralMessage(message: string | null | undefined): boolean {
  return !!message && MONITORING_DEFERRAL_MESSAGES.includes(message);
}

export function monitoringRetryAt(error: unknown, now = new Date()): Date {
  if (error instanceof AppError && error.code === 'JUSBR_QUOTA') return nextDayStart(now);
  if (error instanceof AppError && error.code === 'COURT_CAPACITY' && error.details?.daily === true) return nextDayStart(now);
  const retryAfterMs = error instanceof AppError ? error.details?.retryAfterMs : undefined;
  const delay = typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
    && Number.isFinite(new Date(now.getTime() + retryAfterMs).getTime())
    ? Math.max(30 * 60_000, retryAfterMs) : 30 * 60_000;
  return new Date(now.getTime() + delay);
}
