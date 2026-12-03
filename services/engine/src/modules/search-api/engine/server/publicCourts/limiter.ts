import { randomUUID } from 'node:crypto';
import type { PublicCourt, ServiceName } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { db } from '../db';
import { PUBLIC_COURT_DEFS } from './courts';
import { CIRCUIT_FAILURES, PublicCourtError, type PublicCourtErrorCode } from './types';
import { SEARCH_POLICY } from '../searchPolicy';

/**
 * Ritmo, concorrência e circuito de cada tribunal, compartilhados entre app e worker na linha do
 * `ApiRateState` do serviço `PUBLIC_<TRIBUNAL>` (sempre lida com `SELECT … FOR UPDATE`):
 * - até `concurrency` consultas ao mesmo tempo por tribunal (`inFlight`, uma vaga por consulta, com
 *   validade própria: a vaga de um processo que caiu expira sozinha) e intervalo mínimo entre o
 *   início de duas (`nextAllowedAt`), qualquer que seja a vaga;
 * - 429 do tribunal: pausa (`pausedUntil`) pelo prazo informado;
 * - falhas seguidas do tribunal (rede, bloqueio, página fora do formato): com 3, o circuito abre
 *   por 15 min, dobrando a cada reabertura até 6 h (`circuitGeneration`); um sucesso fecha;
 * - concorrência que se ajusta sozinha (03/12/2026): depois de um 429 (até 10 min além da pausa) ou
 *   de uma consulta cujas respostas do tribunal demoraram em média `SLOW_RESPONSE_MS` ou mais (por
 *   `SLOW_HOLD_MS`), o tribunal fica com uma consulta por vez (`reducedUntil`); passado o prazo, volta
 *   à `concurrency` do painel (até 4). O ritmo (`nextAllowedAt`) vale sempre, qualquer que seja a
 *   saída (direta ou pelas VMs de `egress.ts`).
 * Quem espera a vez (até `waitMs`) dorme fora da transação.
 */

const LEASE_MS = 4 * 60_000;
const CIRCUIT_THRESHOLD = 3;
const CIRCUIT_BASE_MS = 15 * 60_000;
const CIRCUIT_MAX_MS = 6 * 60 * 60_000;
/** Média de resposta do tribunal (por pedido) a partir da qual ele passa a uma consulta por vez. */
const SLOW_RESPONSE_MS = 8_000;
const SLOW_HOLD_MS = 5 * 60_000;
/** Depois da pausa de um 429, mais este tempo com uma consulta por vez. */
const RATE_LIMIT_HOLD_MS = 10 * 60_000;

type Slot = { id: string; until: number };

function slots(value: Prisma.JsonValue, now: number): Slot[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
    const slot = item as Record<string, unknown>;
    return typeof slot.id === 'string' && typeof slot.until === 'number' && slot.until > now
      ? [{ id: slot.id, until: slot.until }]
      : [];
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type CourtSlot = {
  /** Fecha a vaga com o desfecho (circuito, pausa). */
  release(
    outcome: { ok: true } | { ok: false; code: PublicCourtErrorCode; retryAfterMs?: number | null },
    /** Média de resposta dos pedidos ao tribunal nesta consulta (sem a resolução de CAPTCHA). */
    responseMs?: number | null,
  ): Promise<void>;
};

/**
 * Reserva a vez de consultar o tribunal: espera até `waitMs` pela vaga; com o circuito aberto, a
 * pausa ou a espera maior que isso, `PublicCourtError` (`CIRCUIT_OPEN`, `RATE_LIMITED`, `BUSY`).
 */
/** Por quanto tempo a espera de uma consulta de pessoa vale sem ser renovada (ela confere a cada 2 s). */
const HIGH_HOLD_MS = 5_000;

export async function acquireCourtSlot(
  court: PublicCourt,
  options: {
    intervalMs: number;
    waitMs: number;
    diagnostic?: boolean;
    concurrency?: number;
    service?: ServiceName;
    /**
     * `HIGH`: consulta de uma pessoa (busca, cadastro). Enquanto ela espera a vez, as rotinas de fundo
     * (`LOW`: monitoramento, enriquecimento) cedem a vaga (`highWaitUntil`). Antes, o monitoramento do
     * mesmo tribunal ocupava ~80% das vagas durante uma busca por OAB.
     */
    priority?: 'HIGH' | 'LOW';
  },
): Promise<CourtSlot> {
  // O perfil de 2º grau tem ritmo e circuito próprios (`PUBLIC_<TRIBUNAL>_G2`).
  const service = options.service ?? PUBLIC_COURT_DEFS[court].service;
  const deadline = Date.now() + options.waitMs;
  const id = randomUUID();
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? SEARCH_POLICY.concurrency));
  for (;;) {
    const wait = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`INSERT INTO "ApiRateState" ("service", "updatedAt") VALUES (${service}::"ServiceName", now()) ON CONFLICT ("service") DO NOTHING`;
        await tx.$queryRaw`SELECT "service" FROM "ApiRateState" WHERE "service" = ${service}::"ServiceName" FOR UPDATE`;
        const state = await tx.apiRateState.findUniqueOrThrow({ where: { service } });
        const now = Date.now();
        // O "Testar conexão" passa pelo circuito aberto (é como ele fecha), mas não pela pausa.
        if (!options.diagnostic && state.circuitOpenUntil && state.circuitOpenUntil.getTime() > now)
          throw new PublicCourtError('CIRCUIT_OPEN', undefined, state.circuitOpenUntil.getTime() - now);
        if (state.pausedUntil && state.pausedUntil.getTime() > now)
          throw new PublicCourtError('RATE_LIMITED', undefined, state.pausedUntil.getTime() - now);
        const active = slots(state.inFlight, now);
        const nextAllowed = state.nextAllowedAt.getTime();
        // Tribunal lento ou que pediu pausa há pouco: uma consulta por vez até `reducedUntil`.
        const reduced = !options.diagnostic && (state.reducedUntil?.getTime() ?? 0) > now;
        const full = active.length >= (reduced ? 1 : concurrency);
        const lookupWaiting = state.highWaitUntil ? state.highWaitUntil.getTime() : 0;
        const yieldTurn = options.priority === 'LOW' && lookupWaiting > now;
        if (full || nextAllowed > now || yieldTurn) {
          // A consulta de uma pessoa sem vaga marca a espera: as rotinas cedem a próxima vaga a ela.
          if (options.priority === 'HIGH')
            await tx.apiRateState.update({ where: { service }, data: { highWaitUntil: new Date(now + HIGH_HOLD_MS) } });
          // Vagas ocupadas: confere de novo em até 2 s (a consulta em andamento libera antes da validade).
          const until = full ? Math.min(...active.map((slot) => slot.until)) : nextAllowed > now ? nextAllowed : lookupWaiting;
          return Math.max(250, Math.min(until - now, 2_000));
        }
        await tx.apiRateState.update({
          where: { service },
          data: {
            inFlight: [...active, { id, until: now + LEASE_MS }] as Prisma.InputJsonValue,
            nextAllowedAt: new Date(now + options.intervalMs),
          },
        });
        return 0;
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
    if (wait === 0) break;
    if (Date.now() + wait > deadline) throw new PublicCourtError('BUSY');
    await sleep(wait);
  }
  return {
    async release(outcome, responseMs) {
      await db
        .$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "service" FROM "ApiRateState" WHERE "service" = ${service}::"ServiceName" FOR UPDATE`;
          const state = await tx.apiRateState.findUnique({ where: { service } });
          if (!state) return;
          const now = Date.now();
          const active = slots(state.inFlight, now);
          if (!active.some((slot) => slot.id === id)) return;
          const data: Prisma.ApiRateStateUpdateInput = {
            inFlight: active.filter((slot) => slot.id !== id) as Prisma.InputJsonValue,
          };
          if (outcome.ok) {
            data.consecutiveFailures = 0;
            if (state.circuitOpenUntil) data.circuitOpenUntil = null;
            data.circuitGeneration = 0;
          } else if (outcome.code === 'RATE_LIMITED') {
            // Retry-After é um mínimo do servidor; não encurtar nem uma pausa ainda vigente de outra vaga.
            const retry = outcome.retryAfterMs;
            const delay =
              typeof retry === 'number' && Number.isFinite(retry) ? Math.max(60_000, retry) : CIRCUIT_BASE_MS;
            data.pausedUntil = new Date(Math.max(state.pausedUntil?.getTime() ?? 0, now + delay));
            data.reducedUntil = new Date(
              Math.max(state.reducedUntil?.getTime() ?? 0, data.pausedUntil.getTime() + RATE_LIMIT_HOLD_MS),
            );
          } else if (CIRCUIT_FAILURES.has(outcome.code)) {
            const failures = state.consecutiveFailures + 1;
            data.consecutiveFailures = failures;
            if (failures >= CIRCUIT_THRESHOLD) {
              const opens = state.circuitGeneration;
              data.circuitOpenUntil = new Date(
                now + Math.min(CIRCUIT_MAX_MS, CIRCUIT_BASE_MS * 2 ** Math.min(opens, 5)),
              );
              data.circuitGeneration = opens + 1;
              data.consecutiveFailures = 0;
            }
          }
          if (typeof responseMs === 'number' && responseMs >= SLOW_RESPONSE_MS)
            data.reducedUntil = new Date(
              Math.max(
                (data.reducedUntil as Date | undefined)?.getTime() ?? state.reducedUntil?.getTime() ?? 0,
                now + SLOW_HOLD_MS,
              ),
            );
          await tx.apiRateState.update({ where: { service }, data });
        })
        .catch(() => undefined);
    },
  };
}

/** Situação do limitador para o painel (circuito aberto, pausa e falhas seguidas). */
export async function courtLimiterState(
  court: PublicCourt,
  service: ServiceName = PUBLIC_COURT_DEFS[court].service,
) {
  const row = await db.apiRateState.findUnique({
    where: { service },
    select: { circuitOpenUntil: true, pausedUntil: true, reducedUntil: true, consecutiveFailures: true },
  });
  const now = Date.now();
  return {
    circuitOpenUntil:
      row?.circuitOpenUntil && row.circuitOpenUntil.getTime() > now
        ? row.circuitOpenUntil.toISOString()
        : null,
    pausedUntil: row?.pausedUntil && row.pausedUntil.getTime() > now ? row.pausedUntil.toISOString() : null,
    /** Uma consulta por vez até aqui (tribunal lento ou 429 recente). */
    reducedUntil:
      row?.reducedUntil && row.reducedUntil.getTime() > now ? row.reducedUntil.toISOString() : null,
    consecutiveFailures: row?.consecutiveFailures ?? 0,
  };
}
