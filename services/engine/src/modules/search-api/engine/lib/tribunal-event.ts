const HAS_UPPER = /\p{Lu}/u;
const HAS_LOWER = /\p{Ll}/u;

/**
 * Projudi: o nome do movimento vem em maiúsculas e o complemento logo depois, na mesma linha
 * ("ATO CUMPRIDO PELA PARTE OU INTERESSADO Renúncia de Prazo de …"). O título é a sequência
 * inicial de palavras sem minúsculas; números e sinais soltos ("-", "1º", ".") só ficam no
 * título entre duas palavras maiúsculas, e um rótulo final ("BNMP:") passa ao complemento.
 * Sem complemento em minúsculas, o texto fica inteiro no título.
 */
export function splitProjudiTitle(text: string): { title: string; rest: string } {
  const value = text.replace(/\s+/g, ' ').trim();
  const tokens = value.split(' ');
  let end = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (HAS_LOWER.test(token)) break;
    if (HAS_UPPER.test(token)) end = index + 1;
  }
  while (end > 1 && /:$/.test(tokens[end - 1])) end -= 1;
  if (end === 0 || end === tokens.length) return { title: value, rest: '' };
  const rest = tokens
    .slice(end)
    .join(' ')
    .replace(/^[\s.,;-]+/, '')
    .trim();
  if (!rest || !HAS_LOWER.test(rest)) return { title: value, rest: '' };
  return { title: tokens.slice(0, end).join(' '), rest };
}

const REFERRED = /Refer\. aos? Eventos?\b/;
const PARTY = /\s+(?=\(\p{Lu}[\p{Lu} .]*? - [^)]*\)(?:\s|$))/gu;

/**
 * eproc: o portal mostra a descrição em várias linhas (referência ao evento, parte intimada,
 * prazo, contagem, Domicílio Judicial Eletrônico). Quebra uma linha nesses rótulos; uma linha
 * já quebrada continua igual.
 */
export function eprocLines(text: string): string[] {
  let value = text
    .replace(/\s+-\s+(?=Refer\. aos? Eventos?\b)/g, '\n')
    .replace(/\s+(?=Refer\. aos? Eventos?\b)/g, '\n');
  // A parte intimada, "(EXECUTADO - UNIÃO)", só depois da referência ao evento.
  if (REFERRED.test(value)) value = value.replace(PARTY, '\n');
  return value
    .replace(/\s+(?=Prazo:\s*\d)/g, '\n')
    .replace(/\s+(?=Data inicial da contagem do prazo:)/g, '\n')
    .replace(/\s+(?=Data final:)/g, '\n')
    .replace(/\s+(?=Domicílio Judicial Eletrônico:)/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}
