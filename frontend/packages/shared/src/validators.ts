// Validação de documentos brasileiros e do número CNJ (doc 01 §5.3).

export const onlyDigits = (v: string) => (v ?? '').replace(/\D/g, '');

/**
 * CPF ou CNPJ sem máscara, como o Orvya guarda. O CNPJ alfanumérico (IN RFB 2.229/2024) tem letras maiúsculas ou números
 * nas 12 primeiras posições e 2 dígitos no fim; qualquer outro texto fica só com os dígitos. "CPF52998224725" tem esse
 * mesmo formato: três letras antes de um CPF válido são o rótulo, salvo se o conjunto for um CNPJ válido.
 */
export function cleanCpfCnpj(value: string): string {
  const text = (value ?? '').replace(/^\s*(?:CPF\s*\/\s*CNPJ|CPF|CNPJ)\b/i, '');
  const clean = text.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  if (!/^[0-9A-Z]{12}\d{2}$/.test(clean)) return onlyDigits(text);
  const cpf = /^[A-Z]{3}(\d{11})$/.exec(clean)?.[1];
  return cpf && isValidCpf(cpf) && !cnpjDigitsMatch(clean) ? cpf : clean;
}

export function isValidCpf(value: string): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const calc = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(cpf[9]) && calc(10) === Number(cpf[10]);
}

/** Valor de cada posição do CNPJ: o código ASCII menos 48 (os números valem eles mesmos; as letras, de A = 17 a Z = 42). */
const cnpjValue = (ch: string) => ch.charCodeAt(0) - 48;

function cnpjDigitsMatch(cnpj: string): boolean {
  const calc = (len: number) => {
    const weights =
      len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + cnpjValue(cnpj[i]) * w, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(cnpj[12]) && calc(13) === Number(cnpj[13]);
}

export function isValidCnpj(value: string): boolean {
  const cnpj = cleanCpfCnpj(value);
  return cnpj.length === 14 && !/^(\d)\1{13}$/.test(cnpj) && cnpjDigitsMatch(cnpj);
}

export const isValidCpfCnpj = (v: string) => {
  const d = cleanCpfCnpj(v);
  return d.length === 11 ? isValidCpf(d) : d.length === 14 ? isValidCnpj(d) : false;
};

export function formatCpfCnpj(value: string): string {
  const d = cleanCpfCnpj(value);
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');
  return value;
}

/** Gera dígitos verificadores de CPF a partir de 9 dígitos base (usado no seed de dados fictícios). */
export function cpfFromBase(base9: string): string {
  const d = onlyDigits(base9).padStart(9, '0').slice(0, 9);
  const dv = (s: string) => {
    const len = s.length;
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(s[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = dv(d);
  return d + d1 + dv(d + d1);
}

export function cnpjFromBase(base12: string): string {
  const d = onlyDigits(base12).padStart(12, '0').slice(0, 12);
  const dv = (s: string) => {
    const weights =
      s.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = weights.reduce((acc, w, i) => acc + Number(s[i]) * w, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(d);
  return d + d1 + dv(d + d1);
}

// CNJ: NNNNNNN-DD.AAAA.J.TR.OOOO — DV por módulo 97 (ISO 7064 MOD 97-10)
const mod97 = (digits: string) => {
  let rest = 0;
  for (const ch of digits) rest = (rest * 10 + Number(ch)) % 97;
  return rest;
};

export function cnjCheckDigits(n7: string, year: string, j: string, tr: string, origin: string): string {
  const base = `${n7}${year}${j}${tr}${origin}00`;
  return String(98 - mod97(base)).padStart(2, '0');
}

export function isValidCnj(value: string): boolean {
  const d = onlyDigits(value);
  if (d.length !== 20) return false;
  const n = d.slice(0, 7),
    dd = d.slice(7, 9),
    year = d.slice(9, 13),
    j = d.slice(13, 14),
    tr = d.slice(14, 16),
    o = d.slice(16, 20);
  return cnjCheckDigits(n, year, j, tr, o) === dd;
}

export function formatCnj(value: string): string {
  const d = onlyDigits(value);
  if (d.length !== 20) return value;
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16, 20)}`;
}

export const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v ?? '');
