import { AsyncLocalStorage } from 'node:async_hooks';
import {
  cnjRequest,
  noteJusbrRefusal,
  type CnjResult,
  type JusbrPace,
  type Priority,
} from '../cnj/rate-limiter';
import { withOperationLease } from '../operationLease';
import { logServerFailure } from '../securityLog';
import { getJusbrConfig } from './config';
import { JusbrError, toJusbrError, type JusbrErrorCode } from './errors';
import {
  BROWSER_USER_AGENT,
  getAccessToken,
  connectionOfLane,
  jusbrLaneIds,
  noteJusbrSuccess,
  onUnauthorized,
  PORTAL_ORIGIN,
  type AccessToken,
} from './session';
import { JUSBR_TIMING } from './timing';

/**
 * Chamadas à API do portal do JUS.BR (`/api`, a mesma que o portal usa no navegador, com o token
 * Bearer do SSO). Toda chamada passa pelo limitador global do CNJ com o serviço `JUSBR`
 * (`src/server/cnj/rate-limiter.ts`): uma por sessão da conta em toda a plataforma, no ritmo do
 * painel (adaptativo ou conservador), com pausa em 429 e circuito aberto depois de falhas seguidas.
 * Com a integração desligada no meio da fila, a chamada desiste antes de sair. Cada saída fica
 * anotada no registro da consulta em andamento (`withDispatchRecord`): a cota (`quota.ts`) só
 * devolve a vaga quando nada saiu.
 *
 * Sessões simultâneas (`sessionLanes` > 1): cada chamada reserva uma sessão livre
 * (`app:jusbr-session-<n>`, entre app e worker) e usa o token dela. A sessão que ainda não consegue
 * token (login no intervalo, SSO fora) é pulada por um tempo e a chamada vai a outra; a primeira
 * sessão sempre atende.
 *
 * Duas conexões (contas) no painel: as vagas da conexão 2 (`10`, `11`…) entram no revezamento junto
 * com as da 1 (`jusbrLaneIds`), e cada chamada começa por uma conexão diferente. A conexão 2 sem
 * token (recusa, login no intervalo) sai do revezamento por um tempo e a chamada segue pela 1.
 *
 * Recusas: o 401 é da sessão (repetido uma vez com token novo; o segundo suspende a integração). Com
 * várias sessões, o 401 da sessão derrubada pelo login de outra leva a conta a uma sessão e a
 * chamada repete na primeira, sem suspender (`onUnauthorized`). O 403 de uma chamada comum suspende o
 * serviço até o "Testar" do painel. Na busca dos escritórios (`requestRefusal`), o 403 pode ser só
 * daquela consulta (processo ou critério que o portal nega, ou um filtro à frente da API): antes de
 * suspender, a sondagem neutra da conta (`jusbrAccountProbe`, a mesma do "Testar", na mesma sessão)
 * decide. Respondida, a recusa fica só com a consulta (`REFUSED`) e entra na contagem de recusas em
 * sequência, que reduz o ritmo por cautela, sem presumir excesso (`noteJusbrRefusal`); recusada também,
 * a conta foi bloqueada e o serviço fica suspenso para todos.
 */

/** Se alguma chamada da consulta saiu para o JUS.BR. */
export type DispatchRecord = { sent: boolean };

const dispatches = new AsyncLocalStorage<DispatchRecord>();
const collectionSignals = new AsyncLocalStorage<AbortSignal>();

/** Executa `task` anotando em `record` as chamadas que saem para o JUS.BR. */
export function withDispatchRecord<T>(record: DispatchRecord, task: () => Promise<T>): Promise<T> {
  return dispatches.run(record, task);
}

function markDispatched(): void {
  const record = dispatches.getStore();
  if (record) record.sent = true;
}

export const JUSBR_API_URL = `${PORTAL_ORIGIN}/api`;
export const REQUEST_TIMEOUT_MS = 20_000;
/** Respostas JSON: a busca de um processo grande (muitas partes e advogados) passa de 1 MB. */
const MAX_JSON_BYTES = 16 * 1024 * 1024;

export type JusbrRequestOptions = {
  priority: Priority;
  /** Worker: espera a pausa e repete; telas do app: falham na hora. */
  waitPause: boolean;
  /** "Testar" do painel: sondagem explícita (vale com a integração desligada). */
  diagnostic?: boolean;
  /**
   * Consulta disparada por um escritório (busca): o 403 vira recusa só desta chamada (`REFUSED`)
   * quando a sondagem neutra da conta responde; recusada a sondagem, o serviço fica suspenso.
   */
  requestRefusal?: boolean;
  recoverAccess?: boolean;
  validateJson?: (value: unknown) => boolean;
  /** Sessão já reservada por esta chamada (a sondagem depois de um 403 usa a mesma da busca). */
  lane?: number;
};

function buildUrl(path: string, params: Record<string, string>): URL {
  const url = new URL(`${JUSBR_API_URL}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

/** Configuração mudou enquanto a chamada esperava a vez: desligada, não sai. */
async function assertEnabled(diagnostic: boolean | undefined): Promise<void> {
  if (diagnostic) return;
  const config = await getJusbrConfig();
  if (!config.account) throw new JusbrError('NOT_CONFIGURED');
  if (!config.enabled) throw new JusbrError('DISABLED');
}

/**
 * Ritmo do painel e as vagas em uso agora, de todas as conexões (`jusbrLaneIds`, na ordem do
 * revezamento). O ritmo continua um só para a plataforma: as conexões dividem as consultas, sem
 * multiplicar o intervalo.
 */
async function currentPace(): Promise<{ pace: JusbrPace; laneIds: number[] }> {
  const config = await getJusbrConfig();
  const laneIds = await jusbrLaneIds();
  return { pace: { adaptive: config.pace === 'ADAPTIVE', lanes: laneIds.length }, laneIds };
}

/** Sessão reservada por outra chamada neste instante. */
class LaneBusy extends Error {}
/** A sessão (2ª ou 3ª) não consegue token agora: a chamada vai a outra. */
class LaneUnavailable extends Error {
  constructor(readonly retryAfterMs: number) {
    super('Sessão indisponível.');
  }
}
/** A conta voltou a uma sessão no meio da chamada: ela repete na primeira. */
class LaneCollapsed extends Error {}

/** Recusas de token da 2ª e da 3ª sessão que não são da conta: só pulam a sessão. */
const LANE_SKIP_CODES: ReadonlySet<JusbrErrorCode> = new Set(['LOGIN_COOLDOWN', 'SSO_UNAVAILABLE']);
/**
 * Na conexão 2, a falha ao conseguir token (inclusive a recusa da conta) só tira a conexão do
 * revezamento por um tempo: a consulta segue pela conexão 1.
 */
const CONNECTION_HOLD_MS = 5 * 60_000;
const CONNECTION_PASS_CODES: ReadonlySet<JusbrErrorCode> = new Set(['BUSY', 'PAUSED', 'DISABLED']);
/** Sessões puladas neste processo até o instante (login no intervalo, SSO sem resposta). */
const laneHoldUntil = new Map<number, number>();
/** Reserva de uma sessão: fila do limitador, a chamada e a sondagem de um 403. */
const LANE_MAX_MS = 3 * 60_000;
const LANE_POLL_MS = 250;

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(new JusbrError('BUSY', undefined, LANE_POLL_MS));
    };
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Roda `task` na primeira sessão livre (`app:jusbr-session-<n>`), pulando as que não conseguem token
 * agora. Sem sessão livre até o prazo da fila, `BUSY` (a tela mostra "Muitas consultas"; o worker
 * tenta na rodada seguinte).
 */
async function withJusbrLane<T>(
  laneIds: number[],
  waitMs: number,
  signal: AbortSignal | undefined,
  task: (lane: number) => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    for (const lane of laneIds) {
      if (lane > 0 && (laneHoldUntil.get(lane) ?? 0) > Date.now()) continue;
      try {
        return await withOperationLease(
          `jusbr-session-${lane}`,
          { maxMs: LANE_MAX_MS, busy: () => new LaneBusy() },
          () => task(lane),
        );
      } catch (error) {
        if (error instanceof LaneUnavailable) {
          laneHoldUntil.set(lane, Date.now() + Math.max(LANE_POLL_MS, error.retryAfterMs));
          continue;
        }
        if (!(error instanceof LaneBusy)) throw error;
      }
    }
    signal?.throwIfAborted();
    if (Date.now() >= deadline) throw new JusbrError('BUSY', undefined, 5_000);
    await pause(LANE_POLL_MS + Math.floor(Math.random() * 100), signal);
  }
}

/**
 * `GET` pela fila do limitador, numa sessão da conta (`sessionLanes`; quatro por padrão). 401:
 * descarta o token e repete uma vez com um token novo (renovação ou login); o 401 dessa repetição,
 * já com o token novo, suspende a integração (`onUnauthorized`), salvo a sessão derrubada pelo login
 * de outra, que leva a conta a uma sessão e repete na primeira. 403: suspende o serviço, salvo com
 * `requestRefusal` e a sondagem da conta respondida (`REFUSED`). Devolve só respostas 2xx; os demais
 * status viram `JusbrError`.
 */
export async function jusbrGet(
  path: string,
  params: Record<string, string>,
  options: JusbrRequestOptions,
): Promise<CnjResult> {
  const { pace, laneIds } = await currentPace();
  // "Testar" fica na primeira sessão da conexão testada; a sondagem de um 403 fica na sessão da busca.
  if (options.lane !== undefined || options.diagnostic || laneIds.length <= 1) {
    try {
      return await requestOnLane(path, params, options, options.lane ?? laneIds[0] ?? 0, pace);
    } catch (error) {
      // Só a conexão 2 no revezamento (a 1 suspensa) e ela sem token agora.
      if (error instanceof LaneUnavailable) throw new JusbrError('BUSY', undefined, error.retryAfterMs);
      throw error;
    }
  }
  try {
    return await withJusbrLane(
      laneIds,
      options.waitPause ? 60_000 : JUSBR_TIMING.queueWaitMs,
      collectionSignals.getStore(),
      (lane) => requestOnLane(path, params, options, lane, pace),
    );
  } catch (error) {
    if (!(error instanceof LaneCollapsed)) throw error;
    return requestOnLane(path, params, options, 0, { ...pace, lanes: 1 });
  }
}

async function requestOnLane(
  path: string,
  params: Record<string, string>,
  options: JusbrRequestOptions,
  lane: number,
  pace: JusbrPace,
): Promise<CnjResult> {
  const signal = collectionSignals.getStore();
  // A primeira sessão derrubada pelo login de outra ganha uma repetição a mais antes da suspensão.
  let extra = 0;
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    let access: AccessToken;
    try {
      access = await getAccessToken({ diagnostic: options.diagnostic, lane });
    } catch (error) {
      if (lane > 0 && error instanceof JusbrError && LANE_SKIP_CODES.has(error.code))
        throw new LaneUnavailable(error.retryAfterMs ?? JUSBR_TIMING.laneLoginGapMs);
      if (
        connectionOfLane(lane) > 0 &&
        !options.diagnostic &&
        options.lane === undefined &&
        error instanceof JusbrError &&
        !CONNECTION_PASS_CODES.has(error.code)
      )
        throw new LaneUnavailable(CONNECTION_HOLD_MS);
      throw error;
    }
    let result: CnjResult;
    try {
      result = await cnjRequest(
        'JUSBR',
        {
          method: 'GET',
          url: buildUrl(path, params),
          headers: {
            Authorization: `Bearer ${access.token}`,
            Accept: 'application/json, text/plain, */*',
            'User-Agent': BROWSER_USER_AGENT,
            Referer: `${PORTAL_ORIGIN}/consulta`,
            Origin: PORTAL_ORIGIN,
          },
          timeoutMs: REQUEST_TIMEOUT_MS,
          maxBodyBytes: MAX_JSON_BYTES,
        },
        {
          priority: options.priority,
          signal,
          waitPause: options.waitPause,
          diagnostic: options.diagnostic,
          recoverAccess: options.recoverAccess,
          validateJson: options.validateJson,
          // 2xx sem corpo válido não chega aqui; 4xx com corpo JSON de erro também é aceito.
          // O 403 da busca volta como resposta e é conferido abaixo, sem suspender o serviço.
          refusedAsResponse: options.requestRefusal ? [401, 403] : [401],
          beforeAttempt: () => assertEnabled(options.diagnostic),
          onDispatch: markDispatched,
          jusbrPace: pace,
        },
      );
    } catch (error) {
      throw toJusbrError(error);
    }
    if (result.status === 401) {
      // O portal também responde 401 ("token inválido") ao processo que não existe no JUS.BR ou que a
      // conta não alcança (02/12/2026: o mesmo token abria um processo público e levava 401 em outro).
      // Nas consultas de um processo (`requestRefusal`), a sondagem da conta decide: respondida com o
      // mesmo token, a recusa é só deste processo (`REFUSED`), sem descartar a sessão nem suspender o
      // serviço. Antes, um único processo assim no monitoramento forçava login e suspendia o JUS.BR
      // para todos os escritórios a cada liberação.
      if (options.requestRefusal && !options.diagnostic && (await sessionStillValid(access, options, lane))) {
        logServerFailure('jusbr/http:refused', undefined, { path, status: 401 });
        throw new JusbrError('REFUSED');
      }
      // Sessão vencida ou revogada (ex.: o titular entrou pelo navegador e passou do limite de
      // sessões): descarta o token e repete uma vez com outro. A recusa também do token novo
      // suspende a integração (`onUnauthorized` lança `FORBIDDEN`).
      const outcome = await onUnauthorized(access, attempt > 1 + extra);
      if (outcome.collapsed) {
        if (lane !== 0) throw new LaneCollapsed();
        extra = 1;
      }
      continue;
    }
    if (result.status === 403 && options.requestRefusal) {
      // A conta ainda tem acesso? Sem `requestRefusal`, o 403 da sondagem suspende o serviço
      // (`FORBIDDEN`); 401 e indisponibilidade seguem o caminho comum. A vaga da cota já foi
      // gasta pela busca, que saiu.
      await jusbrAccountProbe({ priority: options.priority, waitPause: options.waitPause, lane });
      // Recusas em sequência reduzem o ritmo por cautela; 403 não comprova excesso.
      // Uma falha ao registrar não muda a resposta da consulta.
      await noteJusbrRefusal(pace).catch((error) => logServerFailure('jusbr/http:refusal-note', error));
      // Sem suspensão nem `reportService`: o registro mostra à operação recusas repetidas (ex.: a
      // conta perdeu só a permissão de consulta). Só o caminho, sem o critério nem o cursor.
      logServerFailure('jusbr/http:refused', undefined, { path });
      throw new JusbrError('REFUSED');
    }
    if (result.status >= 200 && result.status < 300) {
      // A conta respondeu: retira uma suspensão `FORBIDDEN` vencida que esta consulta atravessou.
      await noteJusbrSuccess(lane).catch((error) => logServerFailure('jusbr/http:forbidden-clear', error));
      return result;
    }
    if (result.status === 404) throw new JusbrError('NOT_FOUND');
    if (result.status === 400 || result.status === 422) throw new JusbrError('INVALID');
    throw new JusbrError('UNAVAILABLE');
  }
}

/** Token confirmado pela sondagem da conta há pouco: os 401 seguintes com ele não repetem a sondagem. */
let accountConfirmed: { token: string; until: number } | null = null;
const ACCOUNT_CONFIRM_MS = 60_000;

/**
 * Depois do 401 de uma consulta de processo: a conta ainda responde com o mesmo token? A sondagem
 * (`/v1/usuario`, a mesma do "Testar") segue o caminho comum da sessão: se o token caiu de fato, ela
 * o renova (aí a consulta repete com o novo) ou suspende o serviço quando a conta foi recusada.
 */
async function sessionStillValid(access: AccessToken, options: JusbrRequestOptions, lane: number): Promise<boolean> {
  if (accountConfirmed?.token === access.token && accountConfirmed.until > Date.now()) return true;
  await jusbrAccountProbe({ priority: options.priority, waitPause: options.waitPause, lane });
  const current = await getAccessToken({ lane });
  if (current.token !== access.token) return false;
  accountConfirmed = { token: access.token, until: Date.now() + ACCOUNT_CONFIRM_MS };
  return true;
}

/** Resposta de `/v1/usuario`: só o formato é conferido; os dados do titular não são lidos. */
function accountShape(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'dadosResposta' in value;
}

/**
 * Sondagem neutra da conta: os dados do próprio titular, como o portal faz ao abrir, sem consultar
 * processo. É o "Testar" do painel (`diagnostic`) e a confirmação do 403 da busca: uma recusa
 * aqui é da conta e suspende o serviço até o teste do painel.
 */
export async function jusbrAccountProbe(
  options: Pick<JusbrRequestOptions, 'priority' | 'waitPause' | 'diagnostic' | 'lane'>,
): Promise<void> {
  await jusbrGet('/v1/usuario', {}, { ...options, validateJson: accountShape });
}
