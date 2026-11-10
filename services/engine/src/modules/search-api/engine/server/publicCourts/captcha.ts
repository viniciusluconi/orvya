import type { PublicCourt } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { db } from '../db';
import { reportService } from '../heartbeat';
import { getIntegration, saveIntegration } from '../integrationConfig';
import { readLimitedJson } from '../outbound';
import { logServerFailure } from '../securityLog';
import type { CaptchaChallenge } from './parsers';

/**
 * Resolução de CAPTCHA pelo 2Captcha (API v2, https://2captcha.com/api-docs), compartilhada pelos
 * conectores. Não é a API de verificação do Google reCAPTCHA: o 2Captcha devolve a resposta de um
 * desafio exibido pelo tribunal, que segue no formulário como o navegador enviaria.
 *
 * - `createTask` com `ImageToTextTask` (imagem do eproc), `TurnstileTaskProxyless` (Cloudflare
 *   Turnstile), `RecaptchaV2TaskProxyless` ou `RecaptchaV3TaskProxyless` (Enterprise no Projudi); `getTaskResult` a cada 5 s até `ready` (ou erro);
 *   `getBalance` no teste e no painel; `reportIncorrect` quando o tribunal recusa o código e
 *   `reportCorrect` quando aceita uma imagem.
 * - Chave da API cifrada no `IntegrationConfig` `TWOCAPTCHA` (segredo `apiKey`), nunca no log.
 * - Cada pedido fica em `CaptchaSolve` (tipo, situação, custo informado pelo provedor e tempo),
 *   sem atribuição financeira ao escritório. Falha depois de criar a tarefa conserva a reserva
 *   como `UNKNOWN` até conciliar o custo ou confirmar a devolução, antes de pedir outra solução
 *   (`reconcilePending`). Tarefa que o provedor não conhece mais continua `UNKNOWN` sem custo
 *   (reserva mantida), mas não bloqueia a coleta.
 * - Sem vaga no provedor (`ERROR_NO_SLOT_AVAILABLE`, sem tarefa nem custo): até duas novas
 *   tentativas a cada 5 s, dentro do mesmo teto de 150 s.
 * - Saldo esgotado (`ERROR_ZERO_BALANCE`): a marca `balanceExhaustedAt` no card faz as reservas
 *   seguintes serem recusadas (`NO_BALANCE`, sem chamada ao provedor) até uma leitura de saldo
 *   positiva (rotina de 6 h, `checkCaptchaBalance`, ou "Testar conexão" do card).
 *
 * A resolução só é usada quando o conector do tribunal tem "Resolver CAPTCHA automaticamente"
 * ligado (decisão do administrador, conforme as condições de acesso do portal) e o 2Captcha está
 * ativo; sem isso, a consulta fica em `CAPTCHA_REQUIRED` e o JUS.BR é usado como fallback.
 */

export const TWOCAPTCHA_API = 'https://api.2captcha.com';
/** Espera entre as leituras do resultado (a documentação pede ao menos 5 s) e o teto da resolução. */
export const CAPTCHA_TIMING = { pollMs: 5_000, solveTimeoutMs: 150_000 };
/** Novas tentativas do `createTask` quando o 2Captcha está sem vaga (nenhuma tarefa criada). */
const NO_SLOT_RETRIES = 2;
/** Saldo abaixo do qual o administrador é avisado (`lowBalanceUsd` no card do 2Captcha). */
export const LOW_BALANCE_DEFAULT_USD = 2;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_JSON_BYTES = 64 * 1024;

export type CaptchaKind = CaptchaChallenge['kind'];

export type CaptchaSolution = {
  /** Texto (imagem) ou token (Turnstile, reCAPTCHA). */
  value: string;
  /** Agente que gerou o token (Turnstile): o formulário segue com ele. */
  userAgent: string | null;
  kind: CaptchaKind;
  taskId: string | null;
  solveId: string | null;
  fields?: Record<string, string>;
};

export interface CaptchaSolver {
  /** `system`: o sistema do perfil consultado (o PJe exige aprovação própria, item 2.3). */
  solve(
    challenge: CaptchaChallenge,
    context: { court: PublicCourt; pageUrl: string; system?: string },
  ): Promise<CaptchaSolution>;
  /** O tribunal recusou o código: avisa o provedor para revisão e registra. */
  rejected(solution: CaptchaSolution): Promise<void>;
  /** O tribunal aceitou (só imagem: melhora a qualidade do provedor). */
  accepted(solution: CaptchaSolution): Promise<void>;
}

export class CaptchaError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CaptchaError';
  }
}

const PROVIDER_MESSAGES: Record<string, string> = {
  ERROR_KEY_DOES_NOT_EXIST: 'A chave da API do 2Captcha não existe.',
  ERROR_WRONG_USER_KEY: 'A chave da API do 2Captcha está em formato inválido.',
  ERROR_ZERO_BALANCE: 'O saldo do 2Captcha acabou.',
  ERROR_NO_SLOT_AVAILABLE: 'O 2Captcha está sem capacidade agora.',
  ERROR_CAPTCHA_UNSOLVABLE: 'O 2Captcha não conseguiu resolver o desafio.',
  ERROR_NO_SUCH_CAPCHA_ID: 'O 2Captcha não encontrou a tarefa.',
  ERROR_IP_NOT_ALLOWED: 'O IP deste servidor não está liberado na conta do 2Captcha.',
  ERROR_IP_BANNED: 'O 2Captcha bloqueou o IP deste servidor.',
  ERROR_ZERO_CAPTCHA_FILESIZE: 'A imagem do CAPTCHA veio vazia.',
  ERROR_TOO_BIG_CAPTCHA_FILESIZE: 'A imagem do CAPTCHA é grande demais.',
  ERROR_BAD_PARAMETERS: 'O 2Captcha recusou os parâmetros do desafio.',
  ERROR_TASK_ABSENT: 'O 2Captcha recusou os parâmetros do desafio.',
  ERROR_TASK_NOT_SUPPORTED: 'O 2Captcha não aceita este tipo de desafio.',
  ERROR_PAGEURL: 'O 2Captcha recusou o endereço da página.',
  TIMEOUT: 'O 2Captcha não respondeu a tempo.',
  NETWORK: 'Falha de conexão com o 2Captcha.',
  NOT_CONFIGURED: 'Informe e salve a chave da API do 2Captcha.',
  DISABLED: 'O 2Captcha está desativado no painel.',
};

/** Erros que mostram problema da conta (não do desafio): marcam o serviço com problema. */
const ACCOUNT_ERRORS = new Set([
  'ERROR_KEY_DOES_NOT_EXIST',
  'ERROR_WRONG_USER_KEY',
  'ERROR_ZERO_BALANCE',
  'ERROR_IP_NOT_ALLOWED',
  'ERROR_IP_BANNED',
]);

export function captchaMessage(code: string): string {
  return PROVIDER_MESSAGES[code] ?? 'O 2Captcha recusou o pedido.';
}

type ApiResponse = {
  errorId?: number;
  errorCode?: string;
  errorDescription?: string;
  taskId?: number | string;
  status?: string;
  solution?: Record<string, unknown>;
  cost?: string | number;
  balance?: number;
};

export async function captchaCall(
  method: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ApiResponse> {
  let response: Response;
  try {
    response = await fetch(`${TWOCAPTCHA_API}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
        : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new CaptchaError('NETWORK', captchaMessage('NETWORK'));
  }
  let json: ApiResponse | null;
  try {
    json = await readLimitedJson<ApiResponse>(response, MAX_JSON_BYTES);
  } catch {
    throw new CaptchaError('NETWORK', captchaMessage('NETWORK'));
  }
  if (!json || typeof json !== 'object') throw new CaptchaError('NETWORK', captchaMessage('NETWORK'));
  if (json.errorId && json.errorId !== 0) {
    const code = typeof json.errorCode === 'string' ? json.errorCode.slice(0, 60) : 'ERROR';
    throw new CaptchaError(code, captchaMessage(code));
  }
  return json;
}

// ---------- Configuração ----------

export type CaptchaConfig = { enabled: boolean; apiKey: string | null };

export async function getCaptchaConfig(options: { fresh?: boolean } = {}): Promise<CaptchaConfig> {
  const state = await getIntegration('TWOCAPTCHA', options);
  const apiKey = state.secrets.apiKey?.trim() || null;
  return { enabled: state.enabled && Boolean(apiKey), apiKey };
}

// ---------- Resolução ----------

const TENCENT_GLOBAL_SCRIPT = 'https://ca.turing.captcha.qcloud.com/TCaptcha-global.js';

function taskFor(challenge: CaptchaChallenge, pageUrl: string): Record<string, unknown> {
  switch (challenge.kind) {
    case 'TENCENT':
      // Sem o `captchaScript`, o 2Captcha usa o carregador chinês e não resolve o desafio global
      // (TJBA, TJRR). Variantes do carregador global (o `TJNCaptcha-global.js` do TJRR) não são
      // reconhecidas: vai o `TCaptcha-global.js` do mesmo serviço (conferido em 13/10/2026).
      return {
        type: 'TencentTaskProxyless',
        websiteURL: pageUrl,
        appId: challenge.appId,
        ...(challenge.script
          ? {
              captchaScript: /-global\.js$/i.test(challenge.script)
                ? TENCENT_GLOBAL_SCRIPT
                : challenge.script,
            }
          : {}),
      };
    case 'IMAGE':
      // Padrão: imagem do Infra (eproc), 4 a 6 letras e números, com maiúsculas e minúsculas. O
      // conector informa outro formato pelo `hint` (PJe-JT: 6 caracteres minúsculos e números).
      return {
        type: 'ImageToTextTask',
        body: challenge.image,
        ...(challenge.hint ?? {
          case: true,
          numeric: 0,
          minLength: 4,
          maxLength: 6,
          comment: 'Digite as letras e números da imagem',
        }),
      };
    case 'TURNSTILE':
      return { type: 'TurnstileTaskProxyless', websiteURL: pageUrl, websiteKey: challenge.siteKey };
    case 'RECAPTCHA_V2':
      return { type: 'RecaptchaV2TaskProxyless', websiteURL: pageUrl, websiteKey: challenge.siteKey };
    case 'RECAPTCHA_V3':
      // Pontuação mais alta aceita pelo 2Captcha; o provedor não garante a nota (o Projudi pode
      // recusar o token em silêncio, e a consulta volta "não encontrada": o JUS.BR completa).
      return {
        type: 'RecaptchaV3TaskProxyless',
        websiteURL: pageUrl,
        websiteKey: challenge.siteKey,
        minScore: 0.9,
        ...(challenge.action ? { pageAction: challenge.action } : {}),
        ...(challenge.enterprise ? { isEnterprise: true } : {}),
      };
  }
}

function solutionValue(kind: CaptchaKind, solution: Record<string, unknown> | undefined): string | null {
  if (!solution) return null;
  if (kind === 'TENCENT')
    return typeof solution.ticket === 'string' && typeof solution.randstr === 'string'
      ? solution.ticket
      : null;
  const value =
    kind === 'IMAGE'
      ? solution.text
      : kind === 'TURNSTILE'
        ? solution.token
        : (solution.gRecaptchaResponse ?? solution.token);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function cost(value: unknown): Prisma.Decimal | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 && parsed < 100
    ? new Prisma.Decimal(parsed.toFixed(5))
    : null;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });

/**
 * O 2Captcha não conhece mais a tarefa (`ERROR_NO_SUCH_CAPCHA_ID`, id 16 em
 * https://2captcha.com/api-docs/error-codes). A documentação não garante que ela saiu sem custo:
 * o registro continua `UNKNOWN`, com `costUsd` nulo (a estimativa de pendente segue nos limites de
 * `captchaBudget.ts` do dia e do mês em que foi criado), e só deixa de bloquear a coleta, porque
 * não há mais o que conciliar. Rede, credencial recusada ou tarefa em resolução continuam
 * bloqueando.
 */
export const CAPTCHA_TASK_GONE = 'ERROR_NO_SUCH_CAPCHA_ID';

/**
 * Concilia, antes de uma nova tarefa paga, todos os registros incertos da mesma coleta (inclusive
 * as chaves anteriores), do mais antigo ao mais recente, para um pendente antigo não ficar
 * esquecido atrás de um novo:
 * - criação sem `taskId` há menos de 15 min: resultado incerto, espera (`PENDING`);
 * - pronta com custo: `FAILED`/`SESSION_LOST` com o custo informado (o token da sessão perdida
 *   não serve mais); pronta sem custo, em resolução, rede ou credencial: espera (`PENDING`);
 * - `ERROR_CAPTCHA_UNSOLVABLE`: o provedor devolve o valor, então `FAILED` com custo zero;
 * - `ERROR_NO_SUCH_CAPCHA_ID`: fica `UNKNOWN` com custo nulo e a marca do código (`CAPTCHA_TASK_GONE`).
 * Qualquer espera recusa a nova tarefa: sem cobrança cega depois de uma falha passageira.
 */
async function reconcilePending(
  apiKey: string,
  collectionId: string,
  previousCollectionIds: readonly string[],
  signal?: AbortSignal,
) {
  const pending = await db.captchaSolve.findMany({
    where: {
      collectionId: { in: [collectionId, ...previousCollectionIds] },
      status: { in: ['PENDING', 'UNKNOWN'] },
      AND: [
        // Tarefa conhecida continua sendo conciliada após 15 min; uma falha do polling não prova
        // que ela deixou de ser cobrada. A janela antiga vale só para a criação sem id.
        { OR: [{ taskId: { not: null } }, { createdAt: { gte: new Date(Date.now() - 15 * 60_000) } }] },
        { OR: [{ errorCode: null }, { errorCode: { not: CAPTCHA_TASK_GONE } }] },
      ],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  for (const previous of pending) {
    if (!previous.taskId)
      throw new CaptchaError(
        'PENDING',
        'A criação anterior do CAPTCHA tem resultado incerto; aguarde a próxima rodada.',
      );
    let result: ApiResponse;
    try {
      result = await captchaCall(
        'getTaskResult',
        { clientKey: apiKey, taskId: Number(previous.taskId) || previous.taskId },
        signal,
      );
    } catch (error) {
      const code = error instanceof CaptchaError ? error.code : null;
      if (code === 'ERROR_CAPTCHA_UNSOLVABLE') {
        await db.captchaSolve.update({
          where: { id: previous.id },
          data: { status: 'FAILED', errorCode: code, costUsd: 0 },
        });
        continue;
      }
      if (code === CAPTCHA_TASK_GONE) {
        await db.captchaSolve.update({
          where: { id: previous.id },
          data: { status: 'UNKNOWN', errorCode: CAPTCHA_TASK_GONE, costUsd: null },
        });
        continue;
      }
      throw new CaptchaError('PENDING', 'Não foi possível conferir a tarefa anterior do CAPTCHA.');
    }
    if (result.status !== 'ready')
      throw new CaptchaError('PENDING', 'A tarefa anterior do CAPTCHA ainda está em resolução.');
    const paid = cost(result.cost);
    if (paid === null)
      throw new CaptchaError(
        'PENDING',
        'A tarefa anterior terminou sem informar o custo; aguarde a conferência.',
      );
    // Recuperar custo, não o token: a sessão que originou o desafio foi perdida.
    await db.captchaSolve.update({
      where: { id: previous.id },
      data: { status: 'FAILED', errorCode: 'SESSION_LOST', costUsd: paid },
    });
  }
}

/** Solver do 2Captcha com a chave do painel. */
export function twoCaptchaSolver(
  apiKey: string,
  options: {
    signal?: AbortSignal;
    collectionId?: string;
    /** Chaves anteriores da mesma coleta: uma atualização do cache não libera nova cobrança incerta. */
    previousCollectionIds?: readonly string[];
    authorize?: () => Promise<boolean>;
    /**
     * Reserva da tarefa paga sob as salvaguardas (`captchaBudget.ts`): grava a intenção e devolve o
     * id, ou a mensagem da recusa (sem gasto; a consulta segue sem CAPTCHA).
     */
    reserve?: (
      challenge: CaptchaChallenge,
      context: { court: PublicCourt; system?: string },
    ) => Promise<{ id: string } | { refused: string }>;
  } = {},
): CaptchaSolver {
  return {
    async solve(challenge, context) {
      options.signal?.throwIfAborted();
      if (options.authorize && !(await options.authorize()))
        throw new CaptchaError('DISABLED', captchaMessage('DISABLED'));
      if (options.collectionId)
        await reconcilePending(
          apiKey,
          options.collectionId,
          options.previousCollectionIds ?? [],
          options.signal,
        );
      const started = Date.now();
      let taskId: string | null = null;
      // Falha de persistência impede gasto sem rastreabilidade. Tokens não são persistidos.
      const reserved = options.reserve ? await options.reserve(challenge, context) : null;
      if (reserved && 'refused' in reserved) throw new CaptchaError('DISABLED', reserved.refused);
      const solve =
        reserved ??
        (await db.captchaSolve.create({
          data: {
            court: context.court,
            kind: challenge.kind,
            status: 'PENDING',
            collectionId: options.collectionId,
          },
          select: { id: true },
        }));
      let creationConfirmed = false;
      let finalCost: Prisma.Decimal | null = null;
      try {
        let created: ApiResponse;
        for (let attempt = 0; ; attempt++) {
          try {
            created = await captchaCall(
              'createTask',
              {
                clientKey: apiKey,
                task: taskFor(challenge, context.pageUrl),
              },
              options.signal,
            );
            break;
          } catch (error) {
            // Sem vaga no provedor: nenhuma tarefa foi criada, nada é cobrado.
            if (
              !(error instanceof CaptchaError) ||
              error.code !== 'ERROR_NO_SLOT_AVAILABLE' ||
              attempt >= NO_SLOT_RETRIES ||
              Date.now() - started + CAPTCHA_TIMING.pollMs > CAPTCHA_TIMING.solveTimeoutMs
            )
              throw error;
            await sleep(CAPTCHA_TIMING.pollMs, options.signal);
          }
        }
        taskId = created.taskId !== undefined ? String(created.taskId).slice(0, 40) : null;
        if (!taskId) throw new CaptchaError('ERROR_BAD_PARAMETERS', captchaMessage('ERROR_BAD_PARAMETERS'));
        creationConfirmed = true;
        await db.captchaSolve.update({ where: { id: solve.id }, data: { taskId } });
        for (;;) {
          await sleep(CAPTCHA_TIMING.pollMs, options.signal);
          if (Date.now() - started > CAPTCHA_TIMING.solveTimeoutMs)
            throw new CaptchaError('TIMEOUT', captchaMessage('TIMEOUT'));
          const result = await captchaCall(
            'getTaskResult',
            { clientKey: apiKey, taskId: Number(taskId) || taskId },
            options.signal,
          );
          if (result.status !== 'ready') continue;
          finalCost = cost(result.cost);
          if (finalCost === null)
            throw new CaptchaError(
              'COST_PENDING',
              'O 2Captcha terminou sem informar o custo; a tarefa será conferida antes de outra resolução.',
            );
          const value = solutionValue(challenge.kind, result.solution);
          if (!value)
            throw new CaptchaError('ERROR_CAPTCHA_UNSOLVABLE', captchaMessage('ERROR_CAPTCHA_UNSOLVABLE'));
          const userAgent =
            typeof result.solution?.userAgent === 'string' ? result.solution.userAgent.slice(0, 400) : null;
          await db.captchaSolve.update({
            where: { id: solve.id },
            data: {
              status: 'SOLVED',
              costUsd: finalCost,
              durationMs: Date.now() - started,
              taskId,
            },
          });
          void reportService('TWOCAPTCHA', true);
          return {
            value,
            userAgent,
            kind: challenge.kind,
            taskId,
            solveId: solve.id,
            ...(challenge.kind === 'TENCENT'
              ? { fields: { ticket: value, randstr: String(result.solution?.randstr) } }
              : {}),
          };
        }
      } catch (error) {
        const failure =
          error instanceof CaptchaError ? error : new CaptchaError('NETWORK', captchaMessage('NETWORK'));
        if (!(error instanceof CaptchaError)) logServerFailure('publicCourts/captcha', error);
        const unknown =
          finalCost === null &&
          failure.code !== 'ERROR_CAPTCHA_UNSOLVABLE' &&
          (creationConfirmed ||
            failure.code === 'NETWORK' ||
            failure.code === 'TIMEOUT' ||
            Boolean(options.signal?.aborted));
        await db.captchaSolve
          .update({
            where: { id: solve.id },
            data: {
              // Com taskId confirmado, a perda da resposta mantém reserva e recuperação. Antes,
              // virava FAILED sem custo, liberando orçamento e um segundo createTask cego.
              status: unknown ? 'UNKNOWN' : 'FAILED',
              costUsd:
                finalCost ?? (creationConfirmed && failure.code === 'ERROR_CAPTCHA_UNSOLVABLE' ? 0 : null),
              errorCode: failure.code,
              durationMs: Date.now() - started,
              taskId,
            },
          })
          .catch(() => undefined);
        if (options.signal?.aborted) throw error;
        if (failure.code === 'ERROR_ZERO_BALANCE') await markBalanceExhausted().catch(() => undefined);
        if (ACCOUNT_ERRORS.has(failure.code) || failure.code === 'NETWORK')
          void reportService('TWOCAPTCHA', false, failure.message);
        throw failure;
      }
    },
    async rejected(solution) {
      if (solution.solveId)
        await db.captchaSolve
          .update({ where: { id: solution.solveId }, data: { status: 'REJECTED' } })
          .catch(() => undefined);
      if (solution.taskId)
        await captchaCall('reportIncorrect', {
          clientKey: apiKey,
          taskId: Number(solution.taskId) || solution.taskId,
        }).catch(() => undefined);
    },
    async accepted(solution) {
      if (solution.kind !== 'IMAGE' || !solution.taskId) return;
      await captchaCall('reportCorrect', {
        clientKey: apiKey,
        taskId: Number(solution.taskId) || solution.taskId,
      }).catch(() => undefined);
    },
  };
}

// ---------- Saldo e teste ----------

/** Saldo da conta (US$). */
export async function captchaBalance(apiKey: string): Promise<number> {
  const result = await captchaCall('getBalance', { clientKey: apiKey });
  const balance = typeof result.balance === 'number' ? result.balance : Number(result.balance);
  if (!Number.isFinite(balance)) throw new CaptchaError('NETWORK', captchaMessage('NETWORK'));
  return balance;
}

/** Marca o saldo esgotado no card: as reservas seguintes são recusadas (`NO_BALANCE`). */
export async function markBalanceExhausted(now = new Date()): Promise<void> {
  await saveIntegration('TWOCAPTCHA', { config: { balanceExhaustedAt: now.toISOString() } });
}

/** Saldo lido: positivo retira a marca de saldo esgotado; zero ou negativo a grava. */
export async function recordCaptchaBalance(balance: number, now = new Date()): Promise<void> {
  await saveIntegration('TWOCAPTCHA', {
    config: {
      lastBalanceUsd: balance,
      balanceCheckedAt: now.toISOString(),
      balanceExhaustedAt: balance > 0 ? null : now.toISOString(),
    },
  });
}

/**
 * Conferência periódica do saldo (worker, a cada 6 h, só com o 2Captcha ativo): grava o saldo,
 * retira ou grava a marca de saldo esgotado e avisa o administrador (sinal do serviço) quando o
 * saldo fica abaixo de `lowBalanceUsd` (padrão US$ 2). Erro de conta (chave, IP) marca o serviço
 * com problema; falha de rede só espera a próxima conferência.
 */
export async function checkCaptchaBalance(): Promise<number | null> {
  const state = await getIntegration('TWOCAPTCHA', { fresh: true });
  const apiKey = state.secrets.apiKey?.trim();
  if (!state.enabled || !apiKey) return null;
  let balance: number;
  try {
    balance = await captchaBalance(apiKey);
  } catch (error) {
    if (error instanceof CaptchaError && ACCOUNT_ERRORS.has(error.code)) {
      if (error.code === 'ERROR_ZERO_BALANCE') await markBalanceExhausted();
      void reportService('TWOCAPTCHA', false, error.message);
    }
    return null;
  }
  await recordCaptchaBalance(balance);
  const configured = Number(state.config.lowBalanceUsd);
  const low = Number.isFinite(configured) && configured >= 0 ? configured : LOW_BALANCE_DEFAULT_USD;
  if (balance < low)
    void reportService(
      'TWOCAPTCHA',
      false,
      `Saldo baixo no 2Captcha: US$ ${balance.toFixed(2)} (aviso abaixo de US$ ${low.toFixed(2)}).`,
    );
  return balance;
}
