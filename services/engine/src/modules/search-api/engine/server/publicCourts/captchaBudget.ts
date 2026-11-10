import type { PublicCourt, PublicLookupKind } from '@prisma/client';
import { fromZonedTime } from 'date-fns-tz';
import { APP_TIMEZONE, dateKeyInTimezone } from '../../lib/dates';
import { db } from '../db';
import { getIntegration, saveIntegration } from '../integrationConfig';
import { PUBLIC_COURT_DEFS } from './courts';

/**
 * Salvaguardas do CAPTCHA pago, conferidas na reserva
 * da tarefa, sob uma trava única (duas coletas não passam juntas do limite):
 * - orçamento diário e mensal em US$ da plataforma (card do 2Captcha) e, opcional, diário por
 *   tribunal: soma o custo informado (`CaptchaSolve.costUsd`) às tarefas pendentes vezes o custo
 *   médio (`pendingCostUsd`);
 * - política por finalidade: a busca manual (e o teste do painel) pode; o monitoramento só com
 *   sinal de mudança (Fase 3, `signal`) ou na primeira coleta do processo (`RealCourtDataProvider`
 *   passa `signal` sem `since`); o enriquecimento usa só uma fatia do orçamento diário
 *   (`enrichmentShare`);
 * - pausa de 6 h no tribunal quando rejeições e falhas passam de 30% nas últimas 50 tarefas
 *   (com pelo menos 20) criadas depois do fim da pausa anterior: sem esse corte, a janela não
 *   mudava durante a pausa (nenhuma tarefa nova) e a pausa se renovava sozinha para sempre;
 * - aprovação: o CAPTCHA automático só resolve com o registro de quem aprovou os termos do
 *   portal (`captchaApprovedAt`/`captchaApprovedBy`); no PJe, também a aprovação explícita da
 *   Res. CNJ 185/2013, art. 29, §3º (`pjeApproved`).
 * - saldo: com a marca de saldo esgotado no card (`balanceExhaustedAt`, gravada pelo erro
 *   `ERROR_ZERO_BALANCE` e retirada por uma leitura de saldo positiva), nenhuma reserva.
 * O custo é do aplicativo, sem atribuição ao escritório que disparou a coleta (decisão D3 do plano
 * dos TRTs, revista em 16/10/2026).
 * Sem orçamento ou sem permissão, a reserva não acontece: a consulta segue sem CAPTCHA e cai no
 * JUS.BR, sem gasto. A reserva grava a intenção (`CaptchaSolve` PENDING) na mesma transação.
 */

export const CAPTCHA_DEFAULTS = {
  dailyBudgetUsd: 1,
  monthlyBudgetUsd: 20,
  enrichmentShare: 0.2,
  pendingCostUsd: 0.003,
  lowBalanceUsd: 2,
};
/** Janela, mínimo de tarefas e proporção de rejeições e falhas da pausa (também no aviso da cobertura). */
export const PAUSE_WINDOW = 50;
export const PAUSE_MIN_TASKS = 20;
export const PAUSE_RATIO = 0.3;
const PAUSE_MS = 6 * 3_600_000;
/** Parte do teto diário de consultas do tribunal reservada à busca manual. */
export const LOOKUP_RESERVE_SHARE = 0.3;

export type CaptchaPurpose = PublicLookupKind;
export type CaptchaRefusal =
  | 'NOT_APPROVED'
  | 'PJE_NOT_APPROVED'
  | 'PAUSED'
  | 'NO_BALANCE'
  | 'DAILY_BUDGET'
  | 'MONTHLY_BUDGET'
  | 'COURT_BUDGET'
  | 'ENRICHMENT_SHARE';

export const CAPTCHA_REFUSAL_MESSAGES: Record<CaptchaRefusal, string> = {
  NOT_APPROVED: 'O CAPTCHA automático deste tribunal não tem a aprovação dos termos registrada no painel.',
  PJE_NOT_APPROVED:
    'O CAPTCHA pago no PJe exige a aprovação explícita no painel (Res. CNJ 185/2013, art. 29, §3º).',
  PAUSED: 'CAPTCHA pausado no tribunal por rejeições e falhas recentes.',
  NO_BALANCE: 'O saldo do 2Captcha acabou. Recarregue e use “Testar conexão” no card do 2Captcha.',
  DAILY_BUDGET: 'Orçamento diário do CAPTCHA esgotado.',
  MONTHLY_BUDGET: 'Orçamento mensal do CAPTCHA esgotado.',
  COURT_BUDGET: 'Orçamento diário do CAPTCHA deste tribunal esgotado.',
  ENRICHMENT_SHARE: 'A fatia do enriquecimento no orçamento do CAPTCHA acabou hoje.',
};

function money(value: unknown, fallback: number): number {
  const number =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

/** Orçamento do card do 2Captcha (config do `TWOCAPTCHA`). */
export async function captchaBudget() {
  const state = await getIntegration('TWOCAPTCHA');
  return {
    dailyBudgetUsd: money(state.config.dailyBudgetUsd, CAPTCHA_DEFAULTS.dailyBudgetUsd),
    monthlyBudgetUsd: money(state.config.monthlyBudgetUsd, CAPTCHA_DEFAULTS.monthlyBudgetUsd),
    enrichmentShare: Math.min(1, money(state.config.enrichmentShare, CAPTCHA_DEFAULTS.enrichmentShare)),
    pendingCostUsd: money(state.config.pendingCostUsd, CAPTCHA_DEFAULTS.pendingCostUsd),
    lowBalanceUsd: money(state.config.lowBalanceUsd, CAPTCHA_DEFAULTS.lowBalanceUsd),
    /** Saldo esgotado desde (ISO), até uma leitura de saldo positiva. */
    balanceExhaustedAt:
      typeof state.config.balanceExhaustedAt === 'string' && state.config.balanceExhaustedAt
        ? state.config.balanceExhaustedAt
        : null,
    lastBalanceUsd: typeof state.config.lastBalanceUsd === 'number' ? state.config.lastBalanceUsd : null,
  };
}

/** Início do dia e do mês de `now` no fuso do app (antes, `now` era ignorado e valia o relógio). */
function dayStart(now: Date): Date {
  return fromZonedTime(`${dateKeyInTimezone(now, APP_TIMEZONE)}T00:00:00`, APP_TIMEZONE);
}
function monthStart(now: Date): Date {
  return fromZonedTime(`${dateKeyInTimezone(now, APP_TIMEZONE).slice(0, 8)}01T00:00:00`, APP_TIMEZONE);
}

/**
 * Reserva uma tarefa paga: confere aprovação, pausa e orçamento sob a trava e grava a intenção
 * (`CaptchaSolve` PENDING). Devolve o id da intenção ou o motivo da recusa. O monitoramento resolve
 * CAPTCHA em toda coleta (não só com sinal de mudança): o tribunal com 2Captcha vem antes do JUS.BR.
 */
export async function reserveCaptchaTask(input: {
  court: PublicCourt;
  kind: string;
  purpose: CaptchaPurpose;
  /** Sistema do perfil consultado (o PJe exige `pjeApproved`). */
  system?: string;
  collectionId?: string;
  now?: Date;
}): Promise<{ id: string } | { refused: CaptchaRefusal }> {
  const now = input.now ?? new Date();
  const def = PUBLIC_COURT_DEFS[input.court];
  const courtState = await getIntegration(def.integration, { fresh: true });
  if (!courtState.config.captchaApprovedAt) return { refused: 'NOT_APPROVED' };
  if ((input.system ?? def.system) === 'PJE' && courtState.config.pjeApproved !== true)
    return { refused: 'PJE_NOT_APPROVED' };
  const pausedUntil =
    typeof courtState.config.captchaPausedUntil === 'string'
      ? Date.parse(courtState.config.captchaPausedUntil)
      : NaN;
  if (Number.isFinite(pausedUntil) && pausedUntil > now.getTime()) return { refused: 'PAUSED' };
  // Rejeições e falhas recentes no tribunal: pausa de 6 h. Depois de uma pausa, só contam as
  // tarefas criadas depois do fim dela (as anteriores já causaram a pausa).
  const recent = await db.captchaSolve.findMany({
    where: {
      court: input.court,
      status: { in: ['SOLVED', 'FAILED', 'REJECTED'] },
      ...(Number.isFinite(pausedUntil) ? { createdAt: { gt: new Date(pausedUntil) } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: PAUSE_WINDOW,
    select: { status: true },
  });
  const bad = recent.filter((item) => item.status !== 'SOLVED').length;
  if (recent.length >= PAUSE_MIN_TASKS && bad / recent.length > PAUSE_RATIO) {
    await saveIntegration(def.integration, {
      config: { captchaPausedUntil: new Date(now.getTime() + PAUSE_MS).toISOString() },
    });
    return { refused: 'PAUSED' };
  }
  const budget = await captchaBudget();
  if (budget.balanceExhaustedAt) return { refused: 'NO_BALANCE' };
  const courtDaily =
    courtState.config.captchaDailyBudgetUsd === undefined ||
    courtState.config.captchaDailyBudgetUsd === null ||
    courtState.config.captchaDailyBudgetUsd === ''
      ? null
      : money(courtState.config.captchaDailyBudgetUsd, Infinity);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('captcha-budget'))`;
    const spent = async (where: { createdAt: { gte: Date }; court?: PublicCourt; purpose?: string }) => {
      const [paid, pending] = await Promise.all([
        tx.captchaSolve.aggregate({ where, _sum: { costUsd: true } }),
        tx.captchaSolve.count({ where: { ...where, status: { in: ['PENDING', 'UNKNOWN'] }, costUsd: null } }),
      ]);
      return Number(paid._sum.costUsd ?? 0) + pending * budget.pendingCostUsd;
    };
    const today = { createdAt: { gte: dayStart(now) } };
    const next = budget.pendingCostUsd;
    if ((await spent(today)) + next > budget.dailyBudgetUsd) return { refused: 'DAILY_BUDGET' as const };
    if ((await spent({ createdAt: { gte: monthStart(now) } })) + next > budget.monthlyBudgetUsd)
      return { refused: 'MONTHLY_BUDGET' as const };
    if (courtDaily !== null && (await spent({ ...today, court: input.court })) + next > courtDaily)
      return { refused: 'COURT_BUDGET' as const };
    if (
      input.purpose === 'ENRICHMENT' &&
      (await spent({ ...today, purpose: 'ENRICHMENT' })) + next >
        budget.dailyBudgetUsd * budget.enrichmentShare
    )
      return { refused: 'ENRICHMENT_SHARE' as const };
    const solve = await tx.captchaSolve.create({
      data: {
        court: input.court,
        kind: input.kind,
        status: 'PENDING',
        collectionId: input.collectionId,
        purpose: input.purpose,
      },
      select: { id: true },
    });
    return { id: solve.id };
  });
}

/** Orçamento e gasto de hoje e do mês (página do 2Captcha), com as pendentes estimadas. */
export async function budgetView() {
  const budget = await captchaBudget();
  const now = new Date();
  const total = async (since: Date) => {
    const [paid, pending] = await Promise.all([
      db.captchaSolve.aggregate({ where: { createdAt: { gte: since } }, _sum: { costUsd: true } }),
      db.captchaSolve.count({
        where: { createdAt: { gte: since }, status: { in: ['PENDING', 'UNKNOWN'] }, costUsd: null },
      }),
    ]);
    return Math.round((Number(paid._sum.costUsd ?? 0) + pending * budget.pendingCostUsd) * 10_000) / 10_000;
  };
  return {
    ...budget,
    spentTodayUsd: await total(dayStart(now)),
    spentMonthUsd: await total(monthStart(now)),
  };
}
