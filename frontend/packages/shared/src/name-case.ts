/**
 * Caixa dos nomes: a primeira letra de cada palavra maiúscula e as partículas ("de", "da", "dos", "e", "a", "por"...)
 * minúsculas. Só troca a caixa das letras: espaços, pontuação e acentos ficam como estão, e aplicar de novo não muda nada.
 *
 * Espelho da função `name_case` do banco (backend/database/migrations/2026_11_12_310000_name_case_accents.php), que normaliza
 * toda gravação de nomes de contatos, usuários e do juízo e da classificação dos processos. Aqui serve para exibir
 * dados que ainda não foram gravados, como os resultados de buscas nos tribunais.
 *
 * - Texto todo em maiúsculas (padrão dos tribunais) vira "Primeira Letra"; palavras em minúsculas também, e as
 *   maiúsculas com acento minúsculo dos tribunais (MONITóRIA, CíVEL). Em texto já escrito com caixa mista, ficam as siglas
 *   digitadas de até 4 letras (BTG, OAB) e as grafias próprias (McDonald's, iFood); LTDA vira Ltda.
 * - Sempre maiúsculas: iniciais (M. E.), siglas conhecidas (ME, EPP, INSS, OAB...), algarismos romanos (II, XV) e a UF
 *   depois de "/" ou "-" (Cascavel/PR). Palavras junto de números ficam como estão (1ª, TRT9, BR-277, 12-A).
 */

const LETTERS = 'A-Za-zÀ-ÖØ-öø-ɏ';
const ANY_LETTER = new RegExp(`[${LETTERS}]`, 'u');
const CHUNKS = new RegExp(`[${LETTERS}]+|[^${LETTERS}]+`, 'gu');
const WORD = new RegExp(`^[${LETTERS}]`, 'u');

const PARTICLES = new Set([
  'a',
  'à',
  'ao',
  'aos',
  'após',
  'as',
  'às',
  'até',
  'com',
  'contra',
  'da',
  'das',
  'de',
  'del',
  'della',
  'di',
  'do',
  'dos',
  'du',
  'e',
  'em',
  'entre',
  'na',
  'nas',
  'no',
  'nos',
  'num',
  'numa',
  'o',
  'os',
  'ou',
  'para',
  'pela',
  'pelas',
  'pelo',
  'pelos',
  'perante',
  'por',
  'sem',
  'sob',
  'sobre',
  'van',
  'von',
  'x',
  'y',
]);
// Letras soltas que também são partícula: em texto de caixa mista, maiúscula digitada é inicial ou rótulo (Cliente A).
const SOFT = new Set(['a', 'o', 'x', 'y']);
// Sempre "Primeira Letra", mesmo digitadas em maiúsculas no meio de texto misto.
const FORCE_TITLE = new Set(['LTDA', 'CIA']);
const ACRONYMS = new Set([
  'ME',
  'EPP',
  'MEI',
  'EIRELI',
  'SA',
  'INSS',
  'OAB',
  'CPF',
  'CNPJ',
  'CEP',
  'CNH',
  'CTPS',
  'RG',
  'FGTS',
  'PIS',
  'PASEP',
  'SUS',
  'IPTU',
  'IPVA',
  'ICMS',
  'ISS',
  'ISSQN',
  'IRPF',
  'IRPJ',
  'CSLL',
  'COFINS',
  'DPVAT',
  'DETRAN',
  'DNIT',
  'IBAMA',
  'INCRA',
  'FUNAI',
  'ANATEL',
  'ANEEL',
  'ANVISA',
  'ANAC',
  'ANTT',
  'BACEN',
  'BNDES',
  'CEF',
  'CEJUSC',
  'JEC',
  'JECC',
  'JEF',
  'JECRIM',
  'STF',
  'STJ',
  'TST',
  'TSE',
  'STM',
  'TRF',
  'TRT',
  'TRE',
  'TJ',
  'MP',
  'MPF',
  'MPT',
  'MPE',
  'DPU',
  'DPE',
  'PGFN',
  'PGE',
  'PGM',
  'AGU',
  'SEFAZ',
  'PROCON',
  'SPC',
  'SESI',
  'SENAI',
  'SESC',
  'SENAC',
  'SEBRAE',
  'CREA',
  'CRM',
  'CRO',
  'CRC',
  'EUA',
  'ONG',
  'IRRF',
]);
const ROMANS = new Set([
  'II',
  'III',
  'IV',
  'VI',
  'VII',
  'VIII',
  'IX',
  'XI',
  'XII',
  'XIII',
  'XIV',
  'XV',
  'XVI',
  'XVII',
  'XVIII',
  'XIX',
  'XX',
  'XXI',
  'XXII',
  'XXIII',
  'XXIV',
  'XXV',
]);
const UFS = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
];
const UF_SET = new Set(UFS);
const OFFICE_WITH_UF = new RegExp(`^(TJ|TRE|MP|DPE|PGE|SEFAZ|DETRAN)(${UFS.join('|')})$`);

const lower = (text: string) => text.toLocaleLowerCase('pt-BR');
const upper = (text: string) => text.toLocaleUpperCase('pt-BR');
const codeBefore = (chunk: string) => /[0-9][-./]?$/.test(chunk);
const codeAfter = (chunk: string) => /^[-./]?[0-9]/.test(chunk);

/** Aplica a caixa dos nomes; `null`, `undefined` e texto sem letras voltam como vieram. */
export function formatNameCase<T extends string | null | undefined>(value: T): T {
  if (!value || !ANY_LETTER.test(value)) return value;
  const parts = value.match(CHUNKS) ?? [];
  const total = parts.length;

  // Texto "gritado": mais da metade das palavras (2+ letras, sem partículas e longe de números) em maiúsculas.
  let significant = 0;
  let shouting = 0;
  parts.forEach((word, i) => {
    if (
      !WORD.test(word) ||
      word.length < 2 ||
      PARTICLES.has(lower(word)) ||
      (i > 0 && codeBefore(parts[i - 1])) ||
      (i < total - 1 && codeAfter(parts[i + 1]))
    )
      return;
    significant++;
    if (word === upper(word) || (/[A-Z]/.test(word) && !/[a-z]/.test(word))) shouting++;
  });
  const caps = shouting * 2 > significant;
  const lastWord = WORD.test(parts[total - 1]) ? total - 1 : total - 2;

  return parts
    .map((word, i) => {
      if (!WORD.test(word)) return word;
      const prev = i > 0 ? parts[i - 1] : '';
      const next = i < total - 1 ? parts[i + 1] : '';
      const low = lower(word);
      const up = upper(word);
      const plain = word === up || word === low;
      // Maiúsculas com a letra acentuada minúscula, defeito comum nos dados dos tribunais (MONITóRIA, CíVEL).
      const broken = /[A-Z]/.test(word) && !/[a-z]/.test(word) && word !== up;
      // Início de trecho: começo do texto, depois de ( [ / ; : | ou de travessão com espaço, e depois do "x" das partes.
      const starts =
        i === 0 ||
        (i === 1 && /^[\s\p{P}\p{S}]*$/u.test(prev)) ||
        /[(\[/;:|]$/.test(prev.trimEnd()) ||
        /\s[-–—]\s*$/.test(prev) ||
        (i > 1 && lower(parts[i - 2]) === 'x' && /^\s+$/.test(prev) && (i === 2 || /\s$/.test(parts[i - 3])));
      // Códigos: 1ª, TRT9, BR-277, 12-A.
      if (codeBefore(prev) || codeAfter(next)) return word;
      // "'s" de Bob's, McDonald's.
      if (word.length === 1 && /['’]$/.test(prev)) return low;
      // Inicial abreviada (M. E. de Cristo), mesmo quando a letra também é partícula.
      if (word.length === 1 && next.startsWith('.')) return up;
      // Partícula no meio do texto fica minúscula; no início de um trecho, com a primeira maiúscula. A última palavra não é
      // partícula (Empresa X).
      if (PARTICLES.has(low) && (starts || i < lastWord) && (word === low || caps || !SOFT.has(low))) {
        return starts ? upper(low.charAt(0)) + low.slice(1) : low;
      }
      if (plain && UF_SET.has(up) && /[/–—-]$/.test(prev.trimEnd())) return up;
      if (plain && (ACRONYMS.has(up) || ROMANS.has(up) || OFFICE_WITH_UF.test(up))) return up;
      if (word.length === 1) return up;
      if (broken) return upper(word.charAt(0)) + lower(word.slice(1));
      // Em texto misto, maiúsculas digitadas só ficam em siglas curtas (BTG, OAB); palavras longas viram "Primeira Letra".
      if (word === up)
        return caps || word.length > 4 || FORCE_TITLE.has(up) ? word.charAt(0) + lower(word.slice(1)) : word;
      if (word === low) return upper(word.charAt(0)) + word.slice(1);
      return word;
    })
    .join('') as T;
}
