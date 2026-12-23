import { Injectable } from '@nestjs/common';
import { onlyDigits } from '@orvya/shared';

/**
 * Provedor de publicações (doc 04 Parte C / doc 01 §8): captura em diários oficiais (DJEN).
 * O MVP não captura automaticamente — `ManualPublicationProvider` só aceita importação (CSV/JSON). Um fornecedor real
 * implementa `fetchNew` e é registrado no lugar do manual via token `PUBLICATION_PROVIDER`.
 */
export interface RawPublication {
  publishedAt: Date;
  journal: string | null;
  content: string;
  cnjNumber: string | null;
  /** Tipo da comunicação no DJEN ("Intimação", "Citação", "Edital"…); separa as abas Intimação e Publicação da lista. */
  communicationType?: string | null;
  /** Órgão que expediu a comunicação (vara, câmara, gabinete). */
  courtUnit?: string | null;
  /** Endereço do documento oficial: o caminho para ler a comunicação publicada sem o texto. */
  sourceUrl?: string | null;
  externalId?: string | null;
}

/** Comunicação cancelada na fonte: não é capturada, só marca a que já tinha sido. */
export interface CanceledPublication {
  externalId: string;
  canceledAt: Date | null;
  reason: string | null;
}

/** O que a leitura encontra além das publicações. */
export interface CaptureHooks {
  onCanceled?: (items: CanceledPublication[]) => void;
  /** Comunicações que o provedor não conseguiu ler, por chave estável (a mesma em toda releitura). */
  onUnreadable?: (keys: string[]) => void;
}

export interface PublicationSearchRef {
  personKind?: string;
  id: string;
  kind: string;
  name: string;
  oabNumber: string | null;
  oabUf: string | null;
  scope: string;
  states: string[];
}

export interface PublicationProvider {
  readonly name: string;
  /** Captura automática habilitada? (false = somente importação manual). */
  readonly automatic: boolean;
  fetchNew(search: PublicationSearchRef, since: Date | null, hooks?: CaptureHooks): Promise<RawPublication[]>;
}

export const PUBLICATION_PROVIDER = 'PUBLICATION_PROVIDER';

@Injectable()
export class ManualPublicationProvider implements PublicationProvider {
  readonly name = 'manual';
  readonly automatic = false;
  async fetchNew(): Promise<RawPublication[]> {
    return [];
  }
}

// ---------------------------------------------------------------- importação CSV

/** Parser CSV mínimo (RFC 4180): separador detectado (`;` ou `,`), aspas duplas e quebras de linha dentro de campos. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cur);
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  row.push(cur);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const COLS: Record<string, string[]> = {
  publishedAt: ['data', 'date', 'publishedat', 'data de publicacao', 'data publicacao', 'disponibilizacao'],
  journal: ['diario', 'journal', 'jornal', 'fonte', 'orgao'],
  content: ['conteudo', 'content', 'texto', 'publicacao', 'teor'],
  cnjNumber: ['cnj', 'numero', 'numero cnj', 'processo', 'cnjnumber', 'numero do processo'],
};

/** Converte linhas CSV (com cabeçalho) em itens de importação. Sem cabeçalho reconhecido: ordem data;diário;conteúdo;CNJ. */
export function csvToItems(text: string): { publishedAt: string; journal: string | null; content: string; cnjNumber: string | null }[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const header = rows[0].map(norm);
  const idx: Record<string, number> = {};
  for (const [key, names] of Object.entries(COLS)) idx[key] = header.findIndex((h) => names.includes(h));
  const hasHeader = idx.content >= 0 || idx.publishedAt >= 0;
  const order = hasHeader ? idx : { publishedAt: 0, journal: 1, content: 2, cnjNumber: 3 };
  return rows.slice(hasHeader ? 1 : 0).map((r) => ({
    publishedAt: (r[order.publishedAt] ?? '').trim(),
    journal: order.journal >= 0 ? (r[order.journal] ?? '').trim() || null : null,
    content: (r[order.content] ?? '').trim(),
    cnjNumber: order.cnjNumber >= 0 ? onlyDigits(r[order.cnjNumber] ?? '') || null : null,
  }));
}

/** "DD/MM/AAAA" | "AAAA-MM-DD" | ISO → instante (datas puras às 12h de Brasília). */
export function parsePubDate(v: string): Date | null {
  const s = v.trim();
  let m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (m) return new Date(`${m[3]}-${m[2]}-${m[1]}T12:00:00-03:00`);
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return new Date(`${s}T12:00:00-03:00`);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}
