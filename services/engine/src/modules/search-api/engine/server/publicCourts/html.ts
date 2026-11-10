/**
 * Leitura das páginas públicas dos tribunais (eproc e e-SAJ) sem dependência externa: os portais
 * geram HTML estável por `id` e tabelas simples, e a resposta já foi limitada em tamanho
 * (`session.ts`). As funções só extraem texto: nada da página é executado nem repassado às telas
 * como HTML.
 */

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ordm: 'º',
  ordf: 'ª',
  deg: '°',
  sect: '§',
  middot: '·',
  ndash: '–',
  mdash: '—',
  laquo: '«',
  raquo: '»',
  aacute: 'á',
  Aacute: 'Á',
  agrave: 'à',
  Agrave: 'À',
  acirc: 'â',
  Acirc: 'Â',
  atilde: 'ã',
  Atilde: 'Ã',
  auml: 'ä',
  eacute: 'é',
  Eacute: 'É',
  egrave: 'è',
  ecirc: 'ê',
  Ecirc: 'Ê',
  iacute: 'í',
  Iacute: 'Í',
  icirc: 'î',
  oacute: 'ó',
  Oacute: 'Ó',
  ocirc: 'ô',
  Ocirc: 'Ô',
  otilde: 'õ',
  Otilde: 'Õ',
  ouml: 'ö',
  uacute: 'ú',
  Uacute: 'Ú',
  ucirc: 'û',
  uuml: 'ü',
  Uuml: 'Ü',
  ccedil: 'ç',
  Ccedil: 'Ç',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
};

/** Entidades HTML → texto (nomeadas comuns, decimais e hexadecimais). */
export function decodeEntities(value: string): string {
  // `&nbsp` sem ponto e vírgula (aceito pelos navegadores): o eproc do TJPR numera os eventos assim
  // (`22&nbsp`), e o número do evento deixava de ser reconhecido.
  return value.replace(/&nbsp(?![a-z0-9;])/gi, '\u00a0').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity] ?? match;
  });
}

/**
 * Conteúdo de uma tag sem sair dela num `>` entre aspas: o eproc põe HTML dentro de atributos
 * (`onmouseover="infraTooltipMostrar('<div>Fone…</div>')"`).
 */
const TAG_BODY = `(?:"[^"]*"|'[^']*'|[^'">])*`;
const ANY_TAG = new RegExp(`<${TAG_BODY}>`, 'g');

/** HTML de um trecho → texto de uma linha (quebras `<br>` viram espaço). */
export function htmlText(value: string): string {
  return decodeEntities(
    value
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(ANY_TAG, ' '),
  )
    .replace(/\u0000/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** HTML → linhas de texto (cada `<br>` ou bloco vira uma linha; linhas vazias saem). */
export function htmlLines(value: string): string[] {
  return decodeEntities(
    value
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|dd|dt|span)>/gi, '\n')
      .replace(ANY_TAG, ' '),
  )
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Atributo de uma tag (`<input name="x" value="y">`), com as entidades decodificadas. */
export function attribute(tag: string, name: string): string | null {
  const match = tag.match(
    new RegExp(`\\s${escapeRegex(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'),
  );
  if (!match) return null;
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? '');
}

/**
 * Conteúdo (HTML interno) do elemento com o `id` informado, contando os aninhamentos da mesma tag.
 * `null` quando o id não existe.
 */
export function elementById(html: string, id: string): string | null {
  const tags = new RegExp(`<([a-z][a-z0-9]*)\\b(${TAG_BODY})>`, 'gi');
  let open: RegExpExecArray | null = null;
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    if (attribute(` ${match[2]}>`, 'id') === id) {
      open = match;
      break;
    }
  }
  if (!open) return null;
  const tag = open[1].toLowerCase();
  const start = open.index + open[0].length;
  if (/\/>$/.test(open[0]) || VOID_TAGS.has(tag)) return '';
  const pattern = new RegExp(`<(/?)${tag}\\b${TAG_BODY}>`, 'gi');
  pattern.lastIndex = start;
  let depth = 1;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    if (/\/>$/.test(match[0])) continue;
    depth += match[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, match.index);
  }
  return html.slice(start);
}

const VOID_TAGS = new Set(['input', 'img', 'br', 'hr', 'meta', 'link']);

/** Texto do elemento com o `id` informado (`null` sem o elemento ou vazio). */
export function textById(html: string, id: string): string | null {
  const inner = elementById(html, id);
  if (inner === null) return null;
  return htmlText(inner) || null;
}

/** Linhas (`<tr>`) de um trecho de tabela, cada uma com o HTML interno das células. */
export function tableRows(html: string): { attrs: string; cells: string[] }[] {
  const rows: { attrs: string; cells: string[] }[] = [];
  const rowPattern = /<tr\b([^>]*)>([\s\S]*?)(?=<tr\b|<\/table>|<\/tbody>|$)/gi;
  for (let row = rowPattern.exec(html); row; row = rowPattern.exec(html)) {
    const cells: string[] = [];
    const cellPattern = /<t([dh])\b[^>]*>([\s\S]*?)(?=<t[dh]\b|<\/tr>|$)/gi;
    for (let cell = cellPattern.exec(row[2]); cell; cell = cellPattern.exec(row[2]))
      cells.push(cell[2].replace(/<\/t[dh]>\s*$/i, ''));
    rows.push({ attrs: row[1], cells });
  }
  return rows;
}

/** Tags `<input>` de um trecho (ex.: o formulário de busca). */
export function inputTags(html: string): string[] {
  return html.match(/<input\b[^>]*>/gi) ?? [];
}

/** Data "dd/mm/aaaa[ hh:mm[:ss]]" (com "às" opcional) → "aaaa-mm-dd[Thh:mm]"; outro formato, `null`. `seconds` preserva a precisão do andamento. */
export function brDateTime(
  value: string | null | undefined,
  options: { seconds?: boolean } = {},
): string | null {
  const match = value?.match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s*(?:às|as|-)?\s*(\d{2}):(\d{2})(?::(\d{2}))?)?/i);
  if (!match) return null;
  const [, day, month, year, hour, minute, second] = match;
  const dayNumber = Number(day);
  const monthNumber = Number(month);
  if (monthNumber < 1 || monthNumber > 12 || dayNumber < 1 || dayNumber > 31) return null;
  const date = `${year}-${month}-${day}`;
  if (hour === undefined || minute === undefined) return date;
  if (Number(hour) > 23 || Number(minute) > 59) return date;
  return `${date}T${hour}:${minute}${options.seconds && second !== undefined && Number(second) < 60 ? `:${second}` : ''}`;
}

/** Valor em reais ("R$ 1.234,56" ou "814,41") → número; outro formato, `null`. `seconds` preserva a precisão do andamento. */
export function brMoney(value: string | null | undefined): number | null {
  const match = value?.replace(/\s/g, '').match(/-?[\d.]+(?:,\d{1,2})?/);
  if (!match) return null;
  const parsed = Number(match[0].replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}
