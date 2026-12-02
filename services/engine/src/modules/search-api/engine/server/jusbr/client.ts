import { formatCnjNumber, isValidCnjNumber, normalizeDegree } from '../../lib/cnj';
import { normalizeCnpj } from '../../lib/documents';
import { onlyDigits } from '../../lib/text';
import {
  isJusbrCursor,
  type JusbrSearchCriteria,
  type LookupCodeName,
  type LookupParty,
  type LookupRow,
  type LookupSearchResult,
} from '../../lib/jusbr';
import { logServerFailure } from '../securityLog';
import { JusbrError } from './errors';
import { jusbrGet, type JusbrRequestOptions } from './http';

/**
 * Cliente da API do portal do JUS.BR ("Consultas processuais", https://portaldeservicos.pdpj.jus.br/consulta).
 * O Orvya busca pelo número CNJ, pela OAB do advogado e pela classe e número do STF, e usa a linha
 * dessa resposta. Este cliente da busca não abre o detalhe nem lê andamentos;
 * o monitoramento explícito usa `movements.ts`. A busca não lê
 * documentos e não pesquisa por CPF ou CNPJ.
 *
 * Contrato observado (código do próprio portal, 10/2026, e fixtures de jtrecenti/juscraper):
 * - `GET /v2/processos`: um critério entre `numeroProcesso` (20 dígitos), `oabRepresentante`
 *   ("UF123467" ou "UF123467A", maiúsculas) e `numeroHistorico` (STF: "CLASSE-número"); opcional
 *   `searchAfter` (a lista `searchAfter` da página anterior, unida por vírgula). Resposta
 *   `{ total, numberOfElements, maxElementsSize, content[], searchAfter[] }`; o CNJ inexistente
 *   responde 404. Cada item tem `numeroProcesso`, `nivelSigilo` (número), `siglaTribunal` e
 *   `tramitacoes[]` (classe[], assunto[], partes[], orgaoJulgador, tribunal { sigla, segmento,
 *   jtr }, grau, dataHoraAjuizamento, dataHoraUltimaDistribuicao, ultimoMovimento, valorAcao).
 * - Partes: `{ polo: ATIVO|PASSIVO|…, tipoParte, nome, tipoPessoa: FISICA|JURIDICA, sigilosa,
 *   documentosPrincipais[{ tipo, numero }], representantes[{ nome, oab: [{ numero, uf }], situacao,
 *   tipoRepresentacao }] }` (observado em 02/12/2026; a OAB era lida como texto e se perdia).
 *
 * Sigilo: processos e tramitações com `nivelSigilo` > 0 e partes com `sigilosa` nunca saem deste
 * arquivo.
 */

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}
function text(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value
    .replace(/\u0000/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return trimmed || null;
}
function number(value: unknown): number | null {
  // Texto vazio é ausência, não zero (`Number("") === 0`).
  const parsed = typeof value === 'string' ? (value.trim() ? Number(value) : null) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}
function secretLevel(value: unknown): number {
  return number(value) ?? 0;
}

/** "2024-07-25T17:05:54.341" (hora local do tribunal) → "2024-07-25T17:05"; outro formato, `null`. */
function localDateTime(value: unknown): string | null {
  const raw = typeof value === 'string' ? value : null;
  const match = raw?.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (!match) return null;
  return match[2] ? `${match[1]}T${match[2]}` : match[1];
}

// ---------- Normalização ----------

const POLES: Record<string, LookupParty['pole']> = {
  ATIVO: 'ACTIVE',
  PASSIVO: 'PASSIVE',
};

/**
 * OAB do representante: o portal envia uma lista `[{ numero, uf }]` (às vezes duas inscrições) e,
 * em respostas antigas, um texto. Sai no formato dos demais conectores ("PR14463"), separadas por
 * vírgula quando houver mais de uma. Antes, a lista virava `null` e a OAB se perdia.
 */
function representativeOab(value: unknown): string | null {
  const direct = text(value);
  if (direct) return direct.slice(0, 40);
  const list = Array.isArray(value) ? value : isRecord(value) ? [value] : [];
  const out: string[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const number = text(item.numero ?? item.inscricao)?.replace(/\s/g, '').toUpperCase();
    if (!number) continue;
    const uf = text(item.uf)?.toUpperCase() ?? '';
    out.push(`${uf}${number}`);
  }
  return out.length ? [...new Set(out)].join(', ').slice(0, 80) : null;
}

function party(value: Json): LookupParty | null {
  if (value.sigilosa === true) return null;
  const name = text(value.nome);
  if (!name) return null;
  const kind =
    value.tipoPessoa === 'FISICA' ? 'INDIVIDUAL' : value.tipoPessoa === 'JURIDICA' ? 'COMPANY' : null;
  let document: string | null = null;
  for (const item of records(value.documentosPrincipais)) {
    const raw = text(item.numero) ?? '';
    // CPF só com dígitos; CNPJ numérico ou alfanumérico (em vigor desde julho de 2026), sem a
    // máscara e em maiúsculas, como as pessoas do escritório guardam.
    const cpf = onlyDigits(raw);
    const cnpj = normalizeCnpj(raw);
    if (item.tipo === 'CPF' && cpf.length === 11) {
      document = cpf;
      break;
    }
    if (item.tipo === 'CNPJ' && /^[0-9A-Z]{12}\d{2}$/.test(cnpj)) {
      document = cnpj;
      break;
    }
  }
  return {
    name,
    pole: POLES[String(value.polo)] ?? 'THIRD',
    role: text(value.tipoParte),
    kind,
    document,
    lawyers: records(value.representantes)
      .filter((item) => item.tipoRepresentacao !== 'OUTRO' || item.oab)
      .flatMap((item) => {
        const lawyer = text(item.nome);
        return lawyer ? [{ name: lawyer, oab: representativeOab(item.oab) }] : [];
      }),
  };
}

function codeName(value: unknown): { code: number | null; name: string } | null {
  if (!isRecord(value)) return null;
  const name = text(value.descricao) ?? text(value.nome);
  return name ? { code: number(value.codigo), name } : null;
}

/** Órgão julgador da tramitação: o informado ou o da distribuição mais recente. */
function division(phase: Json): LookupRow['division'] {
  const direct = isRecord(phase.orgaoJulgador) ? phase.orgaoJulgador : null;
  if (direct && text(direct.nome)) return { id: number(direct.id), name: text(direct.nome) as string };
  const distributions = [...records(phase.distribuicao), ...records(phase.distribuicoes)];
  for (const item of distributions.reverse()) {
    const organ = records(item.orgaoJulgador)[0];
    if (organ && text(organ.nome)) return { id: number(organ.id), name: text(organ.nome) as string };
  }
  return null;
}

/** Tramitação da linha da busca (só os campos que a linha usa). */
type Phase = {
  court: LookupRow['court'];
  degree: string | null;
  active: boolean;
  filedAt: string | null;
  distributedAt: string | null;
  lastMovementAt: string | null;
  lastMovement: string | null;
  classe: LookupCodeName | null;
  subjects: LookupCodeName[];
  division: LookupRow['division'];
  parties: LookupParty[];
  claimAmount: number | null;
};

function phaseOf(value: Json): Phase | null {
  if (secretLevel(value.nivelSigilo) > 0) return null;
  const tribunal = isRecord(value.tribunal) ? value.tribunal : {};
  const last = isRecord(value.ultimoMovimento) ? value.ultimoMovimento : null;
  const distributions = [...records(value.distribuicao), ...records(value.distribuicoes)];
  return {
    court: {
      acronym: text(tribunal.sigla),
      name: text(tribunal.nome),
      jtr: text(tribunal.jtr),
      segment: text(tribunal.segmento),
    },
    degree: isRecord(value.grau) ? text(value.grau.sigla) : null,
    active: value.ativo !== false,
    filedAt: localDateTime(value.dataHoraAjuizamento),
    distributedAt:
      localDateTime(value.dataHoraUltimaDistribuicao) ?? localDateTime(distributions.at(-1)?.dataHora),
    // Só o último movimento informado na própria linha; os andamentos não são lidos.
    lastMovementAt: localDateTime(last?.dataHora),
    lastMovement: text(last?.descricao),
    classe: codeName(records(value.classe)[0]),
    subjects: records(value.assunto).flatMap((item) => {
      const subject = codeName(item);
      return subject ? [subject] : [];
    }),
    division: division(value),
    parties: records(value.partes).flatMap((item) => {
      const result = party(item);
      return result ? [result] : [];
    }),
    claimAmount: number(value.valorAcao),
  };
}

/**
 * Tramitação principal: a ativa de movimento mais recente (sem ativa, a de movimento mais
 * recente). A ordem é explícita para a escolha não depender da ordem das tramitações na resposta.
 */
function mainPhase(phases: Phase[]) {
  return phases.reduce<Phase | null>((best, phase) => {
    if (!best) return phase;
    if (phase.active !== best.active) return phase.active ? phase : best;
    return (phase.lastMovementAt ?? '') > (best.lastMovementAt ?? '') ? phase : best;
  }, null);
}

/** Instância escolhida na Consulta processual (modalidade do JUS.BR pelo número). */
export type JusbrDegree = 'G1' | 'G2';

function rowOf(value: Json, degree?: JusbrDegree): LookupRow | null {
  if (secretLevel(value.nivelSigilo) > 0) return null;
  const digits = onlyDigits(text(value.numeroProcesso) ?? '');
  if (digits.length !== 20) return null;
  const phases = records(value.tramitacoes).flatMap((item) => {
    const phase = phaseOf(item);
    return phase ? [phase] : [];
  });
  // Com a instância escolhida, a principal entre as tramitações dela (sem nenhuma, não encontrado).
  const pool = degree
    ? phases.filter(
        (phase) => normalizeDegree(phase.degree, phase.court.acronym ?? text(value.siglaTribunal)) === degree,
      )
    : phases;
  const main = mainPhase(pool);
  if (!main) return null;
  return {
    number: formatCnjNumber(digits),
    digits,
    court: {
      ...main.court,
      acronym: main.court.acronym ?? text(value.siglaTribunal),
    },
    degree: main.degree,
    filedAt:
      phases
        .map((phase) => phase.filedAt)
        .filter((at): at is string => Boolean(at))
        .sort()[0] ?? main.filedAt,
    distributedAt: main.distributedAt,
    lastMovementAt: main.lastMovementAt,
    lastMovement: main.lastMovement,
    classe: main.classe,
    subjects: main.subjects,
    division: main.division,
    parties: main.parties,
    claimAmount: main.claimAmount,
    phases: phases.length,
    active: phases.some((phase) => phase.active),
    phaseList: phases.slice(0, 100).map((phase) => ({
      degree: phase.degree,
      court: phase.court.acronym ?? text(value.siglaTribunal),
      division: phase.division?.name ?? null,
      classe: phase.classe?.name ?? null,
      active: phase.active,
      distributedAt: phase.distributedAt ?? phase.filedAt,
      lastMovementAt: phase.lastMovementAt,
    })),
  };
}

// ---------- Busca ----------

const SCREEN: Pick<JusbrRequestOptions, 'priority' | 'waitPause'> = {
  priority: 'HIGH',
  waitPause: false,
};

/** Critério → parâmetros do portal (o valor já vem no formato do schema). */
function searchParams(criteria: JusbrSearchCriteria): Record<string, string> {
  const params: Record<string, string> =
    criteria.type === 'NUMERO'
      ? { numeroProcesso: criteria.value }
      : criteria.type === 'OAB'
        ? { oabRepresentante: criteria.value }
        : { numeroHistorico: criteria.value };
  if (criteria.type !== 'NUMERO' && criteria.cursor) params.searchAfter = criteria.cursor;
  return params;
}

function validPage(value: unknown): boolean {
  return isRecord(value) && Array.isArray(value.content);
}

/**
 * Uma página da busca (número CNJ, OAB ou STF), sem os processos sigilosos. Nada encontrado (o
 * portal responde 404 ao número inexistente): lista vazia. 403 com a conta ainda com acesso:
 * `JusbrError("REFUSED")`, sem suspender o serviço para os outros escritórios.
 */
export async function searchProcesses(
  criteria: JusbrSearchCriteria,
  options: { publicOnly?: boolean; exhaustive?: boolean; degree?: JusbrDegree } = {},
): Promise<LookupSearchResult> {
  return parseSearchPage(await fetchSearchPage(criteria, options.exhaustive), options);
}

async function fetchSearchPage(criteria: JusbrSearchCriteria, exhaustive = false): Promise<unknown> {
  if (criteria.type === 'NUMERO' && (criteria.value.length !== 20 || !isValidCnjNumber(criteria.value)))
    throw new JusbrError('INVALID');
  try {
    const result = await jusbrGet('/v2/processos', searchParams(criteria), {
      ...SCREEN,
      ...(exhaustive ? { priority: 'LOW' as const } : {}),
      // 403 da busca: recusa só desta consulta enquanto a conta responder (`http.ts`).
      requestRefusal: true,
      validateJson: validPage,
    });
    return result.json;
  } catch (error) {
    if (error instanceof JusbrError && error.code === 'NOT_FOUND') return { content: [], total: 0 };
    throw error;
  }
}

/**
 * Resposta da busca → linhas normalizadas (sem os sigilosos e sem os itens sem número CNJ), o
 * total informado e o cursor do portal, mesmo numa página curta ou inteiramente filtrada.
 */
export function parseSearchPage(
  value: unknown,
  options: { publicOnly?: boolean; exhaustive?: boolean; degree?: JusbrDegree } = {},
): LookupSearchResult {
  const page = isRecord(value) ? value : {};
  const content = records(page.content);
  const rows: LookupRow[] = [];
  // Linhas mantidas cujo processo veio sem `nivelSigilo` (L2): a coleta por OAB as trata como
  // públicas (`secretLevel`), a busca por CNJ as esconderia. Só contadas, para a decisão do 0.3.
  let unknownSecrecy = 0;
  for (const item of content) {
    if (
      options.publicOnly &&
      (number(item.nivelSigilo) !== 0 || item.sigiloso === true || item.sigilosa === true)
    )
      continue;
    const visible = options.publicOnly
      ? {
          ...item,
          tramitacoes: records(item.tramitacoes).filter(
            (phase) => number(phase.nivelSigilo) === 0 && phase.sigiloso !== true && phase.sigilosa !== true,
          ),
        }
      : item;
    const row = rowOf(visible, options.degree);
    if (!row) continue;
    rows.push(row);
    if (number(item.nivelSigilo) === null) unknownSecrecy += 1;
  }
  let after =
    Array.isArray(page.searchAfter) && page.searchAfter.length > 0
      ? page.searchAfter.map((item) => String(item)).join(',')
      : null;
  const invalidCursor =
    (page.searchAfter != null && !Array.isArray(page.searchAfter)) ||
    (Array.isArray(page.searchAfter) &&
      page.searchAfter.some(
        (item) => typeof item !== 'string' && (typeof item !== 'number' || !Number.isFinite(item)),
      )) ||
    (after !== null && !isJusbrCursor(after));
  if (invalidCursor) {
    // Fora do formato que o schema aceita de volta (`JUSBR_CURSOR_PATTERN`): sem "Carregar mais",
    // em vez de emitir um cursor que a página seguinte recusaria. Só o tamanho vai para o log.
    logServerFailure('jusbr/client:cursor', undefined, { length: after?.length ?? 0 });
    after = null;
  }
  const rawCount = Array.isArray(page.content) ? page.content.length : 0;
  return {
    rows,
    total: Math.max(number(page.total) ?? 0, content.length),
    hidden: rawCount - rows.length,
    cursor: after,
    ...(options.exhaustive ? { pagination: { rawCount, invalidCursor, unknownSecrecy } } : {}),
  };
}
