/**
 * Regras das menções no texto do comentário. No campo do celular a menção é texto comum ("@Nome"); a posição de cada uma
 * diz quem será avisado. Como no web, ela vale inteira: apagar um pedaço tira a menção toda, e escrever no meio dela a
 * transforma em texto comum.
 */

export interface Mention {
  id: string;
  name: string;
  /** Posição do "@" no texto. */
  start: number;
}

/** Comentário em digitação. */
export interface Draft {
  text: string;
  mentions: Mention[];
  /** Posição do cursor. */
  caret: number;
}

export const EMPTY_DRAFT: Draft = { text: '', mentions: [], caret: 0 };

const tokenOf = (mention: Mention) => `@${mention.name}`;
const endOf = (mention: Mention) => mention.start + tokenOf(mention).length;

/** O rascunho depois de uma edição no campo: só o texto novo é conhecido, e a parte trocada sai da comparação. */
export function editDraft({ text, mentions }: Draft, next: string): Draft {
  const shortest = Math.min(text.length, next.length);
  let start = 0;
  while (start < shortest && text[start] === next[start]) start++;
  let same = 0;
  while (same < shortest - start && text[text.length - 1 - same] === next[next.length - 1 - same]) same++;
  const end = text.length - same;
  const shift = next.length - text.length;

  const kept: Mention[] = [];
  const touched: Mention[] = [];
  for (const mention of mentions) {
    if (endOf(mention) <= start) kept.push(mention);
    else if (mention.start >= end) kept.push({ ...mention, start: mention.start + shift });
    else {
      // Letras repetidas em volta deixam a comparação em dúvida: a menção vale onde continua inteira.
      const place = [mention.start, mention.start + shift].find(
        (position) => position >= 0 && next.startsWith(tokenOf(mention), position),
      );
      if (place === undefined) touched.push(mention);
      else kept.push({ ...mention, start: place });
    }
  }
  const caret = next.length - same;
  if (!touched.length || caret > start) return { text: next, mentions: kept, caret };

  // Só apagou: o que sobrou das menções atingidas sai junto.
  const from = Math.min(start, ...touched.map((mention) => mention.start));
  const to = Math.max(end, ...touched.map(endOf));
  return {
    text: text.slice(0, from) + text.slice(to),
    mentions: mentions
      .filter((mention) => !touched.includes(mention))
      .map((mention) => (mention.start >= to ? { ...mention, start: mention.start - (to - from) } : mention)),
    caret: from,
  };
}

/** Nome em digitação depois de um "@" até o cursor; `null` fora de uma menção. */
export function mentionAt({ text, mentions, caret }: Draft): { start: number; term: string } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf('@');
  if (start < 0 || (start > 0 && !/[\s([{]/.test(before[start - 1]))) return null;
  if (mentions.some((mention) => mention.start === start)) return null;
  const term = before.slice(start + 1);
  // "@" solto ("2 @ 10%"), pontuação e outra linha encerram a procura.
  return term.length <= 60 && !/^\s|[\n,;:!?()[\]{}"/\\]/.test(term) ? { start, term } : null;
}

/** Escreve o "@" onde está o cursor, separado da palavra anterior. */
export function startMention(draft: Draft): Draft {
  const before = draft.text.slice(0, draft.caret);
  const added = !before || /[\s([{]$/.test(before) ? '@' : ' @';
  return editDraft(draft, before + added + draft.text.slice(draft.caret));
}

/** Troca o que foi digitado depois do "@" pela pessoa escolhida, com um espaço depois do nome. */
export function insertMention(
  { text, mentions }: Draft,
  { start, term }: { start: number; term: string },
  person: { id: string; name: string },
): Draft {
  const end = start + 1 + term.length;
  const added = `@${person.name} `;
  const shift = added.length - (end - start);
  return {
    text: text.slice(0, start) + added + text.slice(end),
    mentions: [
      ...mentions.map((mention) =>
        mention.start >= end ? { ...mention, start: mention.start + shift } : mention,
      ),
      { ...person, start },
    ],
    caret: start + added.length,
  };
}

/** Quem será avisado, sem repetir. */
export const mentionedIds = ({ mentions }: Draft) => [...new Set(mentions.map((mention) => mention.id))];
