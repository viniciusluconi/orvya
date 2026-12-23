import type { BadgeTone } from '@/components/Badge';
import { combineDateTime, date, splitDateTime } from '@/lib/format';
import { htmlToLines, parseHtml, type HtmlNode } from '@/lib/html';
import type { Movement } from './types';

export interface ParsedMovement {
  /** Nome do movimento: a primeira linha, quando vem em negrito. */
  title: string;
  /** Complemento, com as linhas do tribunal. */
  body: string;
  /** Quem movimentou, da última linha do texto. */
  by: string | null;
}

const textOf = (node: HtmlNode): string =>
  node.type === 'text' ? node.text : node.children.map(textOf).join('');

function firstStrong(nodes: HtmlNode[]): string {
  for (const node of nodes) {
    if (node.type === 'text') continue;
    const text = node.tag === 'strong' ? textOf(node) : firstStrong(node.children);
    if (text) return text.replace(/\s+/g, ' ').trim();
  }
  return '';
}

/** Separa o andamento como os tribunais mostram: nome do movimento, complemento e a linha final "Movimentado por". */
export function parseMovement(html: string): ParsedMovement {
  const lines = htmlToLines(html);
  const by = /^movimentado por:\s*(.+)$/i.exec(lines.at(-1) ?? '')?.[1].trim() ?? null;
  if (by) lines.pop();
  const strong = firstStrong(parseHtml(html));
  const titled = !!strong && lines[0] === strong;
  return { title: titled ? lines[0] : '', body: (titled ? lines.slice(1) : lines).join('\n'), by };
}

/** Tipo do movimento, por regra fixa sobre o nome dele; o complemento não entra na conta. A primeira regra que serve vale. */
const KINDS: { label: string; tone: BadgeTone; test: RegExp; skip?: RegExp }[] = [
  { label: 'Audiência', tone: 'neutral', test: /AUDIENCIA/ },
  { label: 'Intimação', tone: 'warning', test: /INTIMA|CITACAO|CITAD|NOTIFICA/ },
  { label: 'Prazo', tone: 'warning', test: /PRAZO/ },
  {
    label: 'Decisão',
    tone: 'info',
    test: /SENTENCA|DECISAO|DESPACHO|ACORDAO|JULGAD|LIMINAR|TUTELA|HOMOLOG/,
    // "Conclusos para despacho", "remetidos para sentença": os autos só foram ao juiz.
    skip: /CONCLUS|REMETID|REMESSA|AGUARD/,
  },
];

export function movementKind(title: string) {
  const name = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  return KINDS.find((kind) => kind.test.test(name) && !kind.skip?.test(name)) ?? null;
}

/** Quem movimentou: nos do tribunal, o nome que veio no texto; nos do escritório, o responsável ou quem registrou. */
export const movementAuthor = (
  movement: Pick<Movement, 'source' | 'responsibleName' | 'createdByName'>,
  parsed: ParsedMovement,
) => (movement.source === 'AUTOMATIC' ? parsed.by : (movement.responsibleName ?? movement.createdByName));

const THREE_HOURS = 3 * 3_600_000;

export interface Clock {
  /** Data pura ('AAAA-MM-DD'). */
  date: string;
  /** 'HH:mm'; vazio quando o andamento só tem data. */
  time: string | null;
}

/**
 * Um momento no relógio de Brasília (UTC-3), em que o servidor grava os andamentos, seja qual for o fuso da pessoa. Data sem
 * horário informado é gravada à meia-noite.
 */
export function storedClock(instant: string): Clock {
  const local = new Date(Date.parse(instant) - THREE_HOURS).toISOString();
  const time = local.slice(11, 16);
  return { date: local.slice(0, 10), time: time === '00:00' ? null : time };
}

/** Data e hora do andamento no fuso da pessoa. Sem horário, vale o dia gravado: convertido, ele poderia mudar. */
export function movementClock(occurredAt: string): Clock {
  const stored = storedClock(occurredAt);
  return stored.time ? splitDateTime(occurredAt) : stored;
}

/** O que a pessoa escolheu, no relógio do servidor. */
export const toStoredClock = ({ date: day, time }: Clock): Clock =>
  time ? storedClock(combineDateTime(day, time)) : { date: day, time: null };

/** "10/12/2026 · 14:30", ou só o dia quando não há horário. */
export function movementWhen(occurredAt: string): string {
  const clock = movementClock(occurredAt);
  return [date(clock.date), clock.time].filter(Boolean).join(' · ');
}
