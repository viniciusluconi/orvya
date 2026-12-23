import type { PublicCourt, PublicLookupKind } from '@prisma/client';
import { logServerFailure } from '../securityLog';
import { getCaptchaConfig, twoCaptchaSolver, type CaptchaSolver } from './captcha';
import { courtConcurrency, getPublicCourtConfig, readsWithAccount, type PublicCourtConfig } from './config';
import { connectorFor, noReaderError, type ConnectorDeps } from './connectors';
import {
  appealCourtOf,
  chosenCourtRoute,
  courtGrade,
  courtHasGrade,
  gradeMovementKey,
  gradeProfiles,
  isLaborCourt,
  publicRetryAfterAccount,
  publicRouteFromCnj,
  PUBLIC_COURT_DEFS,
  stripGradeMovementKey,
  type AppealGrade,
  type PublicGrade,
  type PublicRoute,
  type PublicSystem,
} from './courts';
import { recordPublicEvent, stoppedBefore, todayCount } from './events';
import { recordedUntil } from './recorded';
import { acquireCourtSlot } from './limiter';
import {
  CAPTCHA_REFUSAL_MESSAGES,
  LOOKUP_RESERVE_SHARE,
  reserveCaptchaTask,
  type CaptchaPurpose,
} from './captchaBudget';
import type { FetchLike } from './session';
import {
  PUBLIC_ERROR_MESSAGES,
  PublicCourtError,
  SYSTEM_DOWN_CODES,
  type CaptchaTrace,
  type PublicProcess,
  type PublicCourtErrorCode,
} from './types';
import { publicCollectionKey, sharedPublicCollect, SHARED_TIMING } from './shared';
import { readPublicProcess } from './payload';
import { browserHostsOfProfiles, createBrowserFetch } from './browserFetch';
import { courtFetch } from './egress';
import { appealFromMovements, appealHint, mergeAppeal } from './appeal';

/**
 * Ponto único das consultas públicas, usado pela Consultar processos (busca pelo número), pelo
 * monitoramento e pelo "Testar conexão" do painel. Escolhe o conector pelo número CNJ, confere o
 * interruptor e o teto diário, reserva a vez no limitador do tribunal, executa (com uma nova
 * tentativa depois de falha passageira de rede ou recusa do firewall, e passando aos outros sistemas
 * do tribunal quando um não encontra o número, recusa o acesso ou está fora do ar) e grava o registro com o
 * resultado do tribunal.
 * Ordem das fontes do número: (1) a conta da plataforma no tribunal (consulta autenticada), quando
 * configurada; (2) a consulta pública do mesmo tribunal, com o 2Captcha; (3) o JUS.BR, decidido por
 * quem chama, que o anota no mesmo registro (`recordFallback`).
 */

export type PublicQueryContext = {
  kind: PublicLookupKind;
  tenantId: string | null;
  /** Espera máxima pela vez no tribunal (ms). */
  waitMs?: number;
  knownKeys?: ReadonlySet<string>;
  /** Andamentos já gravados do 1º grau: a leitura para neles, e a remessa ao recurso pode ser um deles. */
  knownOrigin?: PublicProcess['movements'];
  /** Coleta anterior que parou no meio do histórico (`PublicProcess.movementsCursor`); `grade`: no do recurso. */
  resume?: NonNullable<ConnectorDeps['resume']> & { grade?: AppealGrade };
  signal?: AbortSignal;
  /** Testes: `fetch` e solver no lugar dos reais. */
  fetch?: FetchLike;
  /** Instante original da coleta externa, mantido ao reutilizar o cache. */
  collectedAt?: Date;
  solver?: CaptchaSolver | null;
  preferredSystem?: PublicProcess['system'];
  collectionId?: string;
  /** Compatibilidade das tarefas pagas anteriores à versão atual do cache público. */
  previousCollectionIds?: readonly string[];
  /**
   * Ignora a conta da plataforma: consulta pública do tribunal, com o 2Captcha. É a 2ª tentativa
   * quando a consulta autenticada não conclui (`queryPublicCourt`).
   */
  publicOnly?: boolean;
  /** Não usar uma coleta anterior ao sinal que antecipou este monitoramento. */
  freshAfter?: Date | null;
  /** "G1": só o 1º grau, sem a instância do recurso (teste do painel por grau). */
  grade?: PublicGrade;
  /**
   * Só a instância do recurso escolhida na Consulta processual (modalidade "2º grau" ou "Turma
   * recursal"): o conector dela (o próprio ou o TRF da seção) lê só essa instância, sem o 1º grau.
   */
  onlyGrade?: AppealGrade;
  /** Instância do recurso já sabida por quem chama (monitoramento com sinal de instância superior). */
  appealGrade?: AppealGrade;
  /**
   * Conector escolhido por quem chama (modalidade da Consulta processual, "Testar conexão"): no
   * tribunal superior e no conselho (`national`), o número do recurso é o da origem e não diz o
   * tribunal (`chosenCourtRoute`). Nos demais, vale o número.
   */
  court?: PublicCourt;
  /**
   * Portal que o teste do painel já viu fora do ar: a consulta vai direto aos outros sistemas do tribunal. Com `error`, o
   * "não encontrado" deles não vale como resposta (o número de teste, que não existe em nenhum, dispensa).
   */
  downPortal?: { url: string; error: PublicCourtError | null };
  /** Recurso da coleta anterior (o sistema que respondeu vai primeiro). */
  previousAppellate?: PublicProcess['appellate'];
};

export type PublicQueryResult = (
  | { ok: true; court: PublicCourt; process: PublicProcess; eventId: string | null; captcha: CaptchaTrace }
  | {
      ok: false;
      court: PublicCourt | null;
      error: PublicCourtError;
      eventId: string | null;
      captcha: CaptchaTrace;
    }
) & { collectedAt?: Date; reused?: boolean; collectionId?: string; shareable?: boolean };

const WAIT_MS: Record<PublicLookupKind, number> = {
  // Quem pesquisa na tela espera pouco; o monitoramento devolve a vez e tenta noutra rodada.
  LOOKUP: 20_000,
  MONITORING: 3_000,
  TEST: 30_000,
  // Enriquecimento: rotina de fundo, como o monitoramento (devolve a vez e tenta depois).
  ENRICHMENT: 3_000,
};

/** Teto da espera das rotinas de fundo pela vez do tribunal. */
const BACKGROUND_WAIT_MAX_MS = 60_000;

/**
 * Espera pela vez no tribunal. Monitoramento e enriquecimento consultam um processo atrás do outro
 * (`runMatterMonitoring`): esperam ao menos um intervalo do tribunal com a variação (até 25%) e
 * folga, até 60 s, para a consulta seguinte não devolver a vez só porque a anterior acabou de sair.
 */
export function courtWaitMs(kind: PublicLookupKind, intervalMs: number, requested?: number): number {
  const wait = requested ?? WAIT_MS[kind];
  if (kind !== 'MONITORING' && kind !== 'ENRICHMENT') return wait;
  return Math.max(wait, Math.min(BACKGROUND_WAIT_MAX_MS, Math.ceil(intervalMs * 1.25) + 5_000));
}

/**
 * Teto diário do tribunal por finalidade: parte dele fica reservada à busca manual
 * (`LOOKUP_RESERVE_SHARE`, item 2.3); monitoramento e enriquecimento param antes.
 */
export function dailyLimitFor(limit: number, kind: PublicLookupKind): number {
  return kind === 'LOOKUP' ? limit : Math.floor(limit * (1 - LOOKUP_RESERVE_SHARE));
}

/** Espera antes da nova tentativa depois de falha passageira de rede (ajustável nos testes). */
export const PUBLIC_QUERY_TIMING = { transientRetryMs: 3_000 };

/**
 * Solver do 2Captcha quando o conector permite e o 2Captcha está ativo; `null` caso contrário. A
 * tarefa paga passa pelas salvaguardas do item 2.3 (`reserveCaptchaTask`): aprovação, finalidade,
 * pausa e orçamento.
 */
export async function solverFor(
  config: PublicCourtConfig,
  signal?: AbortSignal,
  collectionId?: string,
  purpose: CaptchaPurpose = 'LOOKUP',
  previousCollectionIds?: readonly string[],
): Promise<CaptchaSolver | null> {
  if (!config.captchaAuto) return null;
  const captcha = await getCaptchaConfig();
  return captcha.enabled && captcha.apiKey
    ? twoCaptchaSolver(captcha.apiKey, {
        signal,
        collectionId,
        previousCollectionIds,
        async authorize() {
          const [court, current] = await Promise.all([
            getPublicCourtConfig(config.court, { fresh: true }),
            getCaptchaConfig({ fresh: true }),
          ]);
          return court.enabled && court.captchaAuto && current.enabled && current.apiKey === captcha.apiKey;
        },
        async reserve(challenge, context) {
          const result = await reserveCaptchaTask({
            court: context.court,
            kind: challenge.kind,
            purpose,
            collectionId,
            system: context.system,
          });
          return 'refused' in result ? { refused: CAPTCHA_REFUSAL_MESSAGES[result.refused] } : result;
        },
      })
    : null;
}

/**
 * Conector e instância do número com o conector ativo agora (`null`: sem conector, desativado, sem
 * leitor ou, no 2º grau, com a leitura do recurso desligada no cartão).
 */
export async function activePublicRoute(digits: string): Promise<PublicRoute | null> {
  const route = publicRouteFromCnj(digits);
  // Portal sem leitor (`noReader`): a busca vai direto ao JUS.BR, mesmo com o conector ligado.
  if (!route || PUBLIC_COURT_DEFS[route.court].noReader) return null;
  const config = await getPublicCourtConfig(route.court);
  if (!config.enabled || config.jusbrOnly) return null;
  return route.grade === courtGrade(route.court) || config.appellate ? route : null;
}

/** Conector e instância da coleta: o escolhido por quem chama (`context.court`) ou o do número. */
function queryRoute(digits: string, context: Pick<PublicQueryContext, 'court'>): PublicRoute | null {
  return context.court ? chosenCourtRoute(context.court, digits) : publicRouteFromCnj(digits);
}

const unsupported = (court: PublicCourt | null): PublicQueryResult => ({
  ok: false,
  court,
  error: new PublicCourtError('NOT_SUPPORTED'),
  eventId: null,
  captcha: 'NONE',
});

/**
 * Coleta do número no tribunal. 1º grau: os perfis do conector e, com recurso em andamento
 * (`appeal.ts`: remessa nos andamentos ou sinal já conhecido do número) e a leitura do recurso
 * ligada, a instância do recurso no conector dele (o próprio ou o TRF da seção), juntada ao 1º grau.
 * Origem "0000": só o 2º grau. Cada instância tem a sua vaga no limitador, o seu registro e a sua
 * resolução paga de CAPTCHA; falha no recurso deixa o 1º grau valer, com a coleta parcial.
 */
/** Configuração do conector para a coleta; com `publicOnly`, sem a conta da plataforma. */
async function courtConfigFor(court: PublicCourt, context: PublicQueryContext): Promise<PublicCourtConfig> {
  const config = await getPublicCourtConfig(court);
  return context.publicOnly ? { ...config, useAccount: false } : config;
}

async function externalPublicQuery(digits: string, context: PublicQueryContext): Promise<PublicQueryResult> {
  const route = queryRoute(digits, context);
  if (!route) return unsupported(null);
  // Portal sem leitor (`noReader`): nada sai para o tribunal nem ocupa a vaga ou o
  // circuito; a busca e o monitoramento passam ao JUS.BR, sem registro de sucesso do tribunal.
  if (PUBLIC_COURT_DEFS[route.court].noReader)
    return {
      ok: false,
      court: route.court,
      error: noReaderError(PUBLIC_COURT_DEFS[route.court]),
      eventId: null,
      captcha: 'NONE',
    };
  const config = await courtConfigFor(route.court, context);
  // Tribunal ligado só pelo JUS.BR (`jusbrOnly`): como o portal sem leitor, nenhuma requisição a ele.
  if (config.jusbrOnly)
    return {
      ok: false,
      court: route.court,
      error: new PublicCourtError('NOT_SUPPORTED', `O ${PUBLIC_COURT_DEFS[route.court].acronym} é consultado só pelo JUS.BR.`),
      eventId: null,
      captcha: 'NONE',
    };
  if (context.onlyGrade) {
    // Número do 1º grau: o recurso fica no conector do recurso (o próprio ou o TRF da seção).
    const target = route.grade === 'G1' ? appealCourtOf(route.court) : route.court;
    if (!courtHasGrade(target, context.onlyGrade) || !gradeProfiles(target, context.onlyGrade, digits).length)
      return unsupported(target);
    const targetConfig = target === route.court ? config : await courtConfigFor(target, context);
    if (!targetConfig.appellate && courtGrade(target) === 'G1' && context.kind !== 'TEST')
      return unsupported(target);
    return gradeQuery(target, context.onlyGrade, digits, context, targetConfig);
  }
  if (route.grade !== courtGrade(route.court)) {
    if (!config.appellate && context.kind !== 'TEST') return unsupported(route.court);
    return gradeQuery(route.court, route.grade, digits, context, config);
  }
  const { resume } = context;
  const first = await gradeQuery(route.court, route.grade, digits, { ...context, resume: resume?.grade ? undefined : resume }, config);
  if (!first.ok || route.grade !== 'G1' || context.grade === 'G1') return first;
  // Histórico que continua na próxima coleta: o recurso entra quando o 1º grau terminar.
  if (first.process.movementsCursor) return first;
  const appealCourt = appealCourtOf(route.court);
  const grade =
    context.appealGrade ??
    appealFromMovements([...first.process.movements, ...(context.knownOrigin ?? [])]) ??
    (await appealHint(digits));
  if (!grade) return first;
  const appealConfig = appealCourt === route.court ? config : await courtConfigFor(appealCourt, context);
  if (!appealConfig.enabled || (!appealConfig.appellate && courtGrade(appealCourt) === 'G1')) return first;
  // A remessa nem sempre diz a instância ("Remetidos os Autos para o Tribunal de Justiça/Colégio
  // Recursal", no TJSP): a indicada primeiro e, sem o número nela, a outra, quando o conector tem
  // perfil próprio de cada uma.
  const grades = (grade === 'TR' ? (['TR', 'G2'] as const) : (['G2', 'TR'] as const)).filter((item, index) =>
    index === 0
      ? gradeProfiles(appealCourt, item).length > 0
      : courtHasGrade(appealCourt, item) && courtGrade(appealCourt) !== item,
  );
  const previous = context.previousAppellate;
  let captcha: CaptchaTrace = first.captcha;
  let second: PublicQueryResult | null = null;
  for (const item of grades) {
    second = await gradeQuery(
      appealCourt,
      item,
      digits,
      {
        ...context,
        resume: resume?.grade === item ? resume : undefined,
        preferredSystem: previous?.grade === item ? previous.system : undefined,
      },
      appealConfig,
    );
    captcha = [captcha, second.captcha].includes('SOLVED')
      ? 'SOLVED'
      : [captcha, second.captcha].includes('REUSED')
        ? 'REUSED'
        : captcha;
    if (second.ok || second.error.code !== 'NOT_FOUND') break;
  }
  if (!second) return first;
  // Uma instância lida com conta torna o resultado inteiro individual (fora do cache compartilhado).
  const shareable = first.shareable !== false && second.shareable !== false;
  if (second.ok) {
    // O recurso lido noutro conector (TRF da seção) entra com o tribunal do 1º grau na capa.
    return { ...first, process: mergeAppeal(first.process, second.process), captcha, shareable };
  }
  // Recurso não encontrado: os autos podem ter voltado sem andamento de volta; o 1º grau vale.
  if (
    second.error.code === 'NOT_FOUND' ||
    second.error.code === 'DISABLED' ||
    second.error.code === 'NOT_SUPPORTED'
  )
    return { ...first, captcha, shareable };
  return {
    ...first,
    process: {
      ...first.process,
      movementsComplete: false,
      partialReason: `o recurso não foi lido: ${second.error.message}`.slice(0, 300),
      appealError: second.error.code,
    },
    captcha,
    shareable,
  };
}

/** Uma instância do número no conector: vaga, perfis, resolução de CAPTCHA, registro e circuito. */
async function gradeQuery(
  court: PublicCourt,
  grade: PublicGrade,
  digits: string,
  context: PublicQueryContext,
  config: PublicCourtConfig,
): Promise<PublicQueryResult> {
  if (!config.enabled && context.kind !== 'TEST')
    return { ok: false, court, error: new PublicCourtError('DISABLED'), eventId: null, captcha: 'NONE' };
  if (
    context.kind !== 'TEST' &&
    config.dailyLimit > 0 &&
    (await todayCount(court)) >= dailyLimitFor(config.dailyLimit, context.kind)
  )
    return { ok: false, court, error: new PublicCourtError('DAILY_LIMIT'), eventId: null, captcha: 'NONE' };
  const definitions = gradeProfiles(court, grade, digits, {
    useAccount: config.useAccount,
    preferredSystem: context.preferredSystem,
  }).filter((definition) => definition.portalUrl !== context.downPortal?.url);
  if (!definitions.length) return unsupported(court);
  // Ritmo e circuito da instância: o serviço do perfil (`PUBLIC_<TRIBUNAL>_G2` no 2º grau).
  const service = definitions[0].service;

  let slot;
  try {
    slot = await acquireCourtSlot(court, {
      intervalMs: config.intervalSeconds * 1000,
      waitMs: courtWaitMs(context.kind, config.intervalSeconds * 1000, context.waitMs),
      diagnostic: context.kind === 'TEST',
      concurrency: courtConcurrency(config, grade),
      service,
      priority: context.kind === 'MONITORING' || context.kind === 'ENRICHMENT' ? 'LOW' : 'HIGH',
    });
  } catch (error) {
    // Vez não obtida (circuito, pausa, fila): nada saiu para o tribunal, nada é registrado.
    if (error instanceof PublicCourtError) return { ok: false, court, error, eventId: null, captcha: 'NONE' };
    throw error;
  }

  const trace: ConnectorDeps['trace'] = { captcha: 'NONE', httpRequests: 0 };
  // Hosts atrás de firewall que recusa o cliente do Node (TRF3, eproc do TRF6, TJPB, TJRN) saem pelo
  // navegador; com a conta, o host do sistema fica com o `fetch` da sessão autenticada.
  const account = readsWithAccount(court, config);
  const browserHosts = account ? new Set<string>() : browserHostsOfProfiles(definitions);
  const browser = createBrowserFetch(browserHosts, courtFetch);
  const started = Date.now();
  // Tempo de resposta do tribunal (até os cabeçalhos), para a concorrência adaptativa do limitador.
  let responseMs = 0;
  let responses = 0;
  const cpuBefore = process.cpuUsage();
  const rssBefore = process.memoryUsage().rss;
  let complete: boolean | null = null;
  let failure: PublicCourtError | null = null;
  const eventBase = () => ({
    court,
    kind: context.kind,
    durationMs: Date.now() - started,
    captcha: trace.captcha,
    httpRequests: trace.httpRequests,
    tenantId: context.tenantId,
    numberDigits: digits,
    grade,
    service,
  });
  try {
    const deps: ConnectorDeps = {
      court,
      config,
      solver:
        context.solver !== undefined
          ? context.solver
          : await solverFor(
              config,
              context.signal,
              context.collectionId,
              context.kind,
              context.previousCollectionIds,
            ),
      // As chaves gravadas do 2º grau trazem o grau; o leitor compara com as que monta, sem ele. As do 1º grau ficam de
      // fora: um andamento igual ao dele encerraria a leitura do recurso antes do fim.
      knownKeys:
        context.knownKeys && grade !== 'G1'
          ? new Set(
              [...context.knownKeys].flatMap((key) => {
                const own = stripGradeMovementKey(key, grade);
                return own === key ? [] : [own];
              }),
            )
          : context.knownKeys,
      resume: context.resume,
      signal: context.signal,
      fetch: Object.assign(
        async (url: URL, init: RequestInit) => {
          trace.httpRequests = (trace.httpRequests ?? 0) + 1;
          const requestStarted = Date.now();
          try {
            return await (context.fetch ? context.fetch(url, init) : browser.fetch(url, init));
          } finally {
            // O navegador do tribunal (TRF3, TJPB…) é lento por natureza: fica fora da média.
            if (!browserHosts.has(url.hostname)) {
              responseMs += Date.now() - requestStarted;
              responses++;
            }
          }
        },
        context.fetch ? {} : { timeoutMs: browser.fetch.timeoutMs },
      ),
      trace,
    };
    // Uma resolução paga de CAPTCHA por instância da coleta.
    let solves = 0;
    const originalSolver = deps.solver;
    if (originalSolver)
      deps.solver = {
        ...originalSolver,
        solve(challenge, solverContext) {
          if (solves++ > 0)
            throw new PublicCourtError('CAPTCHA_REQUIRED', 'Limite de resolução desta coleta atingido.');
          return originalSolver.solve(challenge, solverContext);
        },
      };
    const connector = connectorFor(court);
    const run = async () => {
      // A vaga do tribunal serializa esta conferência com a finalização da consulta anterior.
      if (
        context.kind !== 'TEST' &&
        config.dailyLimit > 0 &&
        (await todayCount(court)) >= dailyLimitFor(config.dailyLimit, context.kind)
      )
        throw new PublicCourtError('DAILY_LIMIT');
      // Perfil que recusou o acesso ou está fora do ar: o "não encontrado" dos seguintes não prova que o número não existe.
      let skipped: PublicCourtError | null = context.downPortal?.error ?? null;
      let skippedSystem: PublicSystem | null = null;
      for (const [index, definition] of definitions.entries()) {
        const last = index === definitions.length - 1;
        const solvesBefore = solves;
        try {
          const process = readPublicProcess(
            withGrade(await connector(digits, { ...deps, definition }), grade),
          );
          if (!process || process.court !== court || process.digits !== digits)
            throw new PublicCourtError('INVALID_RESPONSE');
          const migrated = /migrad/i.test(process.status ?? '');
          if (migrated && !last) continue;
          // O sistema onde o processo está é o que caiu: esta é a cópia antiga dele, e valer como coleta completa esconderia
          // os andamentos novos e gravaria o histórico de novo, com as chaves deste sistema.
          if (skipped && (migrated || (await staleCopy(process, skippedSystem, grade)))) throw skipped;
          return process;
        } catch (error) {
          const code = error instanceof PublicCourtError ? error.code : null;
          if (code && SYSTEM_DOWN_CODES.has(code) && !last && !context.signal?.aborted) {
            skipped ??= error as PublicCourtError;
            skippedSystem ??= definition.system;
            continue;
          }
          // Fora do ar é passageiro: vale a nova tentativa, seja qual for a falha do outro sistema. Se ele já gastou o
          // CAPTCHA da coleta, não há nova tentativa, e a causa que fica é a dele.
          const spentHere = solves > 0 && solvesBefore === 0;
          if (last && skipped && (code === 'NOT_FOUND' || (code !== null && skipped.code !== 'BLOCKED' && !spentHere)))
            throw skipped;
          if (code !== 'NOT_FOUND' || last) throw error;
        }
      }
      throw skipped ?? new PublicCourtError('NOT_FOUND');
    };
    let process: PublicProcess | null = null;
    for (let attempt = 1; ; attempt++) {
      try {
        process = await run();
        break;
      } catch (error) {
        if (context.signal?.aborted) {
          failure = new PublicCourtError('TIMEOUT');
          // Fim do prazo da coleta (`shared.ts`): a demora é do tribunal e conta na situação dele. Reserva perdida, não.
          if (context.signal.reason instanceof PublicCourtError)
            await recordPublicEvent({ ...eventBase(), outcome: 'ERROR', errorCode: failure.code, message: failure.message });
          throw error;
        }
        const known = error instanceof PublicCourtError ? error : null;
        if (!known) logServerFailure(`publicCourts/${court}`, error);
        const current = known ?? new PublicCourtError('INTERNAL');
        // Recusa do firewall também repete uma vez: no TJRJ, parte dos acessos ao eproc volta 403.
        // Só quando outra rodada como esta cabe no prazo da coleta (dois sistemas lentos já o consomem quase todo).
        const roundMs = Date.now() - started;
        const fits = roundMs * 2 + PUBLIC_QUERY_TIMING.transientRetryMs < SHARED_TIMING.maxRunMs;
        if (solves === 0 && attempt < 2 && fits && SYSTEM_DOWN_CODES.has(current.code)) {
          await new Promise((resolve) => setTimeout(resolve, PUBLIC_QUERY_TIMING.transientRetryMs));
          continue;
        }
        failure = current;
        break;
      }
    }

    if (failure?.code === 'DAILY_LIMIT')
      return { ok: false, court, error: failure, eventId: null, captcha: 'NONE' };
    const base = eventBase();
    if (process) {
      complete = process.movementsComplete;
      // O começo da frase identifica a coleta parcial na situação do conector (`courtStatusFrom`).
      const message = process.movementsComplete
        ? null
        : `Coleta parcial dos andamentos públicos${process.partialReason ? `: ${process.partialReason}` : ''}.`;
      // Parou de novo no mesmo ponto: é a página do tribunal, e esperar deixaria o processo sem andamento nenhum.
      if (process.movementsRetry && message && (await stoppedBefore({ court, numberDigits: digits, grade, message })))
        process.movementsRetry = false;
      const eventId = await recordPublicEvent({
        ...base,
        outcome: 'SUCCESS',
        movements: process.movements.length,
        message,
      });
      return { ok: true, court, process, eventId, captcha: trace.captcha, shareable: !account };
    }
    const error = failure ?? new PublicCourtError('INTERNAL');
    const eventId = await recordPublicEvent({
      ...base,
      outcome: error.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'ERROR',
      errorCode: error.code === 'NOT_FOUND' ? null : error.code,
      // "Não encontrado" só guarda a mensagem própria (ex.: segredo de justiça).
      message:
        error.code === 'NOT_FOUND' && error.message === PUBLIC_ERROR_MESSAGES.NOT_FOUND
          ? null
          : error.message,
    });
    return { ok: false, court, error, eventId, captcha: trace.captcha, shareable: !account };
  } finally {
    // Amostras do processo (incluem outras consultas concorrentes), sem CNJ, escritório ou credenciais.
    const cpu = process.cpuUsage(cpuBefore);
    const memory = process.memoryUsage();
    console.error(
      '[publicCourts]',
      JSON.stringify({
        court,
        grade,
        kind: context.kind,
        durationMs: Date.now() - started,
        httpRequests: trace.httpRequests,
        complete,
        error: failure?.code ?? null,
        processCpuMs: Math.round((cpu.user + cpu.system) / 1000),
        rssMb: Math.round(memory.rss / 1_048_576),
        rssDeltaMb: Math.round((memory.rss - rssBefore) / 1_048_576),
        heapMb: Math.round(memory.heapUsed / 1_048_576),
      }),
    );
    await browser.close();
    await slot.release(
      failure && failure.code !== 'NOT_FOUND'
        ? { ok: false, code: failure.code, retryAfterMs: failure.retryAfterMs }
        : { ok: true },
      responses ? responseMs / responses : null,
    );
  }
}

/** O processo já é acompanhado no sistema que caiu, e o lido agora não tem nenhum andamento mais novo que os gravados. */
async function staleCopy(process: PublicProcess, system: PublicSystem | null, grade: PublicGrade): Promise<boolean> {
  if (!system || system === process.system) return false;
  const recorded = await recordedUntil(process.digits, process.court, system, grade);
  return recorded !== null && !process.movements.some((movement) => movement.at.slice(0, 10) > recorded);
}

/**
 * Marca a instância no processo lido: no 2º grau e na turma recursal, o grau na capa e nos
 * andamentos e o grau nas chaves (`gradeMovementKey`); o 1º grau fica como sempre foi gravado.
 */
function withGrade(process: PublicProcess, grade: PublicGrade): PublicProcess {
  if (grade === 'G1') return process;
  return {
    ...process,
    grade,
    movements: process.movements.map((movement) => ({
      ...movement,
      key: gradeMovementKey(movement.key, grade),
      grade,
    })),
  };
}

/**
 * Coleta do eproc gravada como completa quando só a capa era lida (100 eventos): sem o evento 1 de cada instância, volta a
 * ser parcial, e a próxima lê o histórico inteiro em vez de parar no que já conhece.
 */
function withoutFalseCompleteness(process: PublicProcess): PublicProcess {
  if (!process.movementsComplete) return process;
  const first = new Map<PublicGrade, number>();
  for (const { key, grade = 'G1', sequence } of process.movements)
    if (/^[^:]+:EPROC:/.test(key)) first.set(grade, Math.min(first.get(grade) ?? Infinity, sequence ?? 1));
  return [...first.values()].some((sequence) => sequence > 1)
    ? { ...process, movementsComplete: false, partialReason: 'o começo do histórico não foi lido', movementsRetry: true }
    : process;
}

/** Coleta externa única por CNJ/sistema entre escritórios e instâncias; TEST mantém diagnóstico real. */
export async function queryPublicCourt(
  digits: string,
  context: PublicQueryContext,
): Promise<PublicQueryResult> {
  const route = queryRoute(digits, context);
  if (!route || context.kind === 'TEST') return externalPublicQuery(digits, context);
  const court = route.court;
  // Só a instância do recurso: quem responde é o conector dela (o TRF da seção, no 1º grau federal).
  const answering = context.onlyGrade && route.grade === 'G1' ? appealCourtOf(court) : court;
  const config = await getPublicCourtConfig(court);
  if (!config.enabled) return externalPublicQuery(digits, context);
  // Conta do próprio tribunal: toda leitura dele é autenticada, sem passar pelo cache. A conta do
  // tribunal do recurso (JFPR → TRF4) só é usada quando o recurso é de fato lido: o resultado dessa
  // leitura sai `shareable: false` (`gradeQuery`, combinado acima) e o `sharedPublicCollect` o
  // entrega só a quem coletou, sem gravar. Assim o cache nunca recebe dado autenticado, e o 1º
  // grau sem recurso continua compartilhado.
  if (readsWithAccount(court, config) && !context.publicOnly) {
    // 1º: a conta da plataforma no tribunal, sem 2Captcha: o CAPTCHA pago só entra no 2º passo,
    // quando a conta não concluiu (perfil público do mesmo laço inclusive).
    const authenticated = {
      ...(await externalPublicQuery(digits, { ...context, solver: context.solver === undefined ? null : context.solver })),
      collectedAt: new Date(),
      shareable: false,
    };
    if (authenticated.ok || !publicRetryAfterAccount(court, authenticated.error)) return authenticated;
    // TRTs sem o CAPTCHA como reserva: a consulta pública pararia no desafio; vai direto ao JUS.BR.
    if (isLaborCourt(court) && !config.captchaAuto) return authenticated;
    // 2º: a consulta pública do mesmo tribunal, com o 2Captcha. Só se ela também falhar quem chama
    // passa ao JUS.BR (3º). Fora dele: o tribunal que só a conta lê e o processo em segredo de justiça.
    return queryPublicCourt(digits, { ...context, publicOnly: true });
  }
  const parameters = (version: string) => [
    version,
    config.maxMovementPages,
    config.appellate,
    context.grade ?? null,
    context.appealGrade ?? null,
    PUBLIC_COURT_DEFS[court].baseUrl,
    PUBLIC_COURT_DEFS[court].alternatives ?? [],
    ...(context.onlyGrade ? [{ onlyGrade: context.onlyGrade }] : []),
  ];
  try {
    const result = await sharedPublicCollect<PublicQueryResult>({
      // v4 não lê payloads antigos sem prova de publicidade de todas as instâncias consultadas.
      source: court,
      digits,
      parameters: parameters('public-v4'),
      kind: context.kind,
      tenantId: context.tenantId,
      waitMs: context.waitMs ?? 200_000,
      signal: context.signal,
      freshAfter: context.freshAfter,
      validate(value) {
        if (!value || typeof value !== 'object') return null;
        const stored = value as Record<string, unknown>;
        if (stored.shareable !== true) return null;
        if (
          stored.court !== answering ||
          !['NONE', 'SOLVED', 'FAILED', 'SKIPPED', 'REUSED'].includes(String(stored.captcha))
        )
          return null;
        const eventId = typeof stored.eventId === 'string' ? stored.eventId : null;
        const captcha = stored.captcha as CaptchaTrace;
        if (stored.ok === true) {
          const process = readPublicProcess(stored.process);
          return process && process.digits === digits
            ? { ok: true, court: answering, process: withoutFalseCompleteness(process), eventId, captcha, shareable: true }
            : null;
        }
        if (stored.ok !== false || !stored.error || typeof stored.error !== 'object') return null;
        const error = stored.error as Record<string, unknown>;
        if (typeof error.code !== 'string' || !(error.code in PUBLIC_ERROR_MESSAGES)) return null;
        return {
          ok: false,
          court: answering,
          eventId,
          captcha,
          shareable: true,
          error: new PublicCourtError(
            error.code as PublicCourtErrorCode,
            typeof error.message === 'string' && error.message ? error.message : undefined,
            typeof error.retryAfterMs === 'number' ? error.retryAfterMs : null,
          ),
        };
      },
      ttl: (value) =>
        value.ok
          ? value.process.movementsComplete
            ? SHARED_TIMING.monitoringAgeMs
            : value.process.movementsCursor
              ? 60_000
              : 900_000
          : Math.max(
              60_000,
              Math.min(
                86_400_000,
                value.error.retryAfterMs ??
                  (value.error.code === 'AUTH_REQUIRED'
                    ? 86_400_000
                    : // CAPTCHA pago sem resultado (um sistema fora do ar, o número ausente do outro): repetir logo pagaria outro.
                      value.captcha === 'SOLVED' || ['NOT_FOUND', 'CAPTCHA_FAILED', 'INVALID_RESPONSE'].includes(value.error.code)
                      ? 900_000
                      : 60_000),
              ),
            ),
      captcha: (value) => value.captcha === 'SOLVED' || value.captcha === 'REUSED',
      shareable: (value) => value.shareable === true,
      async task(signal, previous, collectionId) {
        const full = previous?.ok && previous.process.movementsComplete ? previous.process : null;
        const partial = previous?.ok && previous.process.movementsCursor ? previous.process : null;
        // Histórico do recurso pela metade: o 1º grau está inteiro (`mergeAppeal`) e só o recurso continua.
        const appeal = partial?.appellate ?? null;
        const ofOrigin = (movement: PublicProcess['movements'][number]) => (movement.grade ?? 'G1') === 'G1';
        const known = full ?? (appeal && partial ? { ...partial, movements: partial.movements.filter(ofOrigin) } : null);
        const previousCollectionId = publicCollectionKey(court, digits, [
          'public-v2',
          config.maxMovementPages,
          PUBLIC_COURT_DEFS[court].baseUrl,
          PUBLIC_COURT_DEFS[court].alternatives ?? [],
        ]);
        const value = await externalPublicQuery(digits, {
          ...context,
          signal,
          collectionId,
          waitMs: 20_000,
          previousCollectionIds: [
            previousCollectionId,
            publicCollectionKey(court, digits, parameters('public-v3')),
          ],
          preferredSystem: known?.system,
          previousAppellate: known?.appellate,
          resume: partial?.movementsCursor
            ? {
                cursor: partial.movementsCursor,
                grade: appeal?.grade,
                movements: appeal ? partial.movements.filter((movement) => !ofOrigin(movement)) : partial.movements,
              }
            : undefined,
          knownKeys: known ? new Set(known.movements.map((movement) => movement.key)) : undefined,
          knownOrigin: known?.movements.filter(ofOrigin),
        });
        if (!value.ok) return { ...value, shareable: value.shareable !== false };
        const process = readPublicProcess(value.process);
        if (!process) throw new PublicCourtError('INVALID_RESPONSE');
        // Os andamentos já conhecidos encurtaram a leitura e voltam aqui, também quando faltou o recurso. A instância com o
        // histórico pela metade fica de fora: a próxima coleta continua do que ela leu agora.
        const pending = process.movementsCursor;
        if (known && known.system === process.system && (!pending || process.appellate)) {
          const kept = pending ? known.movements.filter(ofOrigin) : known.movements;
          const movements = new Map(kept.map((movement) => [movement.key, movement]));
          for (const movement of process.movements) movements.set(movement.key, movement);
          process.movements = [...movements.values()].sort((a, b) => b.at.localeCompare(a.at));
        }
        return { ...value, process };
      },
    });
    return {
      ...result.value,
      collectedAt: result.collectedAt,
      reused: result.reused,
      collectionId: result.collectionId,
    };
  } catch (error) {
    if (context.signal?.aborted) throw error;
    if (!(error instanceof PublicCourtError)) throw error;
    return { ok: false, court, error, eventId: null, captcha: 'NONE' };
  }
}
