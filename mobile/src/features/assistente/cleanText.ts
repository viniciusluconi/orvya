/**
 * Textos do servidor prontos para a pessoa: sem o nome dos serviços de fora que o escritório usa por trás (a assinatura
 * digital e os bancos das cobranças) e sem os recados que o servidor escreve para o próprio Assistente.
 */

type Rule = [pattern: RegExp, replacement: string];

/** Frases que o servidor escreve sempre iguais: o sentido fica, sem o nome do serviço. */
const SENTENCES: Rule[] = [
  [/, e o envio conta no plano do ODSign/g, ''],
  [
    /No ODSign, o rascunho anterior continua como está \(a API não exclui\)/g,
    'O rascunho anterior continua na conta de assinatura digital',
  ],
  [
    /Não foi possível concluir agora no (?:ODSign|provedor de cobranças)\.?/g,
    'Não foi possível concluir agora. Tente de novo.',
  ],
  [/(Baix\p{L}+) o documento do ODSign/gu, '$1 o documento assinado'],
  [/(Confer\p{L}+) com o ODSign/gu, '$1 as assinaturas'],
];

/** Assinatura digital: a troca respeita o artigo e a maiúscula do começo da frase. */
const SIGNATURE: Rule[] = [
  [/ ?\(ODSign\)/g, ''],
  [/\b([Cc])onta (?:d[oe] |no )?ODSign\b/g, '$1onta de assinatura digital'],
  [/\b(d|n|pel)o ODSign\b/g, '$1a assinatura digital'],
  [/\b(D|N|Pel)o ODSign\b/g, '$1a assinatura digital'],
  [/\bao ODSign\b/g, 'à assinatura digital'],
  [/\bAo ODSign\b/g, 'À assinatura digital'],
  [/\bo ODSign\b/g, 'a assinatura digital'],
  [/\bO ODSign\b/g, 'A assinatura digital'],
  [/\bODSign\b/g, 'assinatura digital'],
];

/**
 * Bancos das cobranças. No texto livre só saem quando a frase fala da conta ("na conta Principal (Asaas)", "pelo Efí
 * Bank"): fora disso, pode ser o nome de uma parte do processo, que não se troca.
 */
const BANK = '(?:Asaas|Ef[ií](?: Bank)?)';
const NOT_A_PARTY = '(?! (?:[A-ZÀ-Ý]|S[./]))';
const BANKS: Rule[] = [
  [new RegExp(` ?\\(${BANK}(?: ou ${BANK})?\\)`, 'g'), ''],
  [new RegExp(`\\bN[oa] ${BANK},`, 'g'), 'Nesta conta,'],
  [new RegExp(`\\bn[oa] ${BANK},`, 'g'), 'nesta conta,'],
  [new RegExp(`\\b([Cc])onta (?:d[aeo] |n[ao] )?${BANK}(?![\\wÀ-ÿ])${NOT_A_PARTY}`, 'g'), '$1onta'],
  [new RegExp(`\\b(n|pel)[oa] ${BANK}(?![\\wÀ-ÿ])${NOT_A_PARTY}`, 'g'), '$1o banco'],
];

/** Só nos textos de tela: numa resposta, "provedor" costuma ser o provedor de internet de que o processo trata. */
const PROVIDER: Rule[] = [
  [/(Sincroniz\p{L}+) com o provedor/gu, 'Atualizando as cobranças'],
  [/ via provedor\b/g, ''],
  [/\bvai para o provedor\b/g, 'é enviado ao banco'],
  [/\b(baixa manual) é enviado\b/g, '$1 é enviada'],
  [/\bprovedor(?: de cobranças)?\b/g, 'banco'],
];

const apply = (text: string, rules: Rule[]) =>
  rules.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), text);

/**
 * Tira de uma resposta do Assistente nomes técnicos e marcas internas que não fazem sentido para a pessoa. Serve para
 * qualquer texto dele (resumo, tópico, resposta inteira): nomes de partes e endereços de links ficam como vieram.
 */
export function cleanAssistantText(text: string): string {
  return apply(text, [...SENTENCES, ...SIGNATURE, ...BANKS]);
}

/** O mesmo para os textos de tela do servidor: etapas, avisos e linhas dos cartões de confirmação, habilidades. */
export function cleanNotice(text: string): string {
  return apply(cleanAssistantText(text), PROVIDER);
}

/** Nomes de ferramentas e de parâmetros, formatos de data e nomes de motores: o recado é para o Assistente. */
const TECHNICAL =
  /\p{L}+_\p{L}+|\bids?\b|\bHTTP\b|\bAnthropic\b|\bClaude\b|AAAA-MM-DD|HH:MM|<\w+>|\bferramenta\b|\besta pessoa não\b/iu;
const PARAMETER = /\b[a-z]+(?:[A-Z][a-z]+)+\b/;

/** O texto foi escrito para o Assistente, não para quem lê: a tela o esconde ou usa uma frase própria. */
export const isTechnical = (text: string) => TECHNICAL.test(text) || PARAMETER.test(text);
