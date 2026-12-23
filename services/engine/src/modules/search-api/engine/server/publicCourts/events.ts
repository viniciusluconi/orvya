import type {
  ServiceName,
  PublicCourt,
  PublicFallbackOutcome,
  PublicLookupEvent,
  PublicLookupKind,
  PublicLookupOutcome,
} from '@prisma/client';
import { Prisma } from '@prisma/client';
import { fromZonedTime } from 'date-fns-tz';
import { APP_TIMEZONE, todayKey } from '../../lib/dates';
import { db } from '../db';
import { reportService } from '../heartbeat';
import { logServerFailure } from '../securityLog';
import { PUBLIC_COURT_DEFS, type PublicGrade } from './courts';
import { PUBLIC_ERROR_MESSAGES, type CaptchaTrace, type PublicCourtErrorCode } from './types';

/**
 * Registro das consultas públicas (`PublicLookupEvent`) e o que o painel deriva dele: situação do
 * conector, estatísticas por período e histórico. Tudo vem do banco, então os números continuam
 * certos depois de reiniciar o app ou o worker.
 *
 * O resultado gravado é sempre o do tribunal; o fallback do JUS.BR fica em `fallback` (uma busca
 * concluída pelo JUS.BR não vira sucesso da consulta pública). Os testes do painel (`TEST`) entram
 * na situação e no histórico, mas não nas estatísticas de uso.
 */

export type PublicEventInput = {
  court: PublicCourt;
  kind: PublicLookupKind;
  outcome: PublicLookupOutcome;
  errorCode?: PublicCourtErrorCode | null;
  message?: string | null;
  durationMs: number;
  captcha: CaptchaTrace;
  httpRequests?: number;
  movements?: number | null;
  tenantId?: string | null;
  numberDigits?: string | null;
  /** Instância consultada (ausente: 1º grau). */
  grade?: PublicGrade;
  /** Serviço do sinal: o do perfil consultado (`PUBLIC_<TRIBUNAL>_G2` no 2º grau). */
  service?: ServiceName;
};

export async function recordPublicEvent(input: PublicEventInput): Promise<string | null> {
  const ok = input.outcome !== 'ERROR';
  // `reportService` não lança (falha do sinal só vai para o log).
  await reportService(
    input.service ?? PUBLIC_COURT_DEFS[input.court].service,
    ok,
    ok ? null : (input.message ?? (input.errorCode ? PUBLIC_ERROR_MESSAGES[input.errorCode] : null)),
  );
  try {
    const row = await db.publicLookupEvent.create({
      data: {
        court: input.court,
        kind: input.kind,
        outcome: input.outcome,
        errorCode: input.errorCode ?? null,
        message: input.message?.slice(0, 300) ?? null,
        durationMs: Math.max(0, Math.round(input.durationMs)),
        captcha: input.captcha,
        httpRequests: input.httpRequests ?? 0,
        movements: input.movements ?? null,
        tenantId: input.tenantId ?? null,
        numberDigits: input.numberDigits ?? null,
        grade: input.grade && input.grade !== 'G1' ? input.grade : null,
      },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    logServerFailure('publicCourts/events:record', error);
    return null;
  }
}

/** Tempo entre duas coletas para a segunda valer como nova tentativa (a busca e a importação leem em seguida). */
const RETRY_GAP_MS = 20 * 60_000;

/** Uma coleta anterior do mesmo número parou no mesmo ponto (a mesma mensagem) nos últimos dias. */
export async function stoppedBefore(
  input: Pick<PublicEventInput, 'court' | 'grade'> & { numberDigits: string; message: string },
): Promise<boolean> {
  try {
    const row = await db.publicLookupEvent.findFirst({
      where: {
        court: input.court,
        numberDigits: input.numberDigits,
        grade: input.grade && input.grade !== 'G1' ? input.grade : null,
        message: input.message.slice(0, 300),
        createdAt: { gte: new Date(Date.now() - STATUS_DAYS * 86_400_000), lt: new Date(Date.now() - RETRY_GAP_MS) },
      },
      select: { id: true },
    });
    return row !== null;
  } catch (error) {
    logServerFailure('publicCourts/events:stopped', error);
    return false;
  }
}

/** Resultado do JUS.BR usado depois da falha (ou da falta de resultado) da consulta pública. */
export async function recordFallback(
  eventId: string | null,
  fallback: PublicFallbackOutcome,
  durationMs: number,
): Promise<void> {
  if (!eventId) return;
  await db.publicLookupEvent
    .update({ where: { id: eventId }, data: { fallback, fallbackMs: Math.max(0, Math.round(durationMs)) } })
    .catch((error) => logServerFailure('publicCourts/events:fallback', error));
}

// ---------- Situação ----------

export type PublicCourtStatus = 'WORKING' | 'UNSTABLE' | 'ERROR' | 'DISABLED' | 'UNVERIFIED';

/** Eventos considerados na situação: os 10 mais recentes dos últimos 7 dias. */
const STATUS_WINDOW = 10;
const STATUS_DAYS = 7;

/**
 * Validade do teste de conexão. O que funcionou vale até a verificação da semana seguinte, com um dia de folga; o que
 * falhou é repetido nos dias úteis (`searchApi.probes.retry`) e vale três dias, para atravessar o fim de semana.
 */
const TEST_OK_MS = 8 * 86_400_000;
const TEST_FAILED_MS = 3 * 86_400_000;
export const testIsCurrent = (at: Date, ok: boolean): boolean =>
  Date.now() - at.getTime() <= (ok ? TEST_OK_MS : TEST_FAILED_MS);

type StatusEvent = Pick<PublicLookupEvent, 'outcome' | 'errorCode' | 'message' | 'createdAt' | 'kind'>;

/**
 * Situação do conector a partir das consultas recentes: o fluxo funciona quando a consulta chega
 * a um resultado (processo encontrado ou "não encontrado"); falha de CAPTCHA, bloqueio, rede ou
 * página fora do formato é erro. Portal que abre mas não consulta não é "Funcionando".
 */
export function courtStatusFrom(
  enabled: boolean,
  events: StatusEvent[],
  limiter: { circuitOpenUntil: string | null },
): { status: PublicCourtStatus; message: string } {
  if (!enabled) return { status: 'DISABLED', message: 'Integração desativada.' };
  if (limiter.circuitOpenUntil)
    return {
      status: 'ERROR',
      message: 'Consultas pausadas após falhas seguidas do tribunal. Elas voltam sozinhas em alguns minutos.',
    };
  if (events.length === 0)
    return {
      status: 'UNVERIFIED',
      message: 'Ainda sem consultas para confirmar o funcionamento. Use “Testar conexão”.',
    };
  const errors = events.filter((event) => event.outcome === 'ERROR');
  const last = events[0];
  // Coleta parcial de um processo grande (andamentos além da página lida) não diz nada do tribunal:
  // só é instável quando as últimas consultas (até três) foram todas parciais.
  const partial = (event: StatusEvent) =>
    event.outcome === 'SUCCESS' && Boolean(event.message?.startsWith('Coleta parcial'));
  if (events.slice(0, 3).every(partial))
    return {
      status: 'UNSTABLE',
      message: 'O processo foi encontrado, mas a coleta dos andamentos está parcial.',
    };
  const lastMessage = (event: StatusEvent) =>
    event.message ??
    (event.errorCode ? PUBLIC_ERROR_MESSAGES[event.errorCode as PublicCourtErrorCode] : null) ??
    'A última consulta falhou.';
  if (last.outcome === 'ERROR') {
    const recent = events.slice(0, 3);
    if (recent.length === events.length && errors.length === events.length)
      return { status: 'ERROR', message: lastMessage(last) };
    if (recent.every((event) => event.outcome === 'ERROR'))
      return { status: 'ERROR', message: lastMessage(last) };
    return { status: 'UNSTABLE', message: `Falhas intermitentes: ${lastMessage(last)}` };
  }
  if (errors.length >= 3)
    return { status: 'UNSTABLE', message: 'A última consulta funcionou, mas houve falhas recentes.' };
  return {
    status: 'WORKING',
    message:
      last.outcome === 'SUCCESS'
        ? 'Consulta funcionando normalmente. Última consulta realizada com sucesso.'
        : 'Consulta funcionando normalmente (a última não encontrou o processo).',
  };
}

/** Recusas de configuração do próprio Orvya: não dizem nada sobre o tribunal. */
const OWN_REFUSALS: PublicCourtErrorCode[] = ['DISABLED', 'DAILY_LIMIT', 'NOT_SUPPORTED'];
/**
 * Consultas que nem chegaram a um resultado por espera (fila do Orvya, pausa pedida pelo tribunal,
 * intervalo entre logins): são demora, não erro do conector. Ficam fora da página pública de status.
 */
export const NOT_CONNECTOR_FAILURES: PublicCourtErrorCode[] = [...OWN_REFUSALS, 'BUSY', 'RATE_LIMITED', 'LOGIN_COOLDOWN'];

export async function recentStatusEvents(
  court: PublicCourt,
  ignoredCodes: PublicCourtErrorCode[] = OWN_REFUSALS,
): Promise<StatusEvent[]> {
  return db.publicLookupEvent.findMany({
    where: {
      court,
      createdAt: { gte: new Date(Date.now() - STATUS_DAYS * 86_400_000) },
      OR: [{ errorCode: null }, { errorCode: { notIn: ignoredCodes } }],
      NOT: { kind: 'TEST', outcome: 'ERROR', createdAt: { lt: new Date(Date.now() - TEST_FAILED_MS) } },
    },
    orderBy: { createdAt: 'desc' },
    take: STATUS_WINDOW,
    select: { outcome: true, errorCode: true, message: true, createdAt: true, kind: true },
  });
}

// ---------- Estatísticas ----------

export const STATS_PERIODS = ['24h', '7d', '30d', 'all'] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];

export function periodStart(period: StatsPeriod, now = Date.now()): Date | null {
  switch (period) {
    case '24h':
      return new Date(now - 86_400_000);
    case '7d':
      return new Date(now - 7 * 86_400_000);
    case '30d':
      return new Date(now - 30 * 86_400_000);
    case 'all':
      return null;
  }
}

export type CourtStats = {
  total: number;
  httpRequests: number;
  officesServed: number;
  duplicatesAvoided: number;
  captchaAvoided: number;
  costUsd: number | null;
  unknownCostCount: number;
  success: number;
  errors: number;
  notFound: number;
  /** Consultas concluídas sem erro (com ou sem resultado), em % de 0 a 100; `null` sem consultas. */
  successRate: number | null;
  fallbackUsed: number;
  fallbackSuccess: number;
  captchaFound: number;
  captchaSolved: number;
  /** PJe-JT: consultas que reaproveitaram o token de um CAPTCHA anterior, sem custo. */
  captchaReused: number;
  captchaFailed: number;
  avgDurationMs: number | null;
  lastQueryAt: string | null;
};

type StatsRow = {
  court: PublicCourt;
  total: bigint;
  http_requests: bigint;
  success: bigint;
  errors: bigint;
  not_found: bigint;
  fallback_used: bigint;
  fallback_success: bigint;
  captcha_found: bigint;
  captcha_solved: bigint;
  captcha_reused: bigint;
  captcha_failed: bigint;
  avg_ms: number | null;
  last_at: Date | null;
};

/** Estatísticas de uso por tribunal no período (sem os testes do painel). */
export async function courtStats(period: StatsPeriod): Promise<Map<PublicCourt, CourtStats>> {
  const since = periodStart(period);
  const rows = await db.$queryRaw<StatsRow[]>`
    SELECT "court",
      count(*) AS total,
      sum("httpRequests") AS http_requests,
      count(*) FILTER (WHERE "outcome" = 'SUCCESS') AS success,
      count(*) FILTER (WHERE "outcome" = 'ERROR') AS errors,
      count(*) FILTER (WHERE "outcome" = 'NOT_FOUND') AS not_found,
      count(*) FILTER (WHERE "fallback" IS NOT NULL AND "fallback" <> 'UNAVAILABLE') AS fallback_used,
      count(*) FILTER (WHERE "fallback" = 'SUCCESS') AS fallback_success,
      count(*) FILTER (WHERE "captcha" <> 'NONE') AS captcha_found,
      count(*) FILTER (WHERE "captcha" = 'SOLVED') AS captcha_solved,
      count(*) FILTER (WHERE "captcha" = 'REUSED') AS captcha_reused,
      count(*) FILTER (WHERE "captcha" = 'FAILED') AS captcha_failed,
      avg("durationMs")::float8 AS avg_ms,
      max("createdAt") AS last_at
    FROM "PublicLookupEvent"
    WHERE "kind" <> 'TEST' ${since ? Prisma.sql`AND "createdAt" >= ${since}` : Prisma.empty}
    GROUP BY "court"`;
  const result = new Map<PublicCourt, CourtStats>();
  for (const row of rows) {
    const total = Number(row.total);
    const errors = Number(row.errors);
    result.set(row.court, {
      total,
      httpRequests: Number(row.http_requests),
      officesServed: 0,
      duplicatesAvoided: 0,
      captchaAvoided: 0,
      costUsd: null,
      unknownCostCount: 0,
      success: Number(row.success),
      errors,
      notFound: Number(row.not_found),
      successRate: total > 0 ? Math.round(((total - errors) / total) * 1000) / 10 : null,
      fallbackUsed: Number(row.fallback_used),
      fallbackSuccess: Number(row.fallback_success),
      captchaFound: Number(row.captcha_found),
      captchaSolved: Number(row.captcha_solved),
      captchaReused: Number(row.captcha_reused),
      captchaFailed: Number(row.captcha_failed),
      avgDurationMs: row.avg_ms === null ? null : Math.round(row.avg_ms),
      lastQueryAt: row.last_at?.toISOString() ?? null,
    });
  }
  const [uses, costs] = await Promise.all([
    db.$queryRaw<{ source: string; offices: bigint; duplicates: bigint; captcha: bigint }[]>`
      SELECT "source", count(DISTINCT "tenantId") AS offices,
        count(*) FILTER (WHERE "reused") AS duplicates,
        count(*) FILTER (WHERE "captchaAvoided") AS captcha
      FROM "PublicCollectionUse" WHERE "kind" <> 'TEST'
        ${since ? Prisma.sql`AND "createdAt" >= ${since}` : Prisma.empty}
      GROUP BY "source"`,
    db.captchaSolve.groupBy({
      by: ['court'],
      where: since ? { createdAt: { gte: since } } : {},
      _sum: { costUsd: true },
      _count: { _all: true, costUsd: true },
    }),
  ]);
  for (const use of uses) {
    if (!(use.source in PUBLIC_COURT_DEFS)) continue;
    const court = use.source as PublicCourt;
    const stats = result.get(court) ?? emptyStats();
    stats.officesServed = Number(use.offices);
    stats.duplicatesAvoided = Number(use.duplicates);
    stats.captchaAvoided = Number(use.captcha);
    result.set(court, stats);
  }
  for (const cost of costs)
    if (cost.court) {
      const stats = result.get(cost.court) ?? emptyStats();
      stats.costUsd = cost._sum.costUsd === null ? null : Number(cost._sum.costUsd);
      stats.unknownCostCount = cost._count._all - cost._count.costUsd;
      result.set(cost.court, stats);
    }
  return result;
}

export function emptyStats(): CourtStats {
  return {
    total: 0,
    httpRequests: 0,
    officesServed: 0,
    duplicatesAvoided: 0,
    captchaAvoided: 0,
    costUsd: null,
    unknownCostCount: 0,
    success: 0,
    errors: 0,
    notFound: 0,
    successRate: null,
    fallbackUsed: 0,
    fallbackSuccess: 0,
    captchaFound: 0,
    captchaSolved: 0,
    captchaReused: 0,
    captchaFailed: 0,
    avgDurationMs: null,
    lastQueryAt: null,
  };
}

/** Última consulta de cada tribunal (de qualquer tipo, inclusive teste). */
export async function lastEvents(): Promise<Map<PublicCourt, { at: string; kind: PublicLookupKind }>> {
  const rows = await db.$queryRaw<{ court: PublicCourt; at: Date; kind: PublicLookupKind }[]>`
    SELECT DISTINCT ON ("court") "court", "createdAt" AS at, "kind"
    FROM "PublicLookupEvent" ORDER BY "court", "createdAt" DESC`;
  return new Map(rows.map((row) => [row.court, { at: row.at.toISOString(), kind: row.kind }]));
}

/** Consultas do dia (horário de Brasília), sem os testes: o teto diário do conector. */
export async function todayCount(court: PublicCourt): Promise<number> {
  const since = fromZonedTime(`${todayKey(APP_TIMEZONE)}T00:00:00`, APP_TIMEZONE);
  return db.publicLookupEvent.count({ where: { court, kind: { not: 'TEST' }, createdAt: { gte: since } } });
}

/** Registros com mais de 2 anos saem (rotina de hora em hora do worker). */
export async function cleanupPublicEvents(): Promise<void> {
  const limit = new Date(Date.now() - 730 * 86_400_000);
  await db.publicLookupEvent.deleteMany({ where: { createdAt: { lt: limit } } });
  await db.captchaSolve.deleteMany({ where: { createdAt: { lt: limit } } });
  const ids = await db.publicCollection.findMany({
    where: { expiresAt: { lt: new Date(Date.now() - 7 * 86_400_000) } },
    select: { id: true },
    take: 500,
  });
  if (ids.length)
    await db.publicCollection.deleteMany({
      where: {
        id: { in: ids.map((row) => row.id) },
        expiresAt: { lt: new Date(Date.now() - 7 * 86_400_000) },
      },
    });
  const uses = await db.publicCollectionUse.findMany({
    where: { createdAt: { lt: limit } },
    select: { id: true },
    take: 1000,
  });
  if (uses.length)
    await db.publicCollectionUse.deleteMany({ where: { id: { in: uses.map((row) => row.id) } } });
}
