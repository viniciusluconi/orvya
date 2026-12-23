import { Prisma, type PublicCourt, type ServiceName } from '@prisma/client';
import { formatInTimeZone } from 'date-fns-tz';
import { APP_TIMEZONE } from '../../lib/dates';
import { db } from '../db';
import { getIntegration } from '../integrationConfig';
import { readJusbrConfig } from '../jusbr/config';
import { captchaStatus, publicCourtsOverview } from '../publicCourts/admin';
import { egressStatus } from '../publicCourts/egress';
import { getPublicCourtConfig } from '../publicCourts/config';
import { PUBLIC_COURT_DEFS, PUBLIC_COURTS } from '../publicCourts/courts';
import {
  NOT_CONNECTOR_FAILURES,
  periodStart,
  recentStatusEvents,
  testIsCurrent,
  type StatsPeriod,
} from '../publicCourts/events';
import { courtLimiterState } from '../publicCourts/limiter';
import { integrationStatus } from './integrations';

/**
 * Quadro de situação das consultas judiciais (03/12/2026): uma linha por integração — cada tribunal,
 * o JUS.BR, as fontes do CNJ e as auxiliares (2Captcha) — com o estado em três cores, o total de
 * consultas e de erros no período. A visão geral do painel usa o quadro inteiro; a página pública de
 * status (`publicStatusBoard`) só o nome e o estado, sem contagens nem mensagens.
 *
 * Estados: OPERATIONAL (verde), SLOW (amarelo: lentidão, instabilidade ou pausa do limitador), DOWN
 * (vermelho), OFF (desligado no painel) e UNKNOWN (sem consulta nem teste para confirmar).
 */

export type BoardState = 'OPERATIONAL' | 'SLOW' | 'DOWN' | 'OFF' | 'UNKNOWN';
export type BoardGroup = 'STATE' | 'FEDERAL' | 'LABOR' | 'SUPERIOR' | 'JUSBR' | 'CNJ' | 'AUXILIARY';
export type BoardItem = {
  key: string;
  name: string;
  group: BoardGroup;
  state: BoardState;
  message: string;
  total: number;
  errors: number;
  /** Página do painel com os detalhes (relativa a Integrações › Consultas judiciais). */
  path: string;
};

export const BOARD_GROUPS: { key: BoardGroup; label: string }[] = [
  { key: 'STATE', label: 'Justiça Estadual' },
  { key: 'FEDERAL', label: 'Justiça Federal' },
  { key: 'LABOR', label: 'Justiça do Trabalho' },
  { key: 'SUPERIOR', label: 'Tribunais Superiores e Conselhos' },
  { key: 'JUSBR', label: 'JUS.BR' },
  { key: 'CNJ', label: 'Fontes do CNJ' },
  { key: 'AUXILIARY', label: 'Integrações gerais' },
];

/** Tempo médio de resposta acima do qual a integração está lenta (últimos 30 min, ≥ 3 respostas). */
const SLOW_MS = 8_000;
/** Falhas acima desta fração das requisições (últimos 30 min, ≥ 5) também contam como instabilidade. */
const UNSTABLE_RATIO = 0.3;
const RECENT_MS = 30 * 60_000;

export function courtGroup(court: string): BoardGroup {
  if (court.startsWith('TJ')) return 'STATE';
  if (court.startsWith('TRT')) return 'LABOR';
  if (/^(JF|TRF)/.test(court)) return 'FEDERAL';
  return 'SUPERIOR';
}

type Recent = { requests: number; failures: number; totalMs: number; responses: number };

async function recentMetrics(): Promise<Map<ServiceName, Recent>> {
  const rows = await db.apiRateMetric.groupBy({
    by: ['service'],
    where: { minute: { gte: new Date(Date.now() - RECENT_MS) } },
    _sum: { requests: true, failures: true, rateLimited: true, totalMs: true, responses: true },
  });
  return new Map(
    rows.map((row) => [
      row.service,
      {
        requests: row._sum.requests ?? 0,
        failures: (row._sum.failures ?? 0) + (row._sum.rateLimited ?? 0),
        totalMs: row._sum.totalMs ?? 0,
        responses: row._sum.responses ?? 0,
      },
    ]),
  );
}

/** Funcionando, mas lento ou instável nos últimos 30 minutos. */
function slowness(recent: Recent | undefined): string | null {
  if (!recent) return null;
  if (recent.responses >= 3 && recent.totalMs / recent.responses > SLOW_MS)
    return `Respostas lentas (média de ${Math.round(recent.totalMs / recent.responses / 1000)} s nos últimos 30 min).`;
  if (recent.requests >= 5 && recent.failures / recent.requests > UNSTABLE_RATIO)
    return 'Falhas frequentes nos últimos 30 minutos.';
  return null;
}

function withSlowness(state: BoardState, message: string, recent: Recent | undefined): { state: BoardState; message: string } {
  if (state !== 'OPERATIONAL') return { state, message };
  const slow = slowness(recent);
  return slow ? { state: 'SLOW', message: slow } : { state, message };
}

async function sourceTotals(service: ServiceName, since: Date | null) {
  const sum = await db.apiRateMetric.aggregate({
    where: { service, ...(since ? { minute: { gte: since } } : {}) },
    _sum: { requests: true, failures: true, rateLimited: true },
  });
  return { total: sum._sum.requests ?? 0, errors: (sum._sum.failures ?? 0) + (sum._sum.rateLimited ?? 0) };
}

/** Pausa ou bloqueio do limitador da fonte: bloqueio (401/403) e circuito aberto = fora; pausa = lento. */
async function limiterState(service: ServiceName): Promise<{ state: BoardState; message: string } | null> {
  const rate = await db.apiRateState.findUnique({ where: { service } });
  if (!rate) return null;
  const now = Date.now();
  if (rate.accessBlockedStatus) return { state: 'DOWN', message: `Acesso recusado pela fonte (HTTP ${rate.accessBlockedStatus}).` };
  if (rate.circuitOpenUntil && rate.circuitOpenUntil.getTime() > now)
    return { state: 'DOWN', message: 'Consultas pausadas após falhas seguidas.' };
  if (rate.pausedUntil && rate.pausedUntil.getTime() > now)
    return { state: 'SLOW', message: 'Limite de requisições atingido: consultas em espera.' };
  return null;
}

const FROM_COURT: Record<string, BoardState> = {
  WORKING: 'OPERATIONAL',
  UNSTABLE: 'SLOW',
  ERROR: 'DOWN',
  DISABLED: 'OFF',
  UNVERIFIED: 'UNKNOWN',
};

const FROM_SOURCE: Record<string, BoardState> = {
  WORKING: 'OPERATIONAL',
  PROBLEM: 'DOWN',
  OFF: 'OFF',
  NOT_CONFIGURED: 'OFF',
  UNVERIFIED: 'UNKNOWN',
};

async function courtItems(period: StatsPeriod, recent: Map<ServiceName, Recent>): Promise<BoardItem[]> {
  const [overview, tests] = await Promise.all([
    publicCourtsOverview(period),
    Promise.all(PUBLIC_COURTS.map((court) => getIntegration(PUBLIC_COURT_DEFS[court].integration))),
  ]);
  return overview.courts.map((row, index) => {
    const def = PUBLIC_COURT_DEFS[row.court];
    let state = FROM_COURT[row.status] ?? 'UNKNOWN';
    let message = row.message;
    // Sem consulta no histórico: vale o último "Testar conexão" do tribunal, enquanto ele não vence.
    const test = tests[index];
    if (state === 'UNKNOWN' && test.lastTestAt) {
      const ok = test.lastTestOk === true;
      if (testIsCurrent(test.lastTestAt, ok)) {
        state = ok ? 'OPERATIONAL' : 'DOWN';
        message = test.lastTestMessage ?? message;
      } else
        message = `Sem consulta recente. O último teste, em ${formatInTimeZone(test.lastTestAt, APP_TIMEZONE, 'dd/MM/yyyy')}, ${ok ? 'funcionou' : 'falhou'}.`;
    }
    return {
      key: row.court,
      name: row.label,
      group: courtGroup(row.court),
      ...withSlowness(state, message, recent.get(def.service)),
      total: row.total,
      errors: row.errors,
      path: courtGroup(row.court) === 'LABOR' ? 'trts' : `tribunais/${row.slug}`,
    };
  });
}

/** Tribunais em vermelho no quadro: os que a verificação de dia testa de novo. */
export async function downCourts(): Promise<PublicCourt[]> {
  const items = await courtItems('24h', new Map());
  return items.filter((item) => item.state === 'DOWN').map((item) => item.key as PublicCourt);
}

async function credentialSource(kind: 'JUSBR', since: Date | null, recent: Map<ServiceName, Recent>): Promise<BoardItem> {
  const [state, heartbeat, totals, limiter] = await Promise.all([
    getIntegration(kind),
    db.serviceHeartbeat.findUnique({ where: { service: kind } }),
    sourceTotals(kind, since),
    limiterState(kind),
  ]);
  const status = integrationStatus(kind, state, heartbeat);
  let board = { state: FROM_SOURCE[status] ?? 'UNKNOWN', message: heartbeat?.message ?? state.lastTestMessage ?? '' };
  if (status === 'NOT_CONFIGURED') board.message = 'Sem credenciais.';
  if (status === 'OFF') board.message = 'Integração desligada.';
  if (board.state === 'OPERATIONAL' && kind === 'JUSBR' && !readJusbrConfig(state).account) board = { state: 'OFF', message: 'Sem conta.' };
  if (limiter && (board.state === 'OPERATIONAL' || board.state === 'UNKNOWN')) board = limiter;
  if (board.state === 'OPERATIONAL' && !board.message) board.message = 'Funcionando.';
  return {
    key: kind,
    name: 'JUS.BR (PDPJ)',
    group: kind === 'JUSBR' ? 'JUSBR' : 'CNJ',
    ...withSlowness(board.state, board.message, recent.get(kind)),
    ...totals,
    path: 'jusbr',
  };
}

async function djenItem(since: Date | null, recent: Map<ServiceName, Recent>): Promise<BoardItem> {
  const [state, heartbeat, totals, limiter] = await Promise.all([
    getIntegration('DJEN'),
    db.serviceHeartbeat.findUnique({ where: { service: 'DJEN' } }),
    sourceTotals('DJEN', since),
    limiterState('DJEN'),
  ]);
  const okAt = Math.max(heartbeat?.ok ? heartbeat.lastSeenAt.getTime() : 0, state.lastTestOk ? (state.lastTestAt?.getTime() ?? 0) : 0);
  const failAt = Math.max(heartbeat && !heartbeat.ok ? heartbeat.lastSeenAt.getTime() : 0, state.lastTestOk === false ? (state.lastTestAt?.getTime() ?? 0) : 0);
  let board: { state: BoardState; message: string } = !state.enabled && state.exists
    ? { state: 'OFF', message: 'Integração desligada.' }
    : !okAt && !failAt
      ? { state: 'UNKNOWN', message: 'Ainda sem consultas para confirmar.' }
      : failAt > okAt
        ? { state: 'DOWN', message: heartbeat?.message ?? state.lastTestMessage ?? 'A última consulta falhou.' }
        : { state: 'OPERATIONAL', message: 'Funcionando.' };
  if (limiter && board.state !== 'OFF' && board.state !== 'DOWN') board = limiter;
  return {
    key: 'DJEN',
    name: 'Publicações (DJEN / Comunica)',
    group: 'CNJ',
    ...withSlowness(board.state, board.message, recent.get('DJEN')),
    ...totals,
    path: 'djen',
  };
}

async function dailyListItem(since: Date | null): Promise<BoardItem> {
  const [state, last, total, failed] = await Promise.all([
    getIntegration('CNJ_DAILY_LIST'),
    db.dailyListRun.findFirst({ orderBy: { day: 'desc' } }),
    db.dailyListRun.count({ where: since ? { startedAt: { gte: since } } : {} }),
    db.dailyListRun.count({ where: { status: 'FAILED', ...(since ? { startedAt: { gte: since } } : {}) } }),
  ]);
  // A lista sai uma vez por dia: sem execução nos últimos 3 dias, está parada.
  const stale = last && Date.now() - last.startedAt.getTime() > 3 * 86_400_000;
  const board: { state: BoardState; message: string } = !state.enabled && state.exists
    ? { state: 'OFF', message: 'Integração desligada.' }
    : !last
      ? { state: 'UNKNOWN', message: 'Nenhuma execução registrada.' }
      : last.status === 'FAILED'
        ? { state: 'DOWN', message: last.error ?? 'A última execução falhou.' }
        : stale
          ? { state: 'SLOW', message: 'Sem execução nos últimos 3 dias.' }
          : { state: 'OPERATIONAL', message: last.status === 'RUNNING' ? 'Execução em andamento.' : 'Última execução concluída.' };
  return { key: 'CNJ_DAILY_LIST', name: 'Lista diária do CNJ', group: 'CNJ', ...board, total, errors: failed, path: 'lista-diaria' };
}

async function captchaItem(since: Date | null): Promise<BoardItem> {
  const where = since ? { createdAt: { gte: since } } : {};
  const [status, total, errors] = await Promise.all([
    captchaStatus(),
    db.captchaSolve.count({ where }),
    db.captchaSolve.count({ where: { ...where, status: { in: ['FAILED', 'REJECTED'] } } }),
  ]);
  const state: BoardState =
    status.status === 'WORKING' ? 'OPERATIONAL' : status.status === 'ERROR' ? 'DOWN' : status.status === 'DISABLED' ? 'OFF' : 'UNKNOWN';
  return { key: 'TWOCAPTCHA', name: 'CAPTCHA (2Captcha)', group: 'AUXILIARY', state, message: status.message, total, errors, path: '2captcha' };
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Saídas alternativas (VMs da AWS): uma linha por VM, só no painel (fora da página pública). */
async function egressItems(): Promise<BoardItem[]> {
  const status = await egressStatus();
  return status.exits.map((exit, index) => {
    const state: BoardState = !exit.ok ? 'DOWN' : (exit.latencyMs ?? 0) > 3_000 ? 'SLOW' : 'OPERATIONAL';
    const detail = [
      exit.latencyMs != null ? `${exit.latencyMs} ms` : null,
      `${plural(exit.requests, 'pedido')} desde o último reinício`,
      exit.fallbacks ? plural(exit.fallbacks, 'reserva') : null,
      exit.refusedBy.length ? `recusada por ${exit.refusedBy.join(', ')}` : null,
    ].filter(Boolean);
    return {
      key: `EGRESS_${index + 1}`,
      name: `Saída alternativa (AWS) · ${exit.name}`,
      group: 'AUXILIARY',
      state,
      message: `${exit.message}${detail.length ? ` ${detail.join(' · ')}.` : ''}`,
      // Pedidos HTTP, não consultas: fora das contagens do quadro.
      total: 0,
      errors: 0,
      path: 'saidas',
    };
  });
}

/** Quadro completo do painel (visão geral). */
export async function statusBoard(period: StatsPeriod) {
  const since = periodStart(period);
  const recent = await recentMetrics();
  const [courts, jusbr, djen, dailyList, captcha, egress] = await Promise.all([
    courtItems(period, recent),
    credentialSource('JUSBR', since, recent),
    djenItem(since, recent),
    dailyListItem(since),
    captchaItem(since),
    egressItems().catch(() => []),
  ]);
  const items = [jusbr, ...courts, djen, dailyList, captcha, ...egress];
  const count = (state: BoardState) => items.filter((item) => item.state === state).length;
  return {
    period,
    at: new Date().toISOString(),
    summary: {
      operational: count('OPERATIONAL'),
      slow: count('SLOW'),
      down: count('DOWN'),
      off: count('OFF'),
      unknown: count('UNKNOWN'),
      total: items.reduce((sum, item) => sum + item.total, 0),
      errors: items.reduce((sum, item) => sum + item.errors, 0),
    },
    groups: BOARD_GROUPS,
    items,
  };
}

/** Grupos da página pública: só os tribunais (sem o JUS.BR, as fontes do CNJ e as auxiliares). */
const PUBLIC_GROUPS: BoardGroup[] = ['STATE', 'FEDERAL', 'LABOR', 'SUPERIOR'];
/**
 * Estados da página pública: só erro do conector tira o verde. UNSTABLE (amarelo) = falhas
 * intermitentes; DOWN (vermelho) = as consultas não estão funcionando. Demora não conta: o tribunal
 * que responde devagar, mas responde, está funcionando (no painel, continua como SLOW).
 */
export type PublicState = 'OPERATIONAL' | 'UNSTABLE' | 'DOWN';
const SEVERITY: Record<PublicState, number> = { OPERATIONAL: 0, UNSTABLE: 1, DOWN: 2 };
/** Com a última consulta concluída, só é instável com este número de falhas nas últimas 24 horas. */
const UNSTABLE_FAILURES = 3;

/**
 * Estado público pelas últimas consultas (da mais nova para a mais antiga, sem as de
 * `NOT_CONNECTOR_FAILURES`); `null` sem consultas para dizer.
 */
export function publicStateFrom(
  events: { outcome: string; createdAt: Date }[],
  circuitOpen: boolean,
  now = Date.now(),
): PublicState | null {
  if (circuitOpen) return 'DOWN';
  if (!events.length) return null;
  const failed = (event: { outcome: string }) => event.outcome === 'ERROR';
  if (events.slice(0, 3).every(failed)) return 'DOWN';
  if (failed(events[0])) return 'UNSTABLE';
  const recent = events.filter((event) => failed(event) && now - event.createdAt.getTime() <= 86_400_000);
  return recent.length >= UNSTABLE_FAILURES ? 'UNSTABLE' : 'OPERATIONAL';
}

async function publicCourtState(item: BoardItem): Promise<PublicState> {
  const court = item.key as PublicCourt;
  const fromBoard: PublicState = item.state === 'DOWN' ? 'DOWN' : 'OPERATIONAL';
  // Consultado só pelo JUS.BR: vale a situação dessa rota, não as consultas antigas ao tribunal.
  if ((await getPublicCourtConfig(court)).jusbrOnly) return fromBoard;
  const [events, limiter] = await Promise.all([recentStatusEvents(court, NOT_CONNECTOR_FAILURES), courtLimiterState(court)]);
  // Sem consultas recentes, o quadro já usa o último "Testar conexão".
  return publicStateFrom(events, Boolean(limiter.circuitOpenUntil)) ?? fromBoard;
}

/** Dias do histórico da página pública (barras por dia, como nas páginas de status das APIs). */
const HISTORY_DAYS = 90;
/** Dia com consultas: verde com ≥ 95% concluídas, vermelho com menos da metade, amarelo no meio; sem consultas, sem dado. */
export const dayState = (ok: number, errors: number): PublicState | null =>
  ok + errors === 0 ? null : ok / (ok + errors) >= 0.95 ? 'OPERATIONAL' : ok / (ok + errors) >= 0.5 ? 'UNSTABLE' : 'DOWN';

/** Dias (fuso do app) dos últimos `HISTORY_DAYS`, do mais antigo para hoje. */
function historyDays(now = new Date()): string[] {
  const today = new Date(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  return Array.from({ length: HISTORY_DAYS }, (_, index) => {
    const day = new Date(today);
    day.setDate(today.getDate() - (HISTORY_DAYS - 1 - index));
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  });
}

/** Consultas concluídas (encontrado ou não encontrado) e com erro do conector, por tribunal e dia. */
async function dailyOutcomes(): Promise<Map<string, Map<string, { ok: number; errors: number }>>> {
  const rows = await db.$queryRaw<{ court: string; day: string; ok: number; errors: number }[]>`
    SELECT "court"::text AS "court",
           to_char(("createdAt" AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS "day",
           count(*) FILTER (WHERE "outcome" <> 'ERROR')::int AS "ok",
           count(*) FILTER (WHERE "outcome" = 'ERROR')::int AS "errors"
    FROM "PublicLookupEvent"
    WHERE "createdAt" >= ${new Date(Date.now() - (HISTORY_DAYS + 1) * 86_400_000)}
      AND ("errorCode" IS NULL OR "errorCode" NOT IN (${Prisma.join(NOT_CONNECTOR_FAILURES)}))
    GROUP BY 1, 2`;
  const map = new Map<string, Map<string, { ok: number; errors: number }>>();
  for (const row of rows) {
    const days = map.get(row.court) ?? new Map();
    days.set(row.day, { ok: row.ok, errors: row.errors });
    map.set(row.court, days);
  }
  return map;
}

/**
 * Página pública de status (status.orvya.net): só os tribunais ligados e já verificados, pela sigla
 * (sem o sistema), com o estado atual, as barras dos últimos 90 dias e a disponibilidade no período;
 * sem contagens, mensagens nem endereços internos. Tribunal com mais de um conector (TJPR: eproc e
 * Projudi) aparece uma vez, com o pior estado e os dias somados.
 */
export async function publicStatusBoard() {
  const [board, outcomes] = await Promise.all([statusBoard('24h'), dailyOutcomes()]);
  const days = historyDays();
  const byCourt = new Map<string, { name: string; group: BoardGroup; state: PublicState; keys: string[] }>();
  const items = board.items.filter(
    (item) => PUBLIC_GROUPS.includes(item.group) && ['OPERATIONAL', 'SLOW', 'DOWN'].includes(item.state),
  );
  const states = await Promise.all(items.map(publicCourtState));
  for (const [index, item] of items.entries()) {
    const state = states[index];
    const name = PUBLIC_COURT_DEFS[item.key as keyof typeof PUBLIC_COURT_DEFS]?.acronym ?? item.name;
    const current = byCourt.get(name);
    if (!current) byCourt.set(name, { name, group: item.group, state, keys: [item.key] });
    else {
      current.keys.push(item.key);
      if (SEVERITY[state] > SEVERITY[current.state]) current.state = state;
    }
  }
  const visible = [...byCourt.values()].map((court) => {
    let ok = 0;
    let errors = 0;
    const history = days.map((day) => {
      const sum = court.keys.reduce(
        (acc, key) => {
          const value = outcomes.get(key)?.get(day);
          return { ok: acc.ok + (value?.ok ?? 0), errors: acc.errors + (value?.errors ?? 0) };
        },
        { ok: 0, errors: 0 },
      );
      ok += sum.ok;
      errors += sum.errors;
      return dayState(sum.ok, sum.errors);
    });
    // Hoje vale também o estado atual (o teste do painel conta, mesmo sem consulta registrada).
    if (history[history.length - 1] === null || SEVERITY[court.state] > SEVERITY[history[history.length - 1]!])
      history[history.length - 1] = court.state;
    const uptime = ok + errors ? Math.floor((ok / (ok + errors)) * 10_000) / 100 : null;
    return { name: court.name, group: court.group, state: court.state, uptime, history };
  });
  const overall: PublicState = visible.some((item) => item.state === 'DOWN')
    ? 'DOWN'
    : visible.some((item) => item.state === 'UNSTABLE')
      ? 'UNSTABLE'
      : 'OPERATIONAL';
  return {
    at: board.at,
    overall,
    days: { from: days[0], to: days[days.length - 1] },
    groups: BOARD_GROUPS.filter((group) => PUBLIC_GROUPS.includes(group.key))
      .map((group) => ({
        key: group.key,
        label: group.label,
        items: visible.filter((item) => item.group === group.key).map(({ group: _group, ...item }) => item),
      }))
      .filter((group) => group.items.length),
  };
}
