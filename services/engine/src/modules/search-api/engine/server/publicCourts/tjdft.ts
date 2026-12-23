import { createHash } from 'node:crypto';
import { formatCnjNumber } from '../../lib/cnj';
import { publicCourtDate } from './dates';
import { CourtSession } from './session';
import { PublicCourtError, unreadableReason, type PublicMovement, type PublicParty, type PublicProcess } from './types';
import type { ConnectorDeps } from './connectors';
import { PUBLIC_COURT_DEFS } from './courts';

/**
 * Consulta pública do TJDFT (PJe), pela API JSON do frontend oficial (`pje-consultapublica.tjdft.jus.br`,
 * Angular; API em `pje-consultapublica-api.tjdft.jus.br`), observada em 16/10/2026. A API não pede
 * CAPTCHA nem sessão (o `assets/env.js` do portal só traz o endereço): o 2Captcha não é usado aqui.
 *
 * A mesma SPA atende, desde 19/10/2026, o TJRN (`pje1gconsulta`/`pje2gconsulta`, API em
 * `*-api.tjrn.jus.br`) e o 2º grau do TRF3 (`pje2g-consultapublica`, API na mesma origem): o adaptador
 * (`adapter` "TJDFT_API") lê a API de `baseUrl`, e os hosts atrás do Akamai saem pelo `court-browser`.
 *
 * 1. `GET /v1/processos?numeroProcesso=<CNJ>`: lista vazia é "não encontrado" (o portal também não
 *    devolve processo em segredo de justiça); traz o `idProcesso` opaco;
 * 2. `/v1/processos/<id>/dados`, `/poloAtivo`, `/poloPassivo`, `/outrosInteressados` e
 *    `/movimentacoes`, paginados (`page` de 0; 10 partes e 15 andamentos por página).
 *
 * Documento das partes nunca sai daqui: fica no máximo o começo visível (`documentPrefix`). Peças
 * (`idDocumento`) não são baixadas; o título do documento do movimento vai como complemento.
 */

type Json = Record<string, unknown>;
const record = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim() : null;
const digitsOf = (value: unknown) => String(value ?? '').replace(/\D/g, '');

/** Teto de segurança por polo (10 por página); atingi-lo é falha, nunca uma lista completa. */
const PARTY_PAGES = 100;

type Page = { items: unknown[]; last: number };

/** Envelope `{ status, result, pageInfo }` da API; outro formato é `INVALID_RESPONSE`. */
function envelope(value: unknown): { result: unknown; last: number } {
  if (!record(value) || value.status !== 'ok' || !('result' in value))
    throw new PublicCourtError('INVALID_RESPONSE');
  const info = value.pageInfo;
  if (record(info) && (!Number.isSafeInteger(info.last) || Number(info.last) < 0))
    throw new PublicCourtError('INVALID_RESPONSE');
  const last = record(info) ? Number(info.last) : 0;
  return { result: value.result, last };
}

function listOf(value: unknown): Page {
  const { result, last } = envelope(value);
  if (!Array.isArray(result)) throw new PublicCourtError('INVALID_RESPONSE');
  return { items: result, last };
}

/** "NOME - OAB DF23468-A - CPF: 067.859.481-34 (ADVOGADO)" → inscrição na OAB. */
function oabOf(participant: string | null): string | null {
  const match = /\bOAB\s+([A-Z]{2}\s?\d+(?:-?[A-Z])?)/i.exec(participant ?? '');
  return match ? match[1].replace(/\s+/g, '').toUpperCase().slice(0, 40) : null;
}

/** Começo visível do CPF/CNPJ do texto da parte (no máximo 3 caracteres), nunca o documento. */
function documentOf(participant: string | null): { kind: PublicParty['kind']; prefix: string | null } {
  const match = /\b(CPF|CNPJ):\s*([\dA-Z.*/-]+)/i.exec(participant ?? '');
  if (!match) return { kind: null, prefix: null };
  const visible = /^(?:[\dA-Z]{2}\.[\dA-Z]*|[\d.]+)/.exec(match[2])?.[0].replace(/\./g, '') ?? '';
  return {
    kind: match[1].toUpperCase() === 'CPF' ? 'INDIVIDUAL' : 'COMPANY',
    prefix: visible ? visible.slice(0, 3) : null,
  };
}

/**
 * Partes de um polo. Os advogados vêm na mesma lista (`tipo` "ADVOGADO") e o portal não os liga a
 * uma parte: ficam com a parte principal do polo (ou a primeira). Sigilosa ou sem nome: omitida.
 */
export function parseTjdftParties(items: unknown[], pole: PublicParty['pole']): PublicParty[] {
  const parties: (PublicParty & { principal: boolean })[] = [];
  const lawyers: { name: string; oab: string | null }[] = [];
  for (const item of items) {
    if (!record(item)) throw new PublicCourtError('INVALID_RESPONSE');
    if (item.segredoJustica === true) continue;
    const name = text(item.nome);
    if (!name) continue;
    const role = text(item.tipo)?.toUpperCase() ?? null;
    if (role && /ADVOGAD|PROCURADOR|DEFENSOR/.test(role)) {
      lawyers.push({ name: name.slice(0, 300), oab: oabOf(text(item.participante)) });
      continue;
    }
    const document = documentOf(text(item.participante));
    parties.push({
      name: name.slice(0, 300),
      pole,
      role: role?.slice(0, 80) ?? null,
      kind: document.kind,
      document: null,
      documentPrefix: document.prefix,
      lawyers: [],
      principal: item.principal === true,
    });
  }
  const holder = parties.find((party) => party.principal) ?? parties[0];
  if (holder) holder.lawyers = lawyers;
  return parties.map(({ principal: _principal, ...party }) => party);
}

/** "CUMPRIMENTO DE SENTENÇA (156)" → nome e código da tabela do CNJ. */
function nameAndCode(value: unknown): { name: string; code: number | null } | null {
  const raw = text(value);
  if (!raw) return null;
  const match = /^(.*?)\s*\((\d+)\)$/.exec(raw);
  return match?.[1] ? { name: match[1], code: Number(match[2]) } : { name: raw, code: null };
}

/** "DIREITO CIVIL (899) - Coisas (10432) - … - Despesas Condominiais (10467)": o último é o assunto. */
function subjectOf(value: unknown): PublicProcess['subjects'] {
  const levels = (text(value) ?? '')
    .split(/\s+-\s+(?=[^()]*\(\d+\)(?:\s+-\s+|$))/)
    .flatMap((level) => nameAndCode(level) ?? []);
  const main = levels.at(-1);
  return main
    ? [
        {
          name: main.name.slice(0, 300),
          path: levels
            .slice(0, -1)
            .map((level) => level.name)
            .reverse(),
          main: true,
          code: main.code,
        },
      ]
    : [];
}

export function parseTjdftMovements(
  items: unknown[],
  deps: Pick<ConnectorDeps, 'court'>,
  occurrences = new Map<string, number>(),
  /** Conta os andamentos sem data ou texto, deixados de fora. */
  unreadable = { count: 0 },
): PublicMovement[] {
  const movements: PublicMovement[] = [];
  for (const item of items) {
    if (!record(item)) throw new PublicCourtError('INVALID_RESPONSE');
    if (item.movimentoExcluido === true) continue;
    const at = publicCourtDate(item.dataAtualizacao, deps.court);
    const description = text(item.movimento);
    if (!at || !description) {
      unreadable.count++;
      continue;
    }
    // O movimento não traz id estável (o `idDocumento` muda por consulta): chave pela data e o título.
    const base = `${at}:${createHash('sha256').update(description).digest('hex').slice(0, 16)}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    movements.push({
      key: `${deps.court}:PJE:${base}${occurrence > 1 ? `:${occurrence}` : ''}`,
      at,
      description: description.slice(0, 10000),
      sequence: null,
      detail: text(item.documento)?.slice(0, 1000) ?? null,
    });
  }
  return movements;
}

/** Dados do processo + partes + andamentos → `PublicProcess`. Função pura (testada com fixtures). */
export function parseTjdftProcess(
  input: {
    data: unknown;
    active: unknown[];
    passive: unknown[];
    others: unknown[];
    movements: unknown[];
    movementsComplete: boolean;
  },
  digits: string,
  deps: Pick<ConnectorDeps, 'court'>,
): PublicProcess {
  const { result } = envelope(input.data);
  if (!record(result) || digitsOf(result.numeroProcesso) !== digits)
    throw new PublicCourtError('INVALID_RESPONSE');
  const classe = nameAndCode(result.classeJudicial);
  if (!classe) throw new PublicCourtError('INVALID_RESPONSE');
  const unreadable = { count: 0 };
  const movements = parseTjdftMovements(input.movements, deps, undefined, unreadable).sort((a, b) => b.at.localeCompare(a.at));
  const partialReason = unreadableReason(movements.length, unreadable.count);
  return {
    court: deps.court,
    system: 'PJE',
    number: formatCnjNumber(digits),
    digits,
    filedAt: publicCourtDate(result.dataDistribuicao, deps.court),
    status: null,
    division: text(result.orgaoJulgador)?.slice(0, 300) ?? null,
    judge: null,
    classe: classe.name.slice(0, 300),
    classCode: classe.code,
    subjects: subjectOf(result.assunto),
    parties: [
      ...parseTjdftParties(input.active, 'ACTIVE'),
      ...parseTjdftParties(input.passive, 'PASSIVE'),
      ...parseTjdftParties(input.others, 'THIRD'),
    ],
    claimAmount: null,
    movements,
    movementsComplete: input.movementsComplete && !partialReason,
    partialReason,
  };
}

/** Uma consulta pelo número na API pública da SPA do PJe (TJDFT, TJRN e 2º grau do TRF3). */
export async function runTjdft(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  const api = def.baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const session = new CourtSession(api, {
    fetch: deps.fetch,
    signal: deps.signal ? AbortSignal.any([deps.signal, controller.signal]) : controller.signal,
  });
  const headers = { Accept: 'application/json, text/plain, */*', Referer: def.portalUrl };
  async function read(path: string, page?: number): Promise<unknown> {
    const url = new URL(`${api}${path}`);
    if (page !== undefined) url.searchParams.set('page', String(page));
    const response = await session.get(url, headers);
    if (response.contentType && !/json/i.test(response.contentType))
      throw new PublicCourtError('INVALID_RESPONSE');
    try {
      return JSON.parse(response.text) as unknown;
    } catch {
      throw new PublicCourtError('INVALID_RESPONSE');
    }
  }
  /** Páginas de uma lista (`page` de 0), até `limit` ou `stop` devolver verdadeiro. */
  async function pages(
    path: string,
    limit: number,
    stop?: (items: unknown[]) => boolean,
  ): Promise<{ items: unknown[]; complete: boolean }> {
    const items: unknown[] = [];
    const seen = new Set<string>();
    let expected: number | null = null;
    for (let page = 0; page < limit; page++) {
      const current = listOf(await read(path, page));
      if (expected !== null && current.last !== expected)
        throw new PublicCourtError('INVALID_RESPONSE', 'A paginação do tribunal mudou durante a consulta.');
      expected = current.last;
      if (!current.items.length && (page > 0 || current.last > 1))
        throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal encerrou a lista antes da última página.');
      const signature = createHash('sha256').update(JSON.stringify(current.items)).digest('hex');
      if (seen.has(signature))
        throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal repetiu uma página da consulta.');
      seen.add(signature);
      items.push(...current.items);
      if (page + 1 >= current.last || !current.items.length) return { items, complete: true };
      if (stop?.(current.items)) return { items, complete: true };
    }
    return { items, complete: false };
  }

  const found = listOf(await read(`/v1/processos?numeroProcesso=${formatCnjNumber(digits)}`, 0));
  if (!found.items.length) throw new PublicCourtError('NOT_FOUND');
  const item = found.items.find(
    (entry): entry is Json => record(entry) && digitsOf(entry.numeroProcesso) === digits,
  );
  const id = item && text(item.idProcesso);
  if (!id || !/^[\w-]+$/.test(id)) throw new PublicCourtError('INVALID_RESPONSE');

  const base = `/v1/processos/${id}`;
  const [data, active, passive, others] = await Promise.all([
    read(`${base}/dados`),
    pages(`${base}/poloAtivo`, PARTY_PAGES),
    pages(`${base}/poloPassivo`, PARTY_PAGES),
    pages(`${base}/outrosInteressados`, PARTY_PAGES),
  ]).catch((error) => {
    controller.abort(error);
    throw error;
  });
  if (![active, passive, others].every((list) => list.complete))
    throw new PublicCourtError('INVALID_RESPONSE', 'A coleta das partes atingiu o limite de páginas.');
  // Atravessa todo o instante já conhecido: atos novos podem ter a mesma data/hora na página seguinte.
  const occurrences = new Map<string, number>();
  let knownAt: string | null = null;
  const reachedKnown = (rows: unknown[]) => {
    if (!deps.knownKeys?.size) return false;
    const parsed = parseTjdftMovements(rows, deps, occurrences);
    for (const movement of parsed)
      if (deps.knownKeys.has(movement.key) && (!knownAt || movement.at > knownAt)) knownAt = movement.at;
    return knownAt !== null && parsed.some((movement) => movement.at < knownAt!);
  };
  const movements = await pages(
    `${base}/movimentacoes`,
    Math.max(1, deps.config.maxMovementPages),
    reachedKnown,
  );
  return parseTjdftProcess(
    {
      data,
      active: active.items,
      passive: passive.items,
      others: others.items,
      movements: movements.items,
      movementsComplete: movements.complete,
    },
    digits,
    deps,
  );
}
