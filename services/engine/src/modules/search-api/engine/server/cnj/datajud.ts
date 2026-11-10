import { formatInTimeZone } from 'date-fns-tz';
import { courtAliasFromCnj, isValidCnjNumber } from '../../lib/cnj';
import { APP_TIMEZONE } from '../../lib/dates';
import { getIntegration } from '../integrationConfig';
import type { TestResult } from '../storage';
import { CnjNetworkError } from './http';
import { CnjAccessError, CnjLimitError, cnjRequest, REQUEST_TIMEOUT_MS, type Priority } from './rate-limiter';

/**
 * Cliente da API pública do DataJud (CNJ):
 * `POST https://api-publica.datajud.cnj.jus.br/api_publica_<alias>/_search`, com a chave pública
 * publicada na wiki do DataJud no cabeçalho `Authorization: APIKey <chave>` — configurável no
 * painel (API Buscas › DataJud), nunca fixa no código nem nos registros. O alias sai do `J.TR` do
 * número (`courtAliasFromCnj`; o STF não tem índice). A consulta é pelo `numeroProcesso`, com
 * `terms` para vários números numa requisição (até 100), pelo limitador único do CNJ
 * (`rate-limiter.ts`, serviço `DATAJUD`, uma requisição por segundo, abaixo das 120 por minuto
 * citadas nos termos).
 *
 * O que volta: capa com códigos (classe, assuntos, órgão com o município do IBGE, grau, sistema,
 * formato, ajuizamento) e os movimentos com código TPU. Não traz partes, advogados, CPF/CNPJ,
 * valor da causa nem documentos. `dataHoraUltimaAtualizacao` é a data da carga no índice (6 a 28
 * dias de atraso, observado em 14/10/2026), nunca sinal de mudança. Processo com `nivelSigilo`
 * maior que zero nunca sai deste arquivo. Termos de uso: fins não comerciais, sem garantia de
 * atualidade (seção 7 do plano); a origem DataJud fica marcada em cada dado gravado.
 */

export const DATAJUD_BASE_URL = 'https://api-publica.datajud.cnj.jus.br';
const BATCH_SIZE = 100;
/** Protege a rotina contra paginação sem fim sem apresentar uma coleta limitada como completa. */
const MAX_PAGES = 200;

export class DatajudError extends Error {
  readonly code: 'DISABLED' | 'NOT_CONFIGURED' | 'UNAVAILABLE' | 'FORBIDDEN' | 'BUSY' | 'INVALID';
  readonly retryAfterMs: number | null;
  constructor(code: DatajudError['code'], message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'DatajudError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export type DatajudMovement = {
  code: number | null;
  name: string;
  /** Data/hora de Brasília, com segundos quando informados pela fonte. */
  at: string;
  complements: string[];
  organ: string | null;
};

/** Um documento do índice (o DataJud guarda um por processo e grau). */
export type DatajudProcess = {
  digits: string;
  alias: string;
  degree: string | null;
  classe: { code: number | null; name: string } | null;
  subjects: { code: number | null; name: string }[];
  organ: { code: number | null; name: string; ibge: number | null } | null;
  system: string | null;
  format: string | null;
  /** "aaaa-mm-ddThh:mm" (Brasília). */
  filedAt: string | null;
  /** Data da carga no índice (ISO), mostrada como "dados do DataJud de …". */
  loadedAt: string | null;
  movements: DatajudMovement[];
};

/** Transporte (os testes passam respostas simuladas; nenhuma requisição sai da máquina). */
export type DatajudTransport = (
  alias: string,
  body: unknown,
  key: string,
  priority: Priority,
) => Promise<unknown>;

const httpTransport: DatajudTransport = async (alias, body, key, priority) => {
  let result;
  try {
    result = await cnjRequest(
      'DATAJUD',
      {
        method: 'POST',
        url: new URL(`${DATAJUD_BASE_URL}/api_publica_${alias}/_search`),
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `APIKey ${key}`,
        },
        body: JSON.stringify(body),
        timeoutMs: REQUEST_TIMEOUT_MS,
      },
      {
        priority,
        waitPause: priority === 'LOW',
        validateJson: validSearchResponse,
      },
    );
  } catch (error) {
    if (error instanceof CnjAccessError)
      throw new DatajudError(
        'FORBIDDEN',
        'O DataJud recusou a chave pública. Confira a chave vigente na wiki do DataJud.',
      );
    if (error instanceof CnjLimitError)
      throw new DatajudError('BUSY', 'Muitas consultas ao DataJud agora.', error.retryAfterMs);
    if (error instanceof CnjNetworkError) throw new DatajudError('UNAVAILABLE', 'O DataJud não respondeu.');
    throw error;
  }
  if (result.status === 401 || result.status === 403)
    throw new DatajudError('FORBIDDEN', 'O DataJud recusou a chave pública.');
  if (result.status < 200 || result.status >= 300)
    throw new DatajudError('UNAVAILABLE', `O DataJud respondeu HTTP ${result.status}.`);
  return result.json;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Elasticsearch pode responder 200 com timeout ou shards perdidos: não é uma coleta completa. */
function validSearchResponse(value: unknown): boolean {
  return (
    isRecord(value) &&
    value.timed_out !== true &&
    !value.error &&
    (!isRecord(value._shards) || !Number(value._shards.failed)) &&
    isRecord(value.hits) &&
    Array.isArray(value.hits.hits)
  );
}
function text(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed || null;
}
function int(value: unknown): number | null {
  const number =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isSafeInteger(number) ? number : null;
}

/**
 * Data do DataJud → "aaaa-mm-ddThh:mm" em Brasília. Aceita ISO com fuso ("2023-05-10T14:22:05.000Z"),
 * ISO sem fuso (hora local do tribunal) e o formato compacto "20230510142205".
 */
export function datajudDate(value: unknown, options: { seconds?: boolean } = {}): string | null {
  const raw = text(value);
  if (!raw) return null;
  const compact = /^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/.exec(raw);
  if (compact)
    return `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4] ?? '00'}:${compact[5] ?? '00'}${options.seconds && compact[6] ? `:${compact[6]}` : ''}`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw))
    return raw.slice(0, options.seconds && raw.length >= 19 ? 19 : 16);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw}T00:00`;
  const instant = new Date(raw);
  if (Number.isNaN(instant.getTime())) return null;
  return formatInTimeZone(
    instant,
    APP_TIMEZONE,
    options.seconds ? "yyyy-MM-dd'T'HH:mm:ss" : "yyyy-MM-dd'T'HH:mm",
  );
}

function codeName(value: unknown): { code: number | null; name: string } | null {
  if (!isRecord(value)) return null;
  const name = text(value.nome);
  return name ? { code: int(value.codigo), name } : null;
}

/** Assuntos: lista de itens ou de listas (o DataJud traz os dois formatos). */
function subjects(value: unknown): { code: number | null; name: string }[] {
  const flat = Array.isArray(value) ? value.flatMap((item) => (Array.isArray(item) ? item : [item])) : [];
  return flat.flatMap((item) => {
    const parsed = codeName(item);
    return parsed ? [parsed] : [];
  });
}

/** `_source` do índice → processo normalizado; sigiloso ou sem número, `null`. */
export function parseDatajudSource(source: unknown, alias: string): DatajudProcess | null {
  if (!isRecord(source)) return null;
  const secrecy = int(source.nivelSigilo);
  if (secrecy !== null && secrecy > 0) return null;
  const digits = (text(source.numeroProcesso) ?? '').replace(/\D/g, '');
  if (digits.length !== 20) return null;
  const organ = isRecord(source.orgaoJulgador) ? source.orgaoJulgador : null;
  const movements = Array.isArray(source.movimentos) ? source.movimentos : [];
  return {
    digits,
    alias,
    degree: text(source.grau),
    classe: codeName(source.classe),
    subjects: subjects(source.assuntos),
    organ:
      organ && text(organ.nome)
        ? {
            code: int(organ.codigo),
            name: text(organ.nome)!,
            ibge: int(organ.codigoMunicipioIBGE),
          }
        : null,
    system: isRecord(source.sistema) ? text(source.sistema.nome) : null,
    format: isRecord(source.formato) ? text(source.formato.nome) : null,
    filedAt: datajudDate(source.dataAjuizamento),
    loadedAt: text(source.dataHoraUltimaAtualizacao) ?? text(source['@timestamp']),
    movements: movements
      .flatMap((item): DatajudMovement[] => {
        if (!isRecord(item)) return [];
        const name = text(item.nome);
        const at = datajudDate(item.dataHora, { seconds: true });
        if (!name || !at) return [];
        const complements = Array.isArray(item.complementosTabelados)
          ? item.complementosTabelados.flatMap((complement) => {
              if (!isRecord(complement)) return [];
              const label = text(complement.nome);
              const description = text(complement.descricao);
              return label ? [description && description !== label ? `${description}: ${label}` : label] : [];
            })
          : [];
        const movementOrgan = isRecord(item.orgaoJulgador)
          ? (text(item.orgaoJulgador.nomeOrgao) ?? text(item.orgaoJulgador.nome))
          : null;
        return [
          {
            code: int(item.codigo),
            name,
            at,
            complements,
            organ: movementOrgan,
          },
        ];
      })
      .sort((a, b) => b.at.localeCompare(a.at)),
  };
}

/** Chave pública e interruptor do card (API Buscas › DataJud); desligada por padrão. */
export async function datajudConfig(): Promise<{
  enabled: boolean;
  apiKey: string | null;
}> {
  const state = await getIntegration('DATAJUD');
  const apiKey =
    typeof state.secrets.apiKey === 'string' && state.secrets.apiKey.trim()
      ? state.secrets.apiKey.trim()
      : null;
  return { enabled: state.enabled && Boolean(apiKey), apiKey };
}

/**
 * Processos por número, em lote por índice (`terms`, até 100 por requisição). Números sem índice
 * (STF) ou inválidos ficam de fora; os sigilosos não voltam. `coverOnly` pede só a capa
 * (`_source` sem `movimentos`): no índice do TJPR, a resposta de 4 processos caiu de 64 KB para
 * 3 KB (16/10/2026), e lotes menores (`batchSize`) cabem no tempo limite da requisição.
 * Lê todas as instâncias por `search_after` com ordenação estável. Resposta parcial, cursor que
 * não avança ou teto de segurança são falhas explícitas; nunca viram ausência de processos.
 */
export async function datajudByNumbers(
  numbers: string[],
  options: {
    priority?: Priority;
    transport?: DatajudTransport;
    coverOnly?: boolean;
    batchSize?: number;
  } = {},
): Promise<Map<string, DatajudProcess[]>> {
  const config = await datajudConfig();
  if (!config.apiKey)
    throw new DatajudError('NOT_CONFIGURED', 'Cadastre a chave pública do DataJud no painel.');
  if (!config.enabled) throw new DatajudError('DISABLED', 'O DataJud está desligado no painel.');
  const transport = options.transport ?? httpTransport;
  const byAlias = new Map<string, string[]>();
  for (const digits of new Set(numbers)) {
    if (digits.length !== 20 || !isValidCnjNumber(digits)) continue;
    const alias = courtAliasFromCnj(digits);
    if (!alias) continue;
    const list = byAlias.get(alias);
    if (list) list.push(digits);
    else byAlias.set(alias, [digits]);
  }
  const result = new Map<string, DatajudProcess[]>();
  const batchSize = Number.isFinite(options.batchSize)
    ? Math.max(1, Math.min(BATCH_SIZE, Math.floor(options.batchSize!)))
    : BATCH_SIZE;
  for (const [alias, list] of byAlias)
    for (let start = 0; start < list.length; start += batchSize) {
      const chunk = list.slice(start, start + batchSize);
      const requested = new Set(chunk);
      // Capas são pequenas: o piso evita várias viagens para um CNJ com muitas instâncias.
      // Históricos mantêm a página menor para não multiplicar movimentos residentes por resposta.
      const size = options.coverOnly ? Math.max(50, chunk.length * 5) : chunk.length * 5;
      let after: unknown[] | null = null;
      let received = 0;
      let expected: number | null = null;
      const seen = new Set<string>();
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES)
          throw new DatajudError(
            'INVALID',
            'A paginação do DataJud atingiu o limite sem concluir a consulta.',
          );
        const json = await transport(
          alias,
          {
            size,
            track_total_hits: true,
            query: { terms: { numeroProcesso: chunk } },
            // @timestamp é a ordenação documentada; id diferencia registros carregados no mesmo instante.
            sort: [{ '@timestamp': 'asc' }, { 'id.keyword': 'asc' }],
            ...(after ? { search_after: after } : {}),
            ...(options.coverOnly ? { _source: { excludes: ['movimentos'] } } : {}),
          },
          config.apiKey,
          options.priority ?? 'LOW',
        );
        if (!validSearchResponse(json))
          throw new DatajudError('INVALID', 'O DataJud devolveu uma resposta parcial ou fora do formato.');
        const envelope = (json as { hits: { hits: unknown[]; total?: unknown } }).hits;
        const total = isRecord(envelope.total) ? int(envelope.total.value) : int(envelope.total);
        const exact = !isRecord(envelope.total) || envelope.total.relation !== 'gte';
        if (total !== null && (total < 0 || (expected !== null && exact && total !== expected)))
          throw new DatajudError(
            'INVALID',
            'O total do DataJud mudou durante a paginação; a consulta precisa ser retomada.',
          );
        if (total !== null && exact) expected = total;
        const hits = envelope.hits;
        if (hits.length > size || (expected !== null && received + hits.length > expected))
          throw new DatajudError('INVALID', 'A contagem de resultados do DataJud é inconsistente.');
        for (const hit of hits) {
          if (!isRecord(hit) || !isRecord(hit._source))
            throw new DatajudError('INVALID', 'O DataJud devolveu um registro fora do formato.');
          const identity = text(hit._id) ?? text(hit._source.id) ?? JSON.stringify(hit._source);
          if (seen.has(identity))
            throw new DatajudError('INVALID', 'O DataJud repetiu resultados durante a paginação.');
          seen.add(identity);
          const parsed = parseDatajudSource(hit._source, alias);
          if (parsed && requested.has(parsed.digits)) {
            const entries = result.get(parsed.digits);
            if (entries) entries.push(parsed);
            else result.set(parsed.digits, [parsed]);
          }
        }
        received += hits.length;
        if (expected !== null && received === expected) break;
        if (hits.length < size) {
          if (expected !== null && received < expected)
            throw new DatajudError(
              'INVALID',
              'O DataJud encerrou a consulta antes de entregar todos os resultados.',
            );
          break;
        }
        const last = hits.at(-1);
        const next = isRecord(last) && Array.isArray(last.sort) ? last.sort : null;
        if (
          !next?.length ||
          next.some(
            (item) => typeof item !== 'string' && (typeof item !== 'number' || !Number.isFinite(item)),
          ) ||
          JSON.stringify(next) === JSON.stringify(after)
        )
          throw new DatajudError('INVALID', 'O cursor de paginação do DataJud não avançou.');
        after = next;
      }
    }
  return result;
}

/** "Testar" do card: uma consulta com número sintético (a resposta vazia comprova a chave). */
export async function testDatajud(transport: DatajudTransport = httpTransport): Promise<TestResult> {
  const state = await getIntegration('DATAJUD');
  const key = typeof state.secrets.apiKey === 'string' ? state.secrets.apiKey.trim() : '';
  if (!key)
    return {
      ok: false,
      message: 'Cadastre a chave pública do DataJud antes de testar.',
    };
  try {
    await transport(
      'tjsp',
      { size: 1, query: { match: { numeroProcesso: '00000000020268260000' } } },
      key,
      'HIGH',
    );
    return {
      ok: true,
      message: 'A API pública do DataJud respondeu com a chave cadastrada.',
    };
  } catch (error) {
    if (error instanceof DatajudError)
      return {
        ok: false,
        message: error.message,
        transient: error.code === 'BUSY',
      };
    throw error;
  }
}
