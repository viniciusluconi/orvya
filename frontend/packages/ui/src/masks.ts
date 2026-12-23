// Máscaras de entrada (doc 02 §4.2): data, hora, moeda, CNJ, CPF/CNPJ, CEP, telefone.
const digits = (v: string) => (v ?? '').replace(/\D/g, '');

function apply(pattern: string, value: string) {
  const d = digits(value);
  let out = '';
  let i = 0;
  for (const ch of pattern) {
    if (i >= d.length) break;
    if (ch === '0') out += d[i++];
    else out += ch;
  }
  return out;
}

/**
 * CNPJ numérico ou alfanumérico (IN RFB 2.229/2024): letras, em maiúsculas, ou números nas 12 primeiras posições e só
 * dígitos nas 2 últimas.
 */
function formatCnpj(v: string) {
  const chars = (v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const d = chars.slice(0, 12) + digits(chars.slice(12)).slice(0, 2);
  return [d.slice(0, 2), d.slice(2, 5), d.slice(5, 8), d.slice(8, 12), d.slice(12)]
    .map((part, i) => part && ['', '.', '.', '/', '-'][i] + part)
    .join('');
}

const CNPJ_IN_TEXT =
  /(?:^|[^0-9A-Z])([0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}|\d{14})(?![0-9A-Z])/i;
const CPF_IN_TEXT = /(?:^|[^0-9A-Z])(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?![0-9A-Z])/i;

/**
 * Texto colado com o rótulo ou dentro de uma frase ("CNPJ nº 11.222.333/0001-81"): só o documento interessa, senão as
 * letras do rótulo entrariam no CNPJ, que agora aceita letras.
 */
function documentInText(v: string, ...patterns: RegExp[]) {
  const text = v ?? '';
  for (const pattern of patterns) {
    const found = pattern.exec(text);
    if (found) return found[1];
  }
  // Quem digita um CNPJ que começa com essas letras nunca passa por aqui: a máscara já pôs os pontos ("CP.F").
  return text.replace(
    /^\s*(?:CPF\s*\/\s*CNPJ|CPF|CNPJ)(?=[^0-9A-Z]|\d{2,3}\.|[0-9A-Z]{14})(?:\s*n[º°o.]+)?/i,
    '',
  );
}

/** Telefone colado com DDI (+55) ou prefixo de operadora (0): fica só DDD + número, com 8 ou 9 dígitos. */
function phoneDigits(v: string) {
  const d = digits(v).replace(/^0+/, '');
  return d.length > 11 && d.startsWith('55') ? d.slice(2) : d;
}

function formatNationalPhone(d: string) {
  return apply(d.length <= 10 ? '(00) 0000-0000' : '(00) 00000-0000', d);
}

export const masks = {
  date: (v: string) => apply('00/00/0000', v),
  time: (v: string) => apply('00:00', v),
  dateTime: (v: string) => apply('00/00/0000 00:00', v),
  cnj: (v: string) => apply('0000000-00.0000.0.00.0000', v),
  cep: (v: string) => apply('00000-000', v),
  cpf: (v: string) => apply('000.000.000-00', v),
  cnpj: (v: string) => formatCnpj(documentInText(v, CNPJ_IN_TEXT)),
  cpfCnpj: (v: string) => {
    const text = documentInText(v, CNPJ_IN_TEXT, CPF_IN_TEXT);
    return digits(text).length <= 11 && !/[a-z]/i.test(text)
      ? apply('000.000.000-00', text)
      : formatCnpj(text);
  },
  phone: (v: string) => formatNationalPhone(phoneDigits(v)),
  /** Quando a tela aceita outros países, o + já vale como primeira tecla. Não trunca DDI nem converte
   * um número longo em um telefone brasileiro diferente e válido: a validação continua no formulário. */
  phoneWithDdi: (v: string) => {
    const d = digits(v);
    if (v.trimStart().startsWith('+')) return `+${d}`;
    return d.length <= 11 ? formatNationalPhone(d) : d;
  },
  duration: (v: string) => apply('00:00', v),
};
export type MaskName = keyof typeof masks;

/** "dd/mm/aaaa" → "aaaa-mm-dd" (ou null se incompleta/inválida). */
export function brToIso(br: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(br ?? '');
  if (!m) return null;
  const [, d, mo, y] = m;
  const dt = new Date(Date.UTC(+y, +mo - 1, +d));
  if (dt.getUTCFullYear() !== +y || dt.getUTCDate() !== +d || dt.getUTCMonth() !== +mo - 1) return null;
  return `${y}-${mo}-${d}`;
}

export function isoToBr(iso?: string | null): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

export const isClockTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export function isLocalDateTime(value: string) {
  const [day, clock] = value.split('T');
  return value.length === 16 && brToIso(isoToBr(day)) === day && isClockTime(clock);
}

/** Centavos digitados → "1.234,56" */
export function formatMoneyInput(v: string): string {
  const d = digits(v).replace(/^0+(?=\d)/, '');
  if (!d) return '';
  const cents = d.padStart(3, '0');
  const int = cents.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${int},${cents.slice(-2)}`;
}

/** "1.234,56" → "1234.56" */
export const moneyInputToDecimal = (v: string): string | null => {
  const d = digits(v);
  if (!d) return null;
  return (Number(d) / 100).toFixed(2);
};

export const decimalToMoneyInput = (v?: string | number | null): string => {
  if (v === null || v === undefined || v === '') return '';
  return formatMoneyInput(Math.round(Number(v) * 100).toString());
};

/**
 * Valor colado → decimal "1234.56" (ou null, sem dígitos). Diferente da digitação, que entra como centavos, o texto
 * colado vale como reais: "1500" e "1.500" → 1500,00; "1.500,5" → 1500,50; "1500.50" e "R$ 1.500,50" → 1500,50. Com os
 * dois separadores, o último é o decimal; com um só, ele é decimal quando tem até duas casas (três casas = milhar).
 */
export function pastedMoneyToDecimal(text: string, allowNegative = false): string | null {
  const raw = (text ?? '').trim();
  const s = raw.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;
  const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  let int = s;
  let frac = '';
  if (last >= 0) {
    const sep = s[last];
    const tail = s.slice(last + 1);
    const mixed = s.includes(',') && s.includes('.');
    const repeated = s.split(sep).length > 2;
    if (mixed || (!repeated && tail.length !== 3)) {
      int = s.slice(0, last);
      frac = tail;
    }
  }
  const value = Number(`${digits(int) || '0'}.${digits(frac) || '0'}`);
  if (!Number.isFinite(value)) return null;
  return `${allowNegative && raw.startsWith('-') && value !== 0 ? '-' : ''}${value.toFixed(2)}`;
}
