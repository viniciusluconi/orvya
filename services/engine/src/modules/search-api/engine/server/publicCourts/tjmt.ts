import { createHash } from 'node:crypto';
import { formatCnjNumber } from '../../lib/cnj';
import { CourtSession } from './session';
import { PUBLIC_SEALED_MESSAGE, PublicCourtError, unreadableReason, type PublicProcess, type PublicParty } from './types';
import type { ConnectorDeps } from './connectors';
import { publicCourtDate } from './dates';

type Json = Record<string, unknown>;
const record = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
const name = (value: unknown) => (record(value) ? text(value.nome ?? value.descricao) : text(value));
/** API anônima usada pelo frontend oficial do TJMT (13/10/2026); sem endpoints autenticados. */
export function parseTjmtDetail(value: unknown, digits: string): PublicProcess {
  if (!record(value)) throw new PublicCourtError('INVALID_RESPONSE');
  if (value.segredoJustica === true || value.segredo === true)
    throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
  if (String(value.numeroUnico ?? '').replace(/\D/g, '') !== digits || !record(value.classe))
    throw new PublicCourtError('INVALID_RESPONSE');
  if (!Array.isArray(value.eventos) || !Array.isArray(value.partes))
    throw new PublicCourtError('INVALID_RESPONSE');
  const parties: PublicParty[] = value.partes.flatMap((item) => {
    if (!record(item) || item.sigilosa === true || !text(item.nome)) return [];
    const pole =
      item.idTipoParticipacaoProcessual === 'A'
        ? 'ACTIVE'
        : item.idTipoParticipacaoProcessual === 'P'
          ? 'PASSIVE'
          : 'THIRD';
    return [
      {
        name: String(item.nome),
        pole,
        kind: null,
        role: null,
        document: null,
        documentPrefix: null,
        lawyers: Array.isArray(item.advogados)
          ? item.advogados.flatMap((lawyer) =>
              record(lawyer) && text(lawyer.nome)
                ? [{ name: String(lawyer.nome), oab: text(lawyer.oab) }]
                : [],
            )
          : [],
      },
    ];
  });
  const occurrences = new Map<string, number>();
  let unreadable = 0;
  const movements = value.eventos.flatMap((item) => {
    if (!record(item)) throw new PublicCourtError('INVALID_RESPONSE');
    if (item.sigiloso === true) return [];
    const occurredAt = publicCourtDate(item.data, 'TJMT');
    const description = text(item.tipo);
    const detail = text(item.descricao);
    if (!occurredAt || !description) {
      unreadable++;
      return [];
    }
    const base = `${occurredAt}:${createHash('sha256')
      .update(`${description}\u0000${detail ?? ''}`)
      .digest('hex')
      .slice(0, 16)}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    return [{ key: `TJMT:PJE:${base}:${occurrence}`, at: occurredAt, description, detail, sequence: null }];
  });
  const partialReason = unreadableReason(movements.length, unreadable);
  const subjects = Array.isArray(value.assuntos)
    ? value.assuntos.flatMap((item) =>
        record(item) && name(item) ? [{ name: name(item)!, path: [], main: item.principal === true }] : [],
      )
    : [];
  return {
    court: 'TJMT',
    system: 'PJE',
    number: formatCnjNumber(digits),
    digits,
    filedAt: publicCourtDate(value.dataDistribuicao, 'TJMT'),
    status: value.arquivado === true ? 'Arquivado' : null,
    division: name(value.orgaoJulgador),
    // Magistrado quando a API o informar (item 2.2); o contrato observado em 13/10/2026 não o trazia.
    judge: name(value.magistrado ?? value.juiz ?? null),
    classe: name(value.classe),
    classCode: typeof value.classe.codigo === 'number' ? value.classe.codigo : null,
    subjects,
    parties,
    claimAmount: typeof value.valorCausa === 'number' && value.valorCausa >= 0 ? value.valorCausa : null,
    movements,
    movementsComplete:
      !partialReason && value.partial !== true && value.truncated !== true && value.hasNext !== true,
    partialReason,
  };
}

/**
 * A busca pelo número devolve todas as instâncias do número (17/10/2026: a apelação, com
 * `idGrauJurisdicao` 2 e "TJMT - 2º Grau", e o processo do 1º grau). Cada perfil lê a sua: o de 1º
 * grau, o item sem o grau 2; o de 2º grau (`appellate`), o item do grau 2. Antes, o primeiro item
 * do número era lido, e a apelação podia passar pelo 1º grau.
 */
export async function runTjmt(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const appeal = deps.definition?.grade === 'G2';
  const root = (deps.definition?.baseUrl ?? 'https://hellsgate.tjmt.jus.br/consultaprocessual').replace(
    /\/+$/,
    '',
  );
  const session = new CourtSession(root, { fetch: deps.fetch, signal: deps.signal });
  async function read(url: URL) {
    const page = await session.get(url, { Accept: 'application/json' });
    try {
      return JSON.parse(page.text) as unknown;
    } catch {
      throw new PublicCourtError('INVALID_RESPONSE');
    }
  }
  const search = new URL(`${root}/ProcessosJudiciais/v2`);
  search.searchParams.set('Skip', '0');
  search.searchParams.set('Take', '20');
  search.searchParams.set('numeroUnico', digits);
  const page = await read(search);
  if (!record(page) || !Number.isSafeInteger(page.totalRegistros))
    throw new PublicCourtError('INVALID_RESPONSE');
  if (page.totalRegistros === 0) throw new PublicCourtError('NOT_FOUND');
  if (!Array.isArray(page.itens)) throw new PublicCourtError('INVALID_RESPONSE');
  const own = page.itens.filter(
    (item): item is Json => record(item) && String(item.numeroUnico ?? '').replace(/\D/g, '') === digits,
  );
  if (!own.length) throw new PublicCourtError('INVALID_RESPONSE');
  const item = own.find((entry) => (Number(entry.idGrauJurisdicao) === 2) === appeal);
  // O número existe só na outra instância.
  if (!item) throw new PublicCourtError('NOT_FOUND');
  if (item.segredoJustica === true) throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
  if (!text(item.codigoProcessoStr)) throw new PublicCourtError('INVALID_RESPONSE');
  const detail = new URL(
    `${root}/ProcessosJudiciais/${digits}/${encodeURIComponent(String(item.codigoProcessoStr))}`,
  );
  return parseTjmtDetail(await read(detail), digits);
}
