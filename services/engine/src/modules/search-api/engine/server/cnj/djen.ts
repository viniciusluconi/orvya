import { createHash } from 'node:crypto';
import { addDaysToKey, APP_TIMEZONE, isDateKey, todayKey } from '../../lib/dates';
import { DJEN_QUERY_COURTS } from '../../lib/publications';
import { reportService } from '../heartbeat';
import { isDatabaseUnavailable, logServerFailure } from '../securityLog';
import type { TestResult } from '../storage';
import { CnjNetworkError, resetHttpAgent } from './http';
import { coalesceCnj } from './coalescing';
import {
  circuitMessage,
  cnjRequest,
  CnjAccessError,
  CnjLimitError,
  REQUEST_TIMEOUT_MS,
  type CnjResult,
  type Priority,
} from './rate-limiter';

/**
 * Cliente da API Comunica do CNJ (DJEN): pública, sem chave. Toda requisição passa
 * pelo limitador único (`rate-limiter.ts`): ritmo ajustado pelos cabeçalhos `x-ratelimit-*`, pausa
 * global de 60 s com `remaining` = 0 ou 429, uma requisição em andamento por vez, compartilhado
 * por app e worker (publicações, certidão e teste do painel).
 */
export const DJEN_BASE_URL = 'https://comunicaapi.pje.jus.br/api/v1';
export const PAGE_SIZE = 100;
export const SMALL_PAGE_SIZE = 5;
/** A API para em 10.000 resultados por consulta. */
export const MAX_RESULTS = 10_000;
/** Recomeços da leitura quando o total muda no meio (comunicações novas do dia chegando). */
const MAX_RESTARTS = 3;

export type DjenErrorCode = 'FORBIDDEN' | 'PAUSED' | 'INVALID' | 'UNAVAILABLE' | 'CIRCUIT_OPEN' | 'BUSY';

const ERROR_MESSAGES: Record<DjenErrorCode, string> = {
  FORBIDDEN:
    'O DJEN recusou o acesso. Novas consultas em 30 minutos; se a recusa continuar, investigue a causa.',
  PAUSED: 'O DJEN pediu uma pausa. Tente de novo em 1 minuto.',
  INVALID: 'O DJEN recusou os parâmetros da consulta.',
  UNAVAILABLE: 'O DJEN não respondeu.',
  CIRCUIT_OPEN: 'O DJEN falhou várias vezes seguidas. Novas consultas em alguns minutos.',
  BUSY: 'Muitas consultas ao DJEN agora. Tente de novo em alguns segundos.',
};

export class DjenError extends Error {
  readonly code: DjenErrorCode;
  /** Pausa do limitador: quanto falta para retomar (ms). */
  readonly retryAfterMs: number | null;
  constructor(code: DjenErrorCode, message = ERROR_MESSAGES[code], retryAfterMs: number | null = null) {
    super(message);
    this.name = 'DjenError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Texto do painel da plataforma (Serviços): diz o que falhou, para o administrador. */
export function djenAdminMessage(error: unknown): string {
  if (error instanceof DjenError) return error.message;
  return ERROR_MESSAGES.UNAVAILABLE;
}

/** Recria conexões; preserva pausas, bloqueios e circuito compartilhados. */
export function resetDjenClient(): void {
  resetHttpAgent('DJEN');
}

/** Erros do limitador e da rede no formato do DJEN. */
function limitError(error: unknown): DjenError {
  if (error instanceof DjenError) return error;
  if (error instanceof CnjAccessError)
    return new DjenError(
      'FORBIDDEN',
      `O DJEN recusou o acesso (HTTP ${error.status}). Novas consultas em 30 minutos; se a recusa continuar, investigue a causa.`,
    );
  if (error instanceof CnjLimitError) {
    if (error.code === 'CIRCUIT_OPEN')
      return new DjenError('CIRCUIT_OPEN', circuitMessage('DJEN', new Date(Date.now() + error.retryAfterMs)), error.retryAfterMs);
    return new DjenError(error.code, ERROR_MESSAGES[error.code], error.retryAfterMs);
  }
  if (error instanceof CnjNetworkError) return new DjenError('UNAVAILABLE');
  // Banco indisponível: não é falha do DJEN (a busca espera e repete, sem contar falha).
  if (isDatabaseUnavailable(error)) {
    logServerFailure('cnj/djen:database', error);
    return new DjenError('BUSY', ERROR_MESSAGES.BUSY, 5_000);
  }
  return new DjenError('UNAVAILABLE');
}

type RequestOptions = {
  priority: Priority;
  /** Worker: espera a pausa pedida pelo CNJ e repete; telas do app: falha na hora. */
  waitPause: boolean;
  diagnostic?: boolean;
  recoverAccess?: boolean;
};

function buildUrl(path: string, params: Record<string, string>): URL {
  const url = new URL(`${DJEN_BASE_URL}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

/** Resposta de erro da API no formato do DJEN (corpo descartado sem ler). */
function statusError(status: number): DjenError {
  if (status === 401 || status === 403) return new DjenError('FORBIDDEN');
  if (status === 400 || status === 422) return new DjenError('INVALID');
  return new DjenError('UNAVAILABLE');
}

/** `GET` JSON pela fila do limitador (resposta 200 com o corpo inteiro). */
async function request(
  path: string,
  params: Record<string, string>,
  options: RequestOptions,
  validateJson: (value: unknown) => boolean,
): Promise<CnjResult> {
  let result: CnjResult;
  try {
    result = await cnjRequest(
      'DJEN',
      {
        method: 'GET',
        url: buildUrl(path, params),
        headers: { Accept: 'application/json' },
        timeoutMs: REQUEST_TIMEOUT_MS,
      },
      { ...options, validateJson },
    );
  } catch (error) {
    throw limitError(error);
  }
  if (result.status < 200 || result.status >= 300) throw statusError(result.status);
  return result;
}

// ---------- Comunicações ----------

export type DjenRecipient = { nome: string; polo: string | null };
export type DjenLawyer = {
  nome: string;
  numeroOab: string | null;
  ufOab: string | null;
};

export type DjenCommunication = {
  id: number;
  hash: string;
  availableAt: string;
  court: string;
  communicationType: string;
  documentType: string | null;
  organ: string;
  organId: number | null;
  text: string;
  /** 20 dígitos; vazio quando a comunicação não traz um número do CNJ (numeração antiga, processo administrativo). */
  processNumber: string;
  processNumberMasked: string;
  className: string | null;
  /** `codigoClasse`: código TPU da classe. */
  classCode: string | null;
  numeroComunicacao: number | null;
  medium: string;
  link: string | null;
  active: boolean;
  canceled: boolean;
  /** `data_cancelamento`, como veio (dia ou dia e hora de Brasília). */
  canceledAt: string | null;
  cancelReason: string | null;
  recipients: DjenRecipient[];
  lawyers: DjenLawyer[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number') return String(value);
  return null;
}

function int(value: unknown): number | null {
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  return Number.isSafeInteger(number) ? number : null;
}

/**
 * 20 dígitos do processo: `numero_processo` (texto, como no Swagger) sem máscara; senão os dígitos
 * de `numeroprocessocommascara`. Como número JSON, os 20 dígitos passam de 2^53 e chegam
 * arredondados: só vale um inteiro exato (com zeros à esquerda perdidos), completado com zeros.
 */
function processDigits(raw: unknown, masked: unknown): string {
  if (typeof raw === 'string') {
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 20) return digits;
  }
  const fromMask = (str(masked) ?? '').replace(/\D/g, '');
  if (fromMask.length === 20) return fromMask;
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) {
    const digits = String(raw).padStart(20, '0');
    if (digits.length === 20) return digits;
  }
  return '';
}

/**
 * Comunicação no formato do Orvya; `null` = item ilegível (sem id ou data), que fica de fora com aviso
 * (`skipped`), sem invalidar a página inteira. Sem o número do processo, a intimação continua legível.
 */
function parseCommunication(value: unknown): DjenCommunication | null {
  if (!isRecord(value)) return null;
  const id = int(value.id);
  const availableAt = str(value.data_disponibilizacao)?.slice(0, 10) ?? null;
  const processNumber = processDigits(value.numero_processo, value.numeroprocessocommascara);
  if (id === null || id <= 0 || !availableAt || !isDateKey(availableAt)) return null;
  const recipients = Array.isArray(value.destinatarios)
    ? value.destinatarios.flatMap((item): DjenRecipient[] => {
        if (!isRecord(item)) return [];
        const nome = str(item.nome);
        return nome ? [{ nome, polo: str(item.polo) }] : [];
      })
    : [];
  const lawyers = Array.isArray(value.destinatarioadvogados)
    ? value.destinatarioadvogados.flatMap((item): DjenLawyer[] => {
        if (!isRecord(item)) return [];
        const lawyer = isRecord(item.advogado) ? item.advogado : item;
        const nome = str(lawyer.nome);
        return nome
          ? [
              {
                nome,
                numeroOab: str(lawyer.numero_oab),
                ufOab: str(lawyer.uf_oab),
              },
            ]
          : [];
      })
    : [];
  const cancelReason = str(value.motivo_cancelamento);
  const canceledAt = str(value.data_cancelamento);
  const active = value.ativo !== false;
  return {
    id,
    hash: str(value.hash) ?? '',
    availableAt,
    court: str(value.siglaTribunal) ?? '',
    communicationType: str(value.tipoComunicacao) ?? 'Comunicação',
    documentType: str(value.tipoDocumento),
    organ: str(value.nomeOrgao) ?? '',
    organId: int(value.idOrgao),
    text: typeof value.texto === 'string' ? value.texto : '',
    processNumber,
    processNumberMasked: str(value.numeroprocessocommascara) ?? processNumber,
    className: str(value.nomeClasse),
    classCode: str(value.codigoClasse),
    numeroComunicacao: int(value.numeroComunicacao),
    medium: str(value.meio) ?? 'D',
    link: str(value.link),
    active,
    canceled: !active || Boolean(cancelReason) || Boolean(canceledAt),
    canceledAt,
    cancelReason,
    recipients,
    lawyers,
  };
}

export type CommunicationQuery = {
  numeroOab?: string;
  ufOab?: string;
  nomeAdvogado?: string;
  nomeParte?: string;
  numeroProcesso?: string;
  siglaTribunal?: string;
  dataDisponibilizacaoInicio?: string;
  dataDisponibilizacaoFim?: string;
};

type PageResult<T = DjenCommunication> = {
  count: number;
  items: T[];
  /** Itens recebidos (inclusive os ilegíveis). */
  raw: number;
  /** Itens ilegíveis ignorados nesta página, por uma chave estável do conteúdo (sem dados da comunicação). */
  skipped: string[];
};

/**
 * Página aceita: contagem inteira não negativa, lista com a quantidade compatível com a página e
 * ids sem repetição. Itens ilegíveis ficam de fora com aviso (antes, um só derrubava a página, que
 * contava como falha do serviço e travava a pesquisa); primeira página só com itens ilegíveis é
 * mudança de formato e falha. A página vazia de 100 com resultados pendentes só vale no caso documentado que
 * permite tentar com 5 itens.
 */
/** Itens válidos numa página a partir dos quais a falta geral de texto, tribunal ou número é formato novo. */
const FORMAT_CHECK_MIN_ITEMS = 20;

function parseCommunicationPage(json: unknown, page: number, size: number): PageResult | null {
  if (!isRecord(json) || !Array.isArray(json.items)) return null;
  // O Swagger define string, sem enum. Rejeita erros explícitos, sem exigir literal não documentado.
  if (
    json.status !== undefined &&
    (typeof json.status !== 'string' || /^(error|fail(?:ed|ure)?)$/i.test(json.status))
  )
    return null;
  const count = int(json.count);
  if (count === null || count < 0) return null;
  const expected = Math.max(0, Math.min(size, Math.min(count, MAX_RESULTS) - (page - 1) * size));
  if (json.items.length !== expected && !(size === PAGE_SIZE && json.items.length === 0 && expected > 0))
    return null;
  const ids = new Set<number>();
  const items: DjenCommunication[] = [];
  const skipped: string[] = [];
  let valid = 0;
  let withText = 0;
  let withCourt = 0;
  let withNumber = 0;
  for (const item of json.items) {
    const communication = parseCommunication(item);
    if (!communication) {
      skipped.push(createHash('sha256').update(JSON.stringify(item) ?? '').digest('hex').slice(0, 32));
      continue;
    }
    if (ids.has(communication.id)) return null;
    ids.add(communication.id);
    items.push(communication);
    valid += 1;
    if (communication.text.trim() !== '') withText += 1;
    if (communication.court !== '') withCourt += 1;
    if (communication.processNumber !== '') withNumber += 1;
  }
  // Página grande em que nenhum item traz o texto, o tribunal ou o número: campo renomeado ou retirado da
  // resposta (mudança de formato). Antes, as publicações eram gravadas com texto e tribunal vazios,
  // as pesquisas filtradas por tribunal descartavam tudo e a busca avançava como se estivesse em
  // dia. Só a partir de 20 itens: numa página pequena, um item sem texto pode ser legítimo, e a
  // recusa contaria como falha do serviço.
  if (valid >= FORMAT_CHECK_MIN_ITEMS && (withText === 0 || withCourt === 0 || withNumber === 0)) return null;
  // A última página pode trazer só a ilegível: depois de páginas lidas, poucos itens não provam formato novo.
  if (valid === 0 && json.items.length >= (page === 1 ? 1 : FORMAT_CHECK_MIN_ITEMS)) return null;
  return { count, items, raw: json.items.length, skipped };
}

function validCommunicationPage(json: unknown, page: number, size: number): boolean {
  return parseCommunicationPage(json, page, size) !== null;
}

async function fetchPage(
  query: CommunicationQuery,
  page: number,
  size: number,
  options: RequestOptions,
): Promise<PageResult> {
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    ![PAGE_SIZE, SMALL_PAGE_SIZE].includes(size) ||
    (page - 1) * size >= MAX_RESULTS
  )
    throw new DjenError('INVALID');
  const params: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1])),
    ),
    pagina: String(page),
    itensPorPagina: String(size),
  };
  let parsed: PageResult | null = null;
  await request('/comunicacao', params, options, (value) => {
    parsed = parseCommunicationPage(value, page, size);
    return parsed !== null;
  });
  // A mesma normalização valida e entrega a página: não cria cada comunicação duas vezes.
  if (!parsed) throw new DjenError('UNAVAILABLE');
  return parsed;
}

export async function fetchCommunicationPage<T>(
  query: CommunicationQuery,
  page: number,
  size: number,
  options: RequestOptions,
  projection: { name: string; map: (item: DjenCommunication) => T },
  /**
   * Leitura recomeçada (o total mudou no meio): entra na identidade para não reaproveitar as
   * páginas da leitura anterior, guardadas por 15 s, que voltavam com o total antigo.
   */
  generation = 0,
): Promise<PageResult<T>> {
  try {
    return await coalesceCnj(
      'DJEN',
      {
        query,
        page,
        size,
        projection: projection.name,
        ...(generation > 0 ? { generation } : {}),
      },
      async () => {
        const result = await fetchPage(query, page, size, options);
        return { ...result, items: result.items.map(projection.map) };
      },
      { waitPause: options.waitPause },
    );
  } catch (error) {
    throw limitError(error);
  }
}

export const SMALL_PAGE_WARNING =
  'A consulta com 100 itens por página veio vazia; usando 5 itens por página.';

/** Aviso dos itens ilegíveis ignorados (sem dados das comunicações). */
export function skippedWarning(count: number): string {
  return `${count} ${count === 1 ? 'comunicação ilegível foi ignorada' : 'comunicações ilegíveis foram ignoradas'} (sem identificador ou data).`;
}

/** Aviso do teto da API num dia (e tribunal) que não dá mais para dividir. */
function cappedWarning(query: CommunicationQuery): string {
  const day = query.dataDisponibilizacaoInicio ? ` do dia ${query.dataDisponibilizacaoInicio}` : '';
  const court = query.siglaTribunal ? ` no ${query.siglaTribunal}` : '';
  return `Uma consulta ao DJEN${day}${court} atingiu o teto de 10.000 comunicações; foram lidas as 10.000 primeiras.`;
}

type PageOptions = {
  beforeRequest?: () => Promise<void>;
  /** `HIGH`: ação do usuário esperando; `LOW`: rotina (cede a vaga para as ações). */
  priority: Priority;
  waitPause?: boolean;
  /** Aviso para `ServiceHeartbeat(DJEN)`; sem ele, o aviso é gravado na hora. */
  onWarning?: (message: string) => void;
  /** Comunicações ilegíveis da consulta, por chave estável: a mesma em toda releitura do período. */
  onUnreadable?: (keys: string[]) => void;
  /** Entrega também as comunicações sem número de processo (captura de publicações); a busca de processos não as usa. */
  includeUnnumbered?: boolean;
  /** Dia lido por inteiro (só na leitura dia a dia): a sincronização pode avançar até ele. */
  onDayComplete?: (day: string) => Promise<void> | void;
  /**
   * Tribunais em que um dia acima de 10.000 é dividido (`siglaTribunal`); sem eles, todos os do
   * DJEN. Vazio = não divide (lê os 10.000 com aviso).
   */
  courts?: readonly string[];
};

/** Data mínima aceita pela API: sem limite inferior, a divisão do período começa nela. */
const EARLIEST_DAY = '0001-01-01';

/**
 * Metades de `from`–`to` (inclusive), para a divisão do período que passa do teto da API. `null`
 * quando o período é um único dia. Sem `from`, 0001 inclui qualquer data válida anterior às bases
 * atuais, sem corte arbitrário: as metades vazias custam uma consulta cada.
 */
export function splitPeriod(
  from: string | null | undefined,
  to: string | null | undefined,
): [{ from: string; to: string }, { from: string; to: string }] | null {
  const start = from ?? EARLIEST_DAY;
  const end = to ?? todayKey(APP_TIMEZONE);
  if (start >= end) return null;
  const startMs = new Date(`${start}T12:00:00Z`).getTime();
  const endMs = new Date(`${end}T12:00:00Z`).getTime();
  const middle = new Date(startMs + Math.floor((endMs - startMs) / 172800000) * 86400000)
    .toISOString()
    .slice(0, 10);
  return [
    { from: start, to: middle },
    { from: addDaysToKey(middle, 1), to: end },
  ];
}

/**
 * `GET /comunicacao` página a página (100 por página) até vir menos de 100, entregando a `onPage`
 * as comunicações ainda não entregues assim que a página chega (nada se acumula em memória).
 *
 * - Página de 100 vazia com `count` > 0: recomeça com 5 por página e registra o aviso.
 * - Teto da API (10.000): período de vários dias (ou sem data inicial) → dividido ao meio até cada
 *   parte caber no teto (`onDayComplete` com o último dia de cada parte lida, em ordem); um dia →
 *   dividido por tribunal (`siglaTribunal`, `courts`); dia e tribunal ainda no teto → entrega os
 *   10.000 com aviso e falha explicitamente, preservando o checkpoint anterior. Antes, só um
 *   período com as duas datas era dividido, e dia a dia: a busca por OAB, sem data inicial,
 *   parava no teto (lia os 10.000 e falhava), e um período longo custava uma consulta por dia.
 * - Total que muda no meio (comunicações do dia chegando): recomeça da página 1 sem entregar de
 *   novo o que já foi entregue, até `MAX_RESTARTS` vezes. Página cheia só com comunicações já
 *   vistas, com o total estável, é falha (a API não está paginando).
 * - Itens ilegíveis ficam de fora com aviso (`onUnreadable`), e a leitura conclui: relê-los daria no mesmo. Antes, um só
 *   descartava a consulta inteira, e a pesquisa parava de receber até ele sair do período relido.
 */
export async function forEachCommunicationPage(
  query: CommunicationQuery,
  options: PageOptions,
  onPage: (items: DjenCommunication[]) => Promise<void>,
): Promise<void> {
  const delivered = new Set<number>();
  await readQuery(query, options, onPage, delivered);
}

async function readQuery(
  query: CommunicationQuery,
  options: PageOptions,
  onPage: (items: DjenCommunication[]) => Promise<void>,
  delivered: Set<number>,
): Promise<void> {
  const requestOptions: RequestOptions = {
    priority: options.priority,
    waitPause: options.waitPause ?? true,
  };
  const warn = async (message: string) => {
    if (options.onWarning) options.onWarning(message);
    else await reportService('DJEN', true, message, { force: true });
  };
  let size = PAGE_SIZE;
  let page = 1;
  let expectedCount: number | null = null;
  let restarts = 0;
  const skipped: string[] = [];
  let capped = false;
  /** Posições já lidas (página × tamanho): depois de recomeçar, as releituras não contam como erro. */
  let covered = 0;
  for (;;) {
    await options.beforeRequest?.();
    const result = await fetchCommunicationPage(
      query,
      page,
      size,
      requestOptions,
      { name: 'communication-full-v2', map: (item) => item },
      restarts,
    );
    // Página vazia depois das anteriores completas, com `count` já coberto (ex.: 200 em 2
    // páginas), é só o fim: não recomeça com 5 por página (seriam 40 consultas repetidas).
    if (result.raw === 0 && result.count > (page - 1) * size && size === PAGE_SIZE) {
      size = SMALL_PAGE_SIZE;
      page = 1;
      expectedCount = null;
      await warn(SMALL_PAGE_WARNING);
      continue;
    }
    if (page === 1 && result.count >= MAX_RESULTS) {
      const halves = splitPeriod(query.dataDisponibilizacaoInicio, query.dataDisponibilizacaoFim);
      if (halves) {
        for (const half of halves) {
          await readQuery(
            {
              ...query,
              dataDisponibilizacaoInicio: half.from,
              dataDisponibilizacaoFim: half.to,
            },
            { ...options, onDayComplete: undefined },
            onPage,
            delivered,
          );
          await options.onDayComplete?.(half.to);
        }
        return;
      }
      const courts = options.courts ?? DJEN_QUERY_COURTS;
      if (!query.siglaTribunal && courts.length > 0) {
        for (const court of courts)
          await readQuery(
            { ...query, siglaTribunal: court },
            { ...options, onDayComplete: undefined },
            onPage,
            delivered,
          );
        return;
      }
      await warn(cappedWarning(query));
      capped = true;
    }
    if (expectedCount !== null && expectedCount !== result.count) {
      restarts += 1;
      if (restarts > MAX_RESTARTS) throw new DjenError('UNAVAILABLE');
      page = 1;
      expectedCount = null;
      continue;
    }
    expectedCount = result.count;
    if (page * size > covered) skipped.push(...result.skipped);
    const fresh = result.items.filter((item) => !delivered.has(item.id));
    if (fresh.length === 0 && result.raw === size && result.skipped.length < size && (page - 1) * size >= covered)
      throw new DjenError('UNAVAILABLE');
    covered = Math.max(covered, page * size);
    for (const item of fresh) delivered.add(item.id);
    const usable = options.includeUnnumbered ? fresh : fresh.filter((item) => item.processNumber !== '');
    if (usable.length > 0) await onPage(usable);
    // O total já foi entregue: dispensa a página vazia adicional quando ele é múltiplo de size.
    if (result.raw < size || page * size >= result.count) break;
    if (page * size >= MAX_RESULTS) break;
    page += 1;
  }
  if (skipped.length > 0) {
    logServerFailure('cnj/djen:skipped', undefined, { skipped: skipped.length });
    await warn(skippedWarning(skipped.length));
    options.onUnreadable?.(skipped);
  }
  if (capped)
    throw new DjenError(
      'UNAVAILABLE',
      'A consulta ao DJEN ficou incompleta; o período não foi confirmado como sincronizado.',
    );
}

/** Cursor retomável da leitura integral das publicações de um processo. */
export type ProcessCommunicationCursor = {
  periods: { from: string | null; to: string | null }[];
  page: number;
  size: number;
  count: number | null;
  restarts: number;
  seen: number[];
  warning: string | null;
};

/** Esgotou os reinícios desta tentativa: a próxima deve reler o período atual. */
export class ProcessCommunicationRestartError extends DjenError {
  readonly restartCursor: ProcessCommunicationCursor;

  constructor(cursor: ProcessCommunicationCursor) {
    super('UNAVAILABLE');
    this.name = 'ProcessCommunicationRestartError';
    this.restartCursor = {
      ...cursor,
      page: 1,
      count: null,
      restarts: 0,
      seen: [],
    };
  }
}

// ---------- Teste do painel ----------

/**
 * "Testar": `GET /comunicacao/tribunal` (API no ar) e uma consulta de hoje no TJSP
 * com 5 itens, lendo `x-ratelimit-limit` e `x-ratelimit-remaining`. Não grava nada.
 */
export async function testDjen(): Promise<TestResult> {
  const options: RequestOptions = {
    priority: 'HIGH',
    waitPause: false,
    diagnostic: true,
    recoverAccess: false,
  };
  try {
    await request(
      '/comunicacao/tribunal',
      {},
      options,
      (value) =>
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((state) => {
          if (!isRecord(state)) return false;
          // DOCUMENTADO PELO CNJ: lista plana no schema do Swagger.
          if (typeof state.sigla === 'string' && typeof state.nome === 'string') return true;
          // INFERIDO DA IMPLEMENTAÇÃO: compatibilidade com o formato agrupado anterior.
          return (
            typeof state.uf === 'string' &&
            typeof state.nomeEstado === 'string' &&
            Array.isArray(state.instituicoes) &&
            state.instituicoes.every(
              (institution) =>
                isRecord(institution) &&
                typeof institution.sigla === 'string' &&
                typeof institution.nome === 'string',
            )
          );
        }),
    );
    const today = todayKey(APP_TIMEZONE);
    const raw = await request(
      '/comunicacao',
      {
        siglaTribunal: 'TJSP',
        dataDisponibilizacaoInicio: today,
        dataDisponibilizacaoFim: today,
        itensPorPagina: '5',
        pagina: '1',
      },
      { ...options, recoverAccess: true },
      (value) => validCommunicationPage(value, 1, SMALL_PAGE_SIZE),
    );
    const limit = raw.headers['x-ratelimit-limit'];
    const remaining = raw.headers['x-ratelimit-remaining'];
    const window =
      limit !== undefined && remaining !== undefined
        ? ` Consultas restantes na janela atual: ${remaining} de ${limit}.`
        : '';
    await reportService('DJEN', true, null, { force: true });
    return { ok: true, message: `Consulta ao DJEN funcionando.${window}` };
  } catch (error) {
    const message = djenAdminMessage(error);
    await reportService('DJEN', false, message);
    return { ok: false, message };
  }
}
