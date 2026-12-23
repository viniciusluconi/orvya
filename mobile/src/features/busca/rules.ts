import { INSTANCE_LABEL, parseMatterRecordNumber } from '@orvya/shared';
import { normalizeText } from '@/lib/text';
import { TYPES, type SearchResult, type SearchType } from './types';

/** O servidor pesquisa a partir de 2 letras; com menos, só o número da ficha do processo. */
export const canSearch = (term: string) => term.length >= 2 || parseMatterRecordNumber(term) !== null;

/** Quantos resultados de cada tipo aparecem antes de "Ver todos". */
const GROUP_SIZE = 5;

export interface ResultGroup {
  key: SearchType;
  title: string;
  data: SearchResult[];
  more: boolean;
}

/** Resultados por tipo, na ordem das abas. */
export const groupResults = (results: SearchResult[]): ResultGroup[] =>
  TYPES.map(({ value, group }) => {
    const found = results.filter(({ type }) => type === value);
    return {
      key: value,
      title: group,
      data: found.slice(0, GROUP_SIZE),
      more: found.length > GROUP_SIZE,
    };
  }).filter(({ data }) => data.length > 0);

/** O recurso sem número traz o código da instância no lugar dele. */
export const subtitleOf = ({ subtitle }: SearchResult) =>
  subtitle ? ((INSTANCE_LABEL as Record<string, string>)[subtitle] ?? subtitle) : null;

/** O texto em pedaços, com os iguais ao que foi digitado marcados. Acentos e maiúsculas não fazem diferença. */
export function highlight(text: string, term: string): { text: string; match: boolean }[] {
  const wanted = normalizeText(term);
  if (!wanted) return [{ text, match: false }];
  const letters = [...text.normalize('NFC')];
  // Uma posição por letra: a que não vira uma letra simples entra como está, para os índices continuarem valendo.
  const plain = letters
    .map((letter) => {
      const simple = normalizeText(letter);
      return simple.length === 1 ? simple : letter.length === 1 ? letter : '\uFFFC';
    })
    .join('');
  const parts: { text: string; match: boolean }[] = [];
  const push = (from: number, to: number, match: boolean) => {
    if (to > from) parts.push({ text: letters.slice(from, to).join(''), match });
  };
  let from = 0;
  for (let at = plain.indexOf(wanted); at >= 0; at = plain.indexOf(wanted, from)) {
    push(from, at, false);
    push(at, at + wanted.length, true);
    from = at + wanted.length;
  }
  push(from, letters.length, false);
  return parts;
}
