import { formatInTimeZone } from 'date-fns-tz';
import { APP_TIMEZONE } from '../../lib/dates';
import { createHash } from 'node:crypto';

import { isValidCnjNumber } from '../../lib/cnj';
import { isDateKey } from '../../lib/dates';
import { isJusbrCursor, lookupImportRow, type LookupRow } from '../../lib/jusbr';
import { parseSearchPage } from './client';
import { JusbrError } from './errors';
import { jusbrGet } from './http';

// Contrato de detalhe anteriormente observado no portal. Não modifica a busca/cadastro BASIC.
type Json = Record<string, unknown>;
const record = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
function text(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return (
    String(value)
      .replace(/\u0000/g, '')
      .replace(/\s+/g, ' ')
      .trim() || null
  );
}
function secrecy(value: unknown): boolean {
  // Valor desconhecido não é presumido público.
  return value !== undefined && value !== null && Number(value) !== 0;
}
export type MonitoredMovement = {
  key: string;
  at: string;
  description: string;
  sequence: number | null;
  code: number | null;
  degree: string | null;
  phase: string;
  tribunal: string | null;
  original: Json;
};
/**
 * `capa`: a linha do processo lida do mesmo detalhe (sem CPF/CNPJ), para a fusão da capa no
 * monitoramento (item 3.4); vazia em páginas antigas do cache.
 */
export type MovementPage = {
  movements: MonitoredMovement[];
  cursor: string | null;
  complete: boolean;
  capa?: LookupRow | null;
};

/** Resposta de outro CNJ, dados malformados ou incompletude não podem virar sucesso silencioso. */
export function parseMovementPage(
  value: unknown,
  digits: string,
  options: { publicOnly?: boolean } = {},
): MovementPage {
  if (!/^\d{20}$/.test(digits) || !isValidCnjNumber(digits)) throw new JusbrError('INVALID');
  const wrapper = record(value) && Array.isArray(value.content) ? value : null;
  const candidates = wrapper ? wrapper.content : Array.isArray(value) ? value : [value];
  if (!Array.isArray(candidates)) throw new JusbrError('INVALID');
  const item = candidates.find(
    (candidate): candidate is Json =>
      record(candidate) && text(candidate.numeroProcesso)?.replace(/\D/g, '') === digits,
  );
  if (!item || secrecy(item.nivelSigilo) || item.sigiloso === true || item.sigilosa === true)
    throw new JusbrError('NOT_FOUND');
  if (
    options.publicOnly &&
    (item.nivelSigilo === undefined || item.nivelSigilo === null || Number(item.nivelSigilo) !== 0)
  )
    throw new JusbrError('NOT_FOUND');
  if (item.tramitacoes !== undefined && !Array.isArray(item.tramitacoes)) throw new JusbrError('INVALID');
  const phases = Array.isArray(item.tramitacoes) ? [...item.tramitacoes] : [];
  if (record(item.tramitacaoAtual)) phases.push(item.tramitacaoAtual);
  if (!phases.length) throw new JusbrError('INVALID');
  const movements = new Map<string, MonitoredMovement>();
  let publicPhase = false;
  for (const phase of phases) {
    if (!record(phase)) throw new JusbrError('INVALID');
    if (secrecy(phase.nivelSigilo) || phase.sigiloso === true || phase.sigilosa === true) continue;
    if (
      options.publicOnly &&
      (phase.nivelSigilo === undefined || phase.nivelSigilo === null || Number(phase.nivelSigilo) !== 0)
    )
      continue;
    publicPhase = true;
    if (!Array.isArray(phase.movimentos)) throw new JusbrError('INVALID');
    const phaseCourt = record(phase.tribunal) ? text(phase.tribunal.sigla) : null;
    const tribunal = phaseCourt ?? text(item.siglaTribunal);
    const degree = record(phase.grau) ? text(phase.grau.sigla) : null;
    const phaseKey = [phaseCourt ?? '', degree ?? '', text(phase.idOrigem) ?? ''].join(':');
    const occurrences = new Map<string, number>();
    for (const original of phase.movimentos) {
      if (!record(original)) throw new JusbrError('INVALID');
      if (secrecy(original.nivelSigilo) || original.sigiloso === true || original.sigilosa === true) continue;
      const rawAt = text(original.dataHora);
      const match = rawAt?.match(
        /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:\d{2})?$/,
      );
      const description = text(original.descricao);
      if (
        !match ||
        !isDateKey(match[1]) ||
        !description ||
        (match[3] && Number(match[3]) > 59) ||
        (match[2] && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(match[2]))
      )
        throw new JusbrError('INVALID');
      const localAt = match[2] ? `${match[1]}T${match[2]}${match[3] ? `:${match[3]}` : ''}` : match[1];
      const explicitOffset = rawAt && /(?:Z|[+-]\d{2}:\d{2})$/.test(rawAt);
      const instant = explicitOffset ? new Date(rawAt!) : null;
      if (instant && !Number.isFinite(instant.getTime())) throw new JusbrError('INVALID');
      const at = instant
        ? formatInTimeZone(instant, APP_TIMEZONE, match[3] ? "yyyy-MM-dd'T'HH:mm:ss" : "yyyy-MM-dd'T'HH:mm")
        : localAt;
      // A identidade antiga usava a data civil recebida e minutos; preserva a chave já gravada.
      const identityAt = match[2] ? `${match[1]}T${match[2]}` : match[1];
      const sequence = text(original.sequencia) === null ? null : Number(original.sequencia);
      if (sequence !== null && (!Number.isSafeInteger(sequence) || sequence < 0))
        throw new JusbrError('INVALID');
      const hash = createHash('sha256').update(description).digest('hex').slice(0, 12);
      const base = `${phaseKey}:${sequence ?? `${identityAt}:${hash}`}`;
      const occurrence = (occurrences.get(base) ?? 0) + 1;
      occurrences.set(base, occurrence);
      const legacyId = occurrence > 1 ? `${base}:${occurrence}` : base;
      const key = `PDPJ:${legacyId}`.slice(0, 300);
      const type = record(original.tipo) ? original.tipo : {};
      const rawCode = text(original.codigo ?? type.codigo);
      const code = rawCode === null ? null : Number(rawCode);
      movements.set(key, {
        key,
        at,
        description,
        sequence,
        code: code !== null && Number.isSafeInteger(code) && code >= 0 ? code : null,
        degree,
        phase: phaseKey,
        tribunal,
        original,
      });
    }
  }
  if (options.publicOnly && !publicPhase) throw new JusbrError('NOT_FOUND');
  const root = wrapper ?? (record(value) ? value : {});
  const rawCursor = root.searchAfter;
  let cursor: string | null = null;
  if (rawCursor !== undefined && rawCursor !== null) {
    if (
      !Array.isArray(rawCursor) ||
      rawCursor.some((part) => typeof part !== 'string' && typeof part !== 'number')
    )
      throw new JusbrError('INVALID');
    if (rawCursor.length) {
      cursor = rawCursor.join(',');
      if (!isJusbrCursor(cursor)) throw new JusbrError('INVALID');
    }
  }
  const partial =
    root.partial === true ||
    root.truncated === true ||
    root.hasNext === true ||
    root.last === false ||
    item.partial === true ||
    item.truncated === true;
  // Capa pela mesma leitura da busca, sem os documentos das partes (vai para o cache compartilhado).
  const row = parseSearchPage({ content: [item] }, { publicOnly: options.publicOnly }).rows[0] ?? null;
  // Nos tetos do schema da linha (`lookupImportRow`): o cache valida a página inteira.
  const capa = row
    ? lookupImportRow({
        ...row,
        parties: row.parties.map((party) => ({ ...party, document: null })),
      })
    : null;
  return {
    movements: [...movements.values()],
    cursor,
    complete: !partial && cursor === null,
    capa,
  };
}

export async function fetchMovementPage(
  digits: string,
  cursor: string | null,
  options: { publicOnly?: boolean } = {},
): Promise<MovementPage> {
  if (!/^\d{20}$/.test(digits) || !isValidCnjNumber(digits) || (cursor !== null && !isJusbrCursor(cursor)))
    throw new JusbrError('INVALID');
  const result = await jusbrGet(`/v2/processos/${digits}`, cursor ? { searchAfter: cursor } : {}, {
    priority: 'LOW',
    waitPause: false,
    requestRefusal: true,
    validateJson: (value) => record(value) || Array.isArray(value),
  });
  return parseMovementPage(result.json, digits, options);
}
