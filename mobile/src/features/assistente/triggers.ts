import { normalizeText } from '@/lib/text';
import type { Skill } from './types';

/** "@" ou "/" sendo digitado: o que foi escrito depois dele e onde está no texto. */
export interface Trigger {
  kind: 'mention' | 'skill';
  query: string;
  start: number;
  end: number;
}

// Só no começo ou depois de um espaço: e-mails, datas (12/03) e endereços não abrem a lista. O "@" aceita até cinco
// palavras, para nomes com sobrenome.
const MENTION = /(?:^|\s)@((?:[^\s@]+(?: [^\s@]+){0,4} ?)?)$/u;
const SKILL = /(?:^|\s)\/([\p{L}\p{N}-]{0,30})$/u;

/** O que está sendo digitado logo antes do cursor. */
export function triggerAt(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const mention = MENTION.exec(before);
  const found = mention ?? SKILL.exec(before);
  if (!found) return null;
  const [, query] = found;
  return { kind: mention ? 'mention' : 'skill', query, start: caret - query.length - 1, end: caret };
}

/** Tira do texto o "@busca" ou o "/busca", que virou um selo, sem deixar dois espaços seguidos. */
export function withoutTrigger(text: string, { start, end }: Trigger): string {
  const after = text.slice(end);
  const joins = start > 0 && /\s/.test(text[start - 1]) && /^\s/.test(after);
  return text.slice(0, joins ? start - 1 : start) + after;
}

export const DEEP = {
  label: 'Análise profunda',
  description: 'Resposta mais cuidadosa, para casos que pedem análise detalhada.',
};

/** Habilidades que combinam com o que foi digitado, no nome ou na descrição, sem diferença de acento. */
export function matchSkills(skills: Skill[], query: string): { deep: boolean; skills: Skill[] } {
  const wanted = normalizeText(query);
  if (!wanted) return { deep: true, skills };
  return {
    deep: normalizeText(`analisar ${DEEP.label}`).includes(wanted),
    skills: skills.filter((skill) =>
      normalizeText(`${skill.id} ${skill.label} ${skill.description}`).includes(wanted),
    ),
  };
}
