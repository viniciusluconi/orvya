import { JUSBR_TIMING } from '../jusbr/timing';
import { SEARCH_POLICY } from '../searchPolicy';
import { logServerFailure } from '../securityLog';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { formatInTimeZone } from 'date-fns-tz';
import { APP_TIMEZONE } from '../../lib/dates';
import { LruCache, processSingleton } from '../lru';
import { db, type Tx } from '../db';
import { reportService } from '../heartbeat';
import { CnjAccessError, CnjLimitError } from './errors';
import { MAX_RATE_WAIT_MS, readRateHeaders } from './headers';
import { recordCnjMetric } from './metrics';
import { assertCnjOwnership, routineSignal, sharedRequestSignal } from './ownership';
import { CnjNetworkError, httpRequest, type CnjService, type HttpRequest, type HttpResult } from './http';

export { CnjAccessError, CnjLimitError } from './errors';
export type Priority = 'HIGH' | 'LOW';
export const REQUEST_TIMEOUT_MS = 20_000;

/** DOCUMENTADO PELO CNJ: o DJEN informa o limite nos headers e orienta 1 min após 429.
 * POLÍTICA DA PLATAFORMA: até 4 consultas simultâneas, intervalo de 3 s, margem de 20%, janela
 * deslizante e leases no PostgreSQL.
 * Todas as instâncias e consumidores compartilham a linha.
 * JUS.BR (PDPJ): sem limite documentado. Uma consulta por sessão da conta (`sessionLanes`, 1 a 4)
 * em toda a plataforma, compartilhando o intervalo global da conta em `jusbrPace`: fixo em 3 s no modo
 * conservador; no adaptativo, começa em 3 s, encurta depois de respostas seguidas sem recusa até o
 * piso e dobra na recusa (429 ou recusas de consulta em sequência, `noteJusbrRefusal`), com o piso
 * aprendido (`floorMs`) para não voltar à faixa recusada (`src/server/jusbr/timing.ts`; Portaria CNJ
 * 316/2024, art. 9º).
 */
const WINDOW_MS = 60_000;
/** Menor intervalo entre duas consultas de cada serviço (os cabeçalhos de limite só o aumentam). */
const BASE_INTERVAL_MS: Record<CnjService, number> = {
  DJEN: SEARCH_POLICY.intervalMs,
  JUSBR: JUSBR_TIMING.intervalMs,
};
/** Maior intervalo do DJEN depois de 429 seguidos (abaixo da espera de 60 s das rotinas). */
const DJEN_PENALTY_MAX_MS = 30_000;
/**
 * Pausa do DJEN depois de 429: 1, 2, 4, 8 min… até este teto, nunca menor que o
 * `Retry-After`. Sem repetir a consulta na hora (o trabalho volta à fila e sai depois da pausa).
 */
const RATE_LIMIT_PAUSE_MAX_MS = 15 * 60_000;
/** Variação aleatória somada a cada pausa de 429 (instâncias não voltam todas no mesmo instante). */
const RATE_LIMIT_JITTER_MS = 5_000;
/** O saldo informado (`remaining`) vale só dentro da janela em que chegou. */
const REMAINING_TTL_MS = WINDOW_MS;
/** A quantidade da janela informada (`limit`) vale por 24 h sem nova resposta com ela. */
const LIMIT_TTL_MS = 24 * 60 * WINDOW_MS;
const LEASE_MS = 30_000;
/**
 * A vaga de uma consulta dura o tempo limite dela mais esta folga: a resposta lenta ainda encontra
 * a própria vaga e conta como sucesso (zera as falhas e fecha o circuito). Com a vaga fixa de 30 s,
 * a resposta de 40 s chegava com a vaga vencida e não recuperava nada.
 */
const LEASE_MARGIN_MS = 10_000;
/**
 * Recusa de acesso (401/403) do DJEN: as consultas param por este prazo e uma só volta a tentar, como já acontecia no
 * JUS.BR. Antes, uma única recusa passageira parava a captura de todos os escritórios até alguém usar o "Testar". No
 * JUS.BR, a recusa que chega aqui é da conta da plataforma: continua esperando o painel.
 */
const ACCESS_RETRY_MS: Record<CnjService, number> = { DJEN: 30 * WINDOW_MS, JUSBR: Infinity };
const CIRCUIT_FAILURES = 5;
const CIRCUIT_OPEN_MS = 5 * WINDOW_MS;
const HIGH_WAIT_MS = 2_500;
const MAX_POLL_MS = 1_000;
const MAX_ATTEMPTS = 3;
const MAX_IN_FLIGHT: Record<CnjService, number> = {
  DJEN: SEARCH_POLICY.concurrency,
  JUSBR: SEARCH_POLICY.concurrency,
};
type Lease = {
  id: string;
  until: number;
  generation: number;
  probe: boolean;
  diagnostic: boolean;
  recover: boolean;
};
type StateRow = {
  service: CnjService;
  nextAllowedAt: Date;
  pausedUntil: Date | null;
  intervalMs: number;
  reducedUntil: Date | null;
  lastLimit: number | null;
  lastRemaining: number | null;
  lastResetAt: Date | null;
  rateHeaders: unknown;
  rateLimitStreak: number;
  calmStreak: number;
  floorMs: number | null;
  floorUntil: Date | null;
  recentRefusals: unknown;
  recentRequests: unknown;
  consecutiveFailures: number;
  circuitOpenUntil: Date | null;
  circuitGeneration: number;
  accessBlockedStatus: number | null;
  accessBlockedAt: Date | null;
  inFlight: unknown;
  highWaitUntil: Date | null;
};

function readLeases(value: unknown, now: number): Lease[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Lease[] => {
    if (typeof item !== 'object' || item === null) return [];
    const lease = item as Partial<Lease>;
    return typeof lease.id === 'string' && typeof lease.until === 'number' && lease.until > now
      ? [
          {
            id: lease.id,
            until: lease.until,
            generation: lease.generation ?? -1,
            probe: lease.probe ?? false,
            diagnostic: lease.diagnostic ?? false,
            recover: lease.recover ?? true,
          },
        ]
      : [];
  });
}

/** Instante da última resposta com cabeçalhos de limite (`rateHeaders.at`), pelo relógio do banco. */
function headersAt(state: StateRow): number | null {
  const value = state.rateHeaders;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const at = (value as { at?: unknown }).at;
  return typeof at === 'number' && Number.isFinite(at) ? at : null;
}

/**
 * `limit` e `remaining` informados, só enquanto valem: o saldo é da janela em que chegou (depois
 * dela, um saldo baixo antigo pausava cada resposta sem o cabeçalho) e a quantidade vale por 24 h.
 */
function informed(state: StateRow, now: number) {
  const at = headersAt(state);
  const age = at === null ? Infinity : now - at;
  return {
    limit: age <= LIMIT_TTL_MS ? state.lastLimit : null,
    remaining: age <= REMAINING_TTL_MS ? state.lastRemaining : null,
  };
}

/** Ritmo do JUS.BR pedido pela chamada (configuração do painel lida em `src/server/jusbr/http.ts`). */
export type JusbrPace = { adaptive: boolean; lanes: number };

function paceOf(service: CnjService, pace: JusbrPace | undefined): JusbrPace {
  if (service !== 'JUSBR') return { adaptive: false, lanes: MAX_IN_FLIGHT[service] };
  return {
    adaptive: pace?.adaptive ?? false,
    lanes: Math.max(
      1,
      Math.min(
        JUSBR_TIMING.maxSessionLanes * JUSBR_TIMING.maxConnections,
        Math.floor(pace?.lanes ?? JUSBR_TIMING.maxSessionLanes),
      ),
    ),
  };
}

/** Piso global do JUS.BR: o mínimo técnico do modo adaptativo ou o aprendido numa recusa. */
function jusbrFloor(state: Pick<StateRow, 'floorMs' | 'floorUntil'>, now: number): number {
  const learned = (state.floorUntil?.getTime() ?? 0) > now ? (state.floorMs ?? 0) : 0;
  return Math.max(JUSBR_TIMING.minIntervalMs, learned);
}

/** Intervalo global em vigor: adaptativo (com piso) ou o fixo de 3 s (só cresce em penalidade). */
function jusbrInterval(
  state: Pick<StateRow, 'intervalMs' | 'floorMs' | 'floorUntil'>,
  now: number,
  pace: JusbrPace,
): number {
  return pace.adaptive
    ? Math.max(jusbrFloor(state, now), state.intervalMs)
    : Math.max(BASE_INTERVAL_MS.JUSBR, state.intervalMs);
}

/** Sessões dividem o mesmo ritmo da conta; abrir outra sessão nunca multiplica a taxa de saída. */
function jusbrSpacing(intervalMs: number): number {
  return intervalMs + Math.floor(Math.random() * JUSBR_TIMING.jitterMs);
}

function recentTimes(value: unknown, since: number): number[] {
  return Array.isArray(value) ? value.filter((n): n is number => typeof n === 'number' && n > since) : [];
}

const knownStates = processSingleton('cnj.rateLimiter.knownStates', () => new Set<CnjService>());
async function lockState(tx: Tx, service: CnjService): Promise<StateRow> {
  const select = () =>
    tx.$queryRaw<
      StateRow[]
    >`SELECT * FROM "ApiRateState" WHERE "service" = ${service}::"ServiceName" FOR UPDATE`;
  if (knownStates.has(service)) {
    const rows = await select();
    if (rows[0]) return rows[0];
  }
  await tx.$executeRaw`INSERT INTO "ApiRateState" ("service", "intervalMs", "updatedAt") VALUES (${service}::"ServiceName", ${BASE_INTERVAL_MS[service]}, clock_timestamp()) ON CONFLICT ("service") DO NOTHING`;
  const rows = await select();
  knownStates.add(service);
  return rows[0];
}

function withLock<T>(
  service: CnjService,
  task: (tx: Tx, state: StateRow, now: number) => Promise<T>,
): Promise<T> {
  return db.$transaction(
    async (tx) => {
      const state = await lockState(tx, service);
      // Depois de obter o lock, evita relógios divergentes entre servidores e snapshots anteriores à espera.
      const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS "now"`;
      return task(tx, state, clock.now.getTime());
    },
    { maxWait: 5_000, timeout: 5_000 },
  );
}

export type CallOptions = {
  priority: Priority;
  waitPause: boolean;
  maxAttempts?: number;
  /** Corpo esperado: JSON (padrão) ou binário (certidão em PDF, conferida por `validateBody`). */
  responseType?: 'json' | 'binary';
  validateJson?: (value: unknown) => boolean;
  validateBody?: (body: Buffer, headers: HttpResult['headers']) => boolean;
  /** Exclusivo do teste explícito no painel: sonda mesmo com o circuito aberto ou o acesso suspenso. */
  diagnostic?: boolean;
  /** Testes com várias chamadas só recuperam acesso/circuito no último retorno validado. */
  recoverAccess?: boolean;
  /**
   * Recusas (401/403) que voltam como resposta comum, sem suspender o serviço: no JUS.BR, o 401
   * é sessão vencida ou revogada, tratada pelo login (`src/server/jusbr/session.ts`), e o 403 da
   * busca de um escritório pode negar só aquela consulta (processo sigiloso, critério recusado):
   * quem o recebe confere a conta com uma sondagem neutra antes de suspender
   * (`src/server/jusbr/http.ts`). Fora desta lista, 401/403 suspendem o serviço até o teste do
   * painel ou, no DJEN, até a nova tentativa (`ACCESS_RETRY_MS`).
   */
  refusedAsResponse?: readonly (401 | 403)[];
  signal?: AbortSignal;
  beforeAttempt?: () => Promise<void>;
  /**
   * Chamado logo antes de cada requisição sair (depois da vaga e das conferências): quem cobra
   * por consulta feita (cotas do JUS.BR, `src/server/jusbr/quota.ts`) sabe se algo saiu.
   */
  onDispatch?: () => void;
  /** JUS.BR: modo do ritmo global e sessões (só vagas em voo, sem multiplicar a taxa de saída). */
  jusbrPace?: JusbrPace;
};

function callSignal(options: CallOptions): AbortSignal | undefined {
  const signals = [routineSignal(), sharedRequestSignal(), options.signal].filter(
    (s): s is AbortSignal => s !== undefined,
  );
  return signals.length ? AbortSignal.any(signals) : undefined;
}

async function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new CnjLimitError('BUSY', MAX_POLL_MS);
  await new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new CnjLimitError('BUSY', MAX_POLL_MS));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

type Reservation =
  { ok: true; lease: Lease } | { ok: false; reason: 'PAUSED' | 'CIRCUIT_OPEN' | 'BUSY'; waitMs: number };
async function tryReserve(service: CnjService, options: CallOptions, leaseMs: number): Promise<Reservation> {
  return withLock(service, async (tx, state, now) => {
    await assertCnjOwnership(tx);
    const retryAccessAt = (state.accessBlockedAt?.getTime() ?? 0) + ACCESS_RETRY_MS[service];
    if (state.accessBlockedStatus && !options.diagnostic && now < retryAccessAt)
      throw new CnjAccessError(state.accessBlockedStatus);
    const circuit = state.circuitOpenUntil?.getTime() ?? 0;
    // O "Testar" do painel é a sondagem explícita: consulta mesmo com o circuito aberto (uma de cada
    // vez) e, com sucesso, fecha o circuito.
    if (circuit > now && !options.diagnostic)
      return { ok: false, reason: 'CIRCUIT_OPEN', waitMs: circuit - now };
    const paused = state.pausedUntil?.getTime() ?? 0;
    if (paused > now) return { ok: false, reason: 'PAUSED', waitMs: paused - now };
    const leases = readLeases(state.inFlight, now);
    const pace = paceOf(service, options.jusbrPace);
    const maxInFlight = service === 'JUSBR' ? pace.lanes : MAX_IN_FLIGHT[service];
    // Fora de circuito ou bloqueio, o teste usa uma vaga comum: com consultas lentas em andamento,
    // esperar a fila esvaziar fazia o teste falhar por "muitas consultas".
    const probe = circuit > 0 || Boolean(state.accessBlockedStatus);
    const recent = Array.isArray(state.recentRequests)
      ? state.recentRequests.filter((n): n is number => typeof n === 'number' && n > now - WINDOW_MS)
      : [];
    const { limit, remaining } = informed(state, now);
    const budget = limit ? Math.max(1, Math.floor(limit * 0.8)) : null;
    let waitMs = 0;
    if (options.priority === 'LOW' && (state.highWaitUntil?.getTime() ?? 0) > now) waitMs = 500;
    else if (leases.length >= (probe ? 1 : maxInFlight) || leases.some((l) => l.probe)) waitMs = 250;
    else if (budget !== null && recent.length >= budget) waitMs = Math.max(1, recent[0] + WINDOW_MS - now);
    else if (state.nextAllowedAt.getTime() > now) waitMs = state.nextAllowedAt.getTime() - now;
    if (waitMs > 0) {
      if (options.priority === 'HIGH')
        await tx.apiRateState.update({
          where: { service },
          data: { highWaitUntil: new Date(now + HIGH_WAIT_MS) },
        });
      return { ok: false, reason: 'BUSY', waitMs };
    }
    const spacing =
      service === 'JUSBR'
        ? jusbrSpacing(jusbrInterval(state, now, pace))
        : Math.max(BASE_INTERVAL_MS[service], state.intervalMs);
    const lease: Lease = {
      id: randomUUID(),
      until: now + leaseMs,
      generation: state.circuitGeneration,
      probe,
      diagnostic: Boolean(options.diagnostic),
      recover: options.recoverAccess !== false,
    };
    await tx.apiRateState.update({
      where: { service },
      data: {
        inFlight: [...leases, lease] as unknown as Prisma.InputJsonValue,
        recentRequests: [...recent, now],
        nextAllowedAt: new Date(now + spacing),
        // Cada reserva consome o saldo informado (ainda válido) antes de abrir a conexão.
        ...(remaining !== null ? { lastRemaining: Math.max(0, remaining - 1) } : {}),
      },
    });
    await recordCnjMetric(service, { requests: 1 }, tx);
    return { ok: true, lease };
  });
}

async function acquire(
  service: CnjService,
  options: CallOptions,
  leaseMs: number,
  signal?: AbortSignal,
): Promise<Lease> {
  // O teste do painel espera a vaga como as rotinas: 15 s de espera faziam o teste falhar sem
  // consultar.
  const deadline =
    Date.now() +
    (options.waitPause || options.diagnostic
      ? 60_000
      : service === 'JUSBR'
        ? JUSBR_TIMING.queueWaitMs
        : 15_000);
  for (;;) {
    if (signal?.aborted) throw new CnjLimitError('BUSY', MAX_POLL_MS);
    let result: Reservation;
    try {
      result = await tryReserve(service, options, leaseMs);
    } catch (error) {
      if (error instanceof CnjAccessError || error instanceof CnjLimitError) throw error;
      logServerFailure('cnj/limiter:reserve', error, { service });
      throw new CnjLimitError('BUSY', MAX_POLL_MS);
    }
    if (result.ok) return result.lease;
    // Pausa que termina depois do prazo de espera: devolve o trabalho à fila na hora (antes, o
    // pedido conferia a vaga a cada segundo até o prazo acabar, sem chance de consultar).
    if (
      result.reason === 'CIRCUIT_OPEN' ||
      (result.reason === 'PAUSED' && (!options.waitPause || Date.now() + result.waitMs > deadline)) ||
      Date.now() >= deadline
    )
      throw new CnjLimitError(result.reason, result.waitMs);
    await delay(
      Math.min(result.waitMs, MAX_POLL_MS, Math.max(1, deadline - Date.now())) +
        Math.floor(Math.random() * 100),
      signal,
    );
  }
}

/** Cabeçalhos de limite não interpretados já registrados no log por este processo. */
const loggedHeaders = processSingleton(
  'cnj.rateLimiter.loggedHeaders',
  () => new LruCache<string, true>(200, 24 * 60 * WINDOW_MS),
);

/** Nenhum sucesso ou reinício encurta uma pausa já recebida. Headers de qualquer status contam. */
async function receiveHeaders(
  service: CnjService,
  status: number,
  headers: HttpResult['headers'],
  correlationId: string,
  refusedAsResponse: readonly number[] = [],
  pace: JusbrPace = paceOf(service, undefined),
): Promise<number> {
  const base = BASE_INTERVAL_MS[service];
  const refused = (status === 401 || status === 403) && !refusedAsResponse.includes(status);
  let unknown: string[] = [];
  const waitMs = await withLock(service, async (tx, state, now) => {
    // Retry-After é um mínimo em todos os serviços; o teto de reset continua independente.
    const parsed = readRateHeaders(headers, now, Infinity);
    unknown = parsed.unknown;
    const data: Prisma.ApiRateStateUpdateInput = {};
    let pause = state.pausedUntil?.getTime() ?? 0;
    let next = state.nextAllowedAt.getTime();
    // Só os cabeçalhos desta resposta (antes, os de todas as respostas se somavam para sempre).
    if (Object.keys(parsed.values).length)
      data.rateHeaders = {
        values: parsed.values,
        unknown: parsed.unknown,
        at: now,
      };
    if (parsed.limit !== null) data.lastLimit = parsed.limit;
    if (parsed.remaining !== null) data.lastRemaining = parsed.remaining;
    if (parsed.resetMs !== null) data.lastResetAt = new Date(now + parsed.resetMs);
    if (parsed.retryAfterMs !== null) pause = Math.max(pause, now + parsed.retryAfterMs + 250);
    {
      const previous = informed(state, now);
      const limit = parsed.limit ?? previous.limit;
      const remaining = parsed.remaining ?? previous.remaining;
      const savedReset = state.lastResetAt?.getTime() ?? 0;
      const reset =
        parsed.resetMs !== null
          ? now + parsed.resetMs
          : savedReset > now
            ? Math.min(savedReset, now + MAX_RATE_WAIT_MS)
            : 0;
      const windowMs = Math.max(WINDOW_MS, reset - now);
      // O intervalo conservador de cada serviço só aumenta quando o provedor informa limite menor.
      const gap = limit ? Math.max(base, Math.ceil(windowMs / (limit * 0.8))) : base;
      // Ritmo dos cabeçalhos desta resposta; o intervalo maior depois de um 429 vale só enquanto
      // dura a penalidade (`reducedUntil`). Antes, o maior intervalo já visto ficava para sempre
      // e cada 429 o dobrava de novo: acima de 60 s, as rotinas não conseguiam mais vaga.
      const penalized = (state.reducedUntil?.getTime() ?? 0) > now;
      // JUS.BR adaptativo: o intervalo é o aprendido pelas respostas (`release`, `noteJusbrRefusal`);
      // só um limite informado pelo portal o aumenta.
      const interval =
        service === 'JUSBR' && pace.adaptive
          ? limit
            ? Math.max(state.intervalMs, gap)
            : state.intervalMs
          : penalized
            ? Math.max(state.intervalMs, gap)
            : gap;
      data.intervalMs = interval;
      next = Math.max(
        next,
        now +
          (service === 'JUSBR'
            ? jusbrSpacing(jusbrInterval({ ...state, intervalMs: interval }, now, pace))
            : interval),
      );
      const reserve = limit ? Math.max(1, Math.ceil(limit * 0.2)) : 1;
      if (remaining !== null && remaining <= reserve)
        pause = Math.max(pause, reset > now ? reset + 250 : now + WINDOW_MS);
    }
    if (status === 429) {
      const pauseBase = service === 'JUSBR' ? JUSBR_TIMING.retryBaseMs : WINDOW_MS;
      const pauseMax = service === 'JUSBR' ? JUSBR_TIMING.ratePauseMaxMs : RATE_LIMIT_PAUSE_MAX_MS;
      // DJEN: 1–15 min. JUS.BR: 15 min–6 h, com penalidade persistida por 24 h.
      const penalized = (state.reducedUntil?.getTime() ?? 0) > now;
      const streak = penalized ? state.rateLimitStreak + 1 : 1;
      data.rateLimitStreak = streak;
      pause = Math.max(
        pause,
        now +
          Math.min(pauseMax, pauseBase * 2 ** (Math.min(streak, 10) - 1)) +
          Math.floor(Math.random() * RATE_LIMIT_JITTER_MS),
      );
      // A penalidade conta a partir do fim da pausa: contada do 429, ela vencia durante a pausa
      // inteira, e o 429 seguinte voltava à pausa inicial, com o ritmo cheio.
      const penaltyUntil = pause + (service === 'JUSBR' ? JUSBR_TIMING.penaltyMs : 10 * WINDOW_MS);
      // DJEN dobra por 10 min até 30 s; JUS.BR mantém a penalidade por 24 h até 60 s.
      // O intervalo maior pedido pelos cabeçalhos prevalece.
      const base = typeof data.intervalMs === 'number' ? data.intervalMs : state.intervalMs;
      data.intervalMs = Math.max(
        base,
        service === 'JUSBR'
          ? Math.min(JUSBR_TIMING.maxIntervalMs, jusbrInterval(state, now, pace) * 2)
          : Math.min(DJEN_PENALTY_MAX_MS, state.intervalMs * 2),
      );
      data.reducedUntil = new Date(Math.max(state.reducedUntil?.getTime() ?? 0, penaltyUntil));
      if (service === 'JUSBR') {
        // O ritmo em que o portal recusou vira piso: o adaptativo não volta a ele tão cedo.
        data.calmStreak = 0;
        data.floorMs = Math.min(
          JUSBR_TIMING.maxIntervalMs,
          Math.max(
            jusbrFloor(state, now),
            Math.round(jusbrInterval(state, now, pace) * JUSBR_TIMING.floorFactor),
          ),
        );
        data.floorUntil = new Date(pause + JUSBR_TIMING.floorMs);
      }
    }
    if (refused) {
      data.accessBlockedStatus = status;
      data.accessBlockedAt = new Date(now);
      // Invalida sucessos antigos, inclusive de outra instância.
      data.circuitGeneration = state.circuitGeneration + 1;
    }
    if (pause > 0) data.pausedUntil = new Date(pause);
    data.nextAllowedAt = new Date(next);
    await tx.apiRateState.update({ where: { service }, data });
    return Math.max(0, pause - now);
  });
  // Observabilidade não pode desfazer a pausa/bloqueio por falha ao gravar um contador.
  await recordCnjMetric(service, { status });
  for (const header of unknown) {
    const key = `${service}:${header}`;
    if (loggedHeaders.get(key)) continue;
    loggedHeaders.set(key, true);
    // Nome do cabeçalho (do conjunto de limites, sem valor): para conferir a documentação.
    console.warn(
      `[cnj] Cabeçalho de limite não interpretado (${service}): ${header.slice(0, 60)}; o ritmo segue os cabeçalhos conhecidos.`,
    );
  }
  if (status === 429 || refused)
    logServerFailure('cnj/limiter:restricted', undefined, {
      service,
      status,
      pauseMs: waitMs,
      correlationId,
    });
  // O card do JUS.BR é da sessão da conta (`jusbr/session.ts`). O do DJEN muda aqui, e o Laravel avisa os Super Admins.
  if (refused && service === 'DJEN') {
    const retryAt = formatInTimeZone(new Date(Date.now() + ACCESS_RETRY_MS.DJEN), APP_TIMEZONE, 'HH:mm:ss');
    await reportService('DJEN', false, `O DJEN recusou o acesso (HTTP ${status}). Nova tentativa a partir das ${retryAt}.`).catch(
      (error) => logServerFailure('cnj/limiter:heartbeat', error),
    );
  }
  return waitMs;
}

type Outcome = 'OK' | 'NEUTRAL' | 'FAILURE';
const SERVICE_NAMES: Record<CnjService, string> = {
  DJEN: 'DJEN',
  JUSBR: 'JUS.BR',
};
export function circuitMessage(service: CnjService, until: Date): string {
  return `O ${SERVICE_NAMES[service]} falhou ${service === 'JUSBR' ? JUSBR_TIMING.circuitFailures : CIRCUIT_FAILURES} vezes seguidas. Novas consultas a partir das ${formatInTimeZone(until, APP_TIMEZONE, 'HH:mm:ss')}.`;
}

async function release(
  service: CnjService,
  lease: Lease,
  outcome: Outcome,
  durationMs: number,
  extra: { timeout?: boolean; pace?: JusbrPace } = {},
): Promise<void> {
  const pace = paceOf(service, extra.pace);
  let opened: Date | null = null;
  let circuitOpened = 0;
  let circuitClosed = 0;
  let answered = false;
  try {
    await withLock(service, async (tx, state, now) => {
      const leases = readLeases(state.inFlight, now);
      const own = leases.find((l) => l.id === lease.id);
      const data: Prisma.ApiRateStateUpdateInput = {
        inFlight: leases.filter((l) => l.id !== lease.id) as unknown as Prisma.InputJsonValue,
      };
      // Lease vencido ou geração superada nunca recuperam um circuito/bloqueio mais recente.
      if (own && lease.generation === state.circuitGeneration) {
        if (outcome === 'OK') {
          data.consecutiveFailures = 0;
          answered = true;
          if (service === 'JUSBR' && pace.adaptive) {
            // Respostas seguidas sem recusa, fora da penalidade: o intervalo encurta 15%, até o piso.
            const calm = state.calmStreak + 1;
            const penalized = (state.reducedUntil?.getTime() ?? 0) > now;
            if (!penalized && calm >= JUSBR_TIMING.adaptiveSuccesses) {
              data.intervalMs = Math.max(
                jusbrFloor(state, now),
                Math.floor(jusbrInterval(state, now, pace) * JUSBR_TIMING.adaptiveDecrease),
              );
              data.calmStreak = 0;
            } else data.calmStreak = penalized ? 0 : calm;
          }
          if (lease.probe && lease.recover && state.circuitOpenUntil) {
            data.circuitOpenUntil = null;
            circuitClosed = 1;
          }
          if (lease.probe && lease.recover && state.accessBlockedStatus) {
            data.accessBlockedStatus = null;
            data.accessBlockedAt = null;
          }
        } else if (outcome === 'FAILURE') {
          data.consecutiveFailures = state.consecutiveFailures + 1;
          // Falha técnica não conta como resposta calma: o ritmo não acelera com o portal instável.
          if (service === 'JUSBR') data.calmStreak = 0;
          if (
            lease.probe ||
            state.consecutiveFailures + 1 >=
              (service === 'JUSBR' ? JUSBR_TIMING.circuitFailures : CIRCUIT_FAILURES)
          ) {
            opened = new Date(now + (service === 'JUSBR' ? JUSBR_TIMING.circuitOpenMs : CIRCUIT_OPEN_MS));
            data.circuitOpenUntil = opened;
            data.circuitGeneration = state.circuitGeneration + 1;
            circuitOpened = 1;
          }
        }
        // Sondagem respondida com 4xx (ex.: índice de um tribunal em manutenção, 404): não fecha
        // o circuito (não comprova a recuperação), mas também não renova a pausa do serviço: ele
        // continua semiaberto, e a próxima consulta é outra sondagem, uma de cada vez. Reabrir aqui
        // travava a rotina inteira enquanto aquele índice respondesse 404, porque a rodada sempre
        // recomeçava pelo mesmo tribunal. A sondagem sem resposta (cancelada) só devolve a vaga.
      }
      await tx.apiRateState.update({ where: { service }, data });
    });
  } catch (error) {
    logServerFailure('cnj/limiter:release', error, { service });
    // Falha fechada: não faz outra chamada sem saber se a proteção foi persistida.
    throw new CnjLimitError('BUSY', LEASE_MS);
  }
  await recordCnjMetric(service, {
    responses: 1,
    durationMs,
    failures: outcome === 'FAILURE' ? 1 : 0,
    timeouts: extra.timeout ? 1 : 0,
    circuitOpened,
    circuitClosed,
  });
  if (opened) {
    logServerFailure('cnj/limiter:circuit-open', undefined, { service });
    await reportService(service, false, circuitMessage(service, opened));
  }
  // A resposta válida tira o DJEN da falha. Antes, só o "Testar" gravava a volta: depois da primeira falha, o painel e a
  // página de situação o davam como parado para sempre, com a captura funcionando.
  if (answered && service === 'DJEN' && lease.recover)
    await db.serviceHeartbeat
      .updateMany({ where: { service, ok: false }, data: { ok: true, message: null, lastSeenAt: new Date() } })
      .catch((error) => logServerFailure('cnj/limiter:heartbeat', error));
}

function backoff(attempt: number): number {
  return Math.round(1_000 * 2 ** (attempt - 1) * (0.5 + Math.random()));
}
async function retryDelay(service: CnjService, attempt: number, signal?: AbortSignal) {
  await recordCnjMetric(service, { retries: 1 });
  await delay(backoff(attempt), signal);
}

/**
 * Caminho da consulta para o log, sem dados: o `hash` da certidão vira ":hash", o número do
 * processo e o documento do JUS.BR viram ":numero" e ":id", e a query string nunca entra.
 */
function endpointLabel(url: URL): string {
  return url.pathname
    .replace(/\/comunicacao\/[^/]+\/certidao$/, '/comunicacao/:hash/certidao')
    .replace(/\/processos\/[^/]+/, '/processos/:numero')
    .replace(/\/documentos\/[^/]+/, '/documentos/:id')
    .slice(0, 120);
}

/**
 * Registro de cada tentativa que não terminou bem (falha, tempo esgotado, resposta acima do teto,
 * 4xx, 429, 401/403) ou que levou a uma nova tentativa: serviço, caminho, status, duração,
 * tentativa e o identificador comum às tentativas da mesma consulta. Os sucessos ficam nos
 * contadores por minuto.
 */
function logAttempt(entry: {
  service: CnjService;
  endpoint: string;
  status: number;
  ms: number;
  attempt: number;
  outcome: string;
  correlationId: string;
}): void {
  console.warn(`[cnj] Consulta ${JSON.stringify(entry)}`);
}

export type CnjResult = HttpResult & { json?: unknown };
export async function cnjRequest(
  service: CnjService,
  request: HttpRequest,
  options: CallOptions,
): Promise<CnjResult> {
  let failures = 0;
  const maxAttempts =
    options.diagnostic || service === 'JUSBR'
      ? 1
      : Math.max(1, Math.min(MAX_ATTEMPTS, options.maxAttempts ?? MAX_ATTEMPTS));
  const signal = callSignal(options);
  const leaseMs = Math.max(LEASE_MS, request.timeoutMs + LEASE_MARGIN_MS);
  const correlationId = randomUUID();
  const endpoint = endpointLabel(request.url);
  for (let attempt = 1; ; attempt++) {
    await options.beforeAttempt?.();
    const lease = await acquire(service, options, leaseMs, signal);
    const startedAt = Date.now();
    const trace = (status: number, outcome: string) =>
      logAttempt({
        service,
        endpoint,
        status,
        ms: Date.now() - startedAt,
        attempt,
        outcome,
        correlationId,
      });
    try {
      // A configuração pode ter mudado enquanto esta chamada esperava na fila global.
      await options.beforeAttempt?.();
      if (Date.now() - startedAt >= 5_000) throw new CnjLimitError('BUSY', MAX_POLL_MS);
    } catch (error) {
      await release(service, lease, 'NEUTRAL', Date.now() - startedAt);
      throw error;
    }
    let status = 0;
    let pauseMs = WINDOW_MS;
    let headerError = false;
    let result: HttpResult;
    options.onDispatch?.();
    try {
      result = await httpRequest(
        service,
        {
          ...request,
          timeoutMs: Math.min(request.timeoutMs, leaseMs - 6_000 - (Date.now() - startedAt)),
        },
        {
          signal,
          onHeaders: async (s, headers) => {
            status = s;
            try {
              pauseMs = await receiveHeaders(
                service,
                s,
                headers,
                correlationId,
                options.refusedAsResponse,
                paceOf(service, options.jusbrPace),
              );
            } catch (error) {
              headerError = true;
              logServerFailure('cnj/limiter:headers', error, {
                service,
                correlationId,
              });
              throw new CnjLimitError('BUSY', LEASE_MS);
            }
          },
        },
      );
    } catch (error) {
      const timeout = error instanceof CnjNetworkError && error.timeout;
      // Corpo acima do teto: o serviço respondeu; repetir só baixaria o mesmo arquivo de novo.
      const tooLarge = error instanceof CnjNetworkError && error.tooLarge;
      const refused = (status === 401 || status === 403) && !options.refusedAsResponse?.includes(status);
      const restricted = status === 429 || refused;
      await release(
        service,
        lease,
        headerError || restricted || tooLarge || signal?.aborted ? 'NEUTRAL' : 'FAILURE',
        Date.now() - startedAt,
        { timeout },
      );
      if (headerError || signal?.aborted) throw new CnjLimitError('BUSY', LEASE_MS);
      if (refused) {
        trace(status, 'ACCESS_REFUSED');
        throw new CnjAccessError(status);
      }
      if (status === 429) {
        trace(status, 'RATE_LIMITED');
        throw new CnjLimitError('PAUSED', pauseMs);
      }
      if (tooLarge) {
        trace(status, 'TOO_LARGE');
        throw error;
      }
      failures += 1;
      trace(status, timeout ? 'TIMEOUT' : 'NETWORK_ERROR');
      if (failures >= maxAttempts)
        throw error instanceof CnjNetworkError ? error : new CnjNetworkError(false);
      await retryDelay(service, failures, signal);
      continue;
    }
    if (signal?.aborted) {
      await release(service, lease, 'NEUTRAL', Date.now() - startedAt);
      throw new CnjLimitError('BUSY', MAX_POLL_MS);
    }
    if ((status === 401 || status === 403) && !options.refusedAsResponse?.includes(status)) {
      await release(service, lease, 'NEUTRAL', Date.now() - startedAt);
      trace(status, 'ACCESS_REFUSED');
      throw new CnjAccessError(status);
    }
    if (status === 429) {
      // Sem repetir na hora: a pausa global (pelo menos 60 s, crescente) vale para todos, e o
      // trabalho volta à fila (as rotinas param a rodada; as telas mostram a pausa).
      await release(service, lease, 'NEUTRAL', Date.now() - startedAt);
      trace(status, 'RATE_LIMITED');
      throw new CnjLimitError('PAUSED', pauseMs);
    }
    let json: unknown;
    let invalid = false;
    if (status >= 200 && status < 300) {
      try {
        if (options.responseType === 'binary')
          invalid = options.validateBody !== undefined && !options.validateBody(result.body, result.headers);
        else {
          json = parseCnjJson(result.body.toString('utf8').replace(/^﻿/, ''));
          invalid =
            typeof json !== 'object' ||
            json === null ||
            (options.validateJson !== undefined && !options.validateJson(json));
        }
      } catch {
        invalid = true;
      }
    }
    if (status >= 500 || invalid) {
      await release(service, lease, 'FAILURE', Date.now() - startedAt);
      failures += 1;
      trace(status, invalid ? 'INVALID_RESPONSE' : 'SERVER_ERROR');
      if (failures >= maxAttempts) {
        if (invalid) throw new CnjNetworkError(false);
        return result;
      }
      await retryDelay(service, failures, signal);
      continue;
    }
    await release(service, lease, status >= 200 && status < 300 ? 'OK' : 'NEUTRAL', Date.now() - startedAt, {
      pace: options.jusbrPace,
    });
    if (status >= 300) trace(status, 'REJECTED');
    return { ...result, json };
  }
}

/**
 * O PostgreSQL recusa o caractere nulo (`\u0000`) em texto e em JSONB: uma publicação com ele
 * fazia a gravação falhar sempre, e a pesquisa voltava primeiro na fila a cada rodada. Ele sai de todos os textos da resposta; a leitura mais
 * lenta só roda quando a resposta tem o caractere.
 */
function parseCnjJson(text: string): unknown {
  if (!text.includes('\\u0000') && !text.includes('\u0000')) return JSON.parse(text) as unknown;
  return JSON.parse(text.replace(/\u0000/g, ''), (_key, value: unknown) =>
    typeof value === 'string' ? value.replace(/\u0000/g, '') : value,
  ) as unknown;
}

/**
 * Recusa de uma consulta do JUS.BR (403 com a conta ainda ativa, conferida pela sondagem): sozinha,
 * só zera a sequência calma. `refusalBurst` delas em `refusalWindowMs` provocam uma redução
 * conservadora (403 não comprova excesso): o intervalo global dobra por `refusalSlowMs`, o
 * intervalo em vigor (× `floorFactor`) vira piso e a plataforma pausa por `refusalPauseMs`, nos dois
 * modos do ritmo. Devolve se a sequência disparou a redução.
 */
export async function noteJusbrRefusal(pace?: JusbrPace): Promise<boolean> {
  const current = paceOf('JUSBR', pace);
  const burst = await withLock('JUSBR', async (tx, state, now) => {
    const refusals = [...recentTimes(state.recentRefusals, now - JUSBR_TIMING.refusalWindowMs), now];
    const data: Prisma.ApiRateStateUpdateInput = { calmStreak: 0, recentRefusals: refusals };
    const reached = refusals.length >= JUSBR_TIMING.refusalBurst;
    if (reached) {
      const interval = jusbrInterval(state, now, current);
      data.recentRefusals = [];
      data.intervalMs = Math.min(JUSBR_TIMING.maxIntervalMs, interval * 2);
      data.floorMs = Math.min(
        JUSBR_TIMING.maxIntervalMs,
        Math.max(jusbrFloor(state, now), Math.round(interval * JUSBR_TIMING.floorFactor)),
      );
      data.floorUntil = new Date(now + JUSBR_TIMING.floorMs);
      data.reducedUntil = new Date(
        Math.max(state.reducedUntil?.getTime() ?? 0, now + JUSBR_TIMING.refusalSlowMs),
      );
      data.pausedUntil = new Date(
        Math.max(
          state.pausedUntil?.getTime() ?? 0,
          now + JUSBR_TIMING.refusalPauseMs + Math.floor(Math.random() * RATE_LIMIT_JITTER_MS),
        ),
      );
    }
    await tx.apiRateState.update({ where: { service: 'JUSBR' }, data });
    return reached;
  });
  if (burst) logServerFailure('cnj/limiter:refusal-burst', undefined, { service: 'JUSBR' });
  return burst;
}
