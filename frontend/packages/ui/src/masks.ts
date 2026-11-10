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

export const masks = {
  date: (v: string) => apply('00/00/0000', v),
  time: (v: string) => apply('00:00', v),
  cnj: (v: string) => apply('0000000-00.0000.0.00.0000', v),
  cep: (v: string) => apply('00000-000', v),
  cpf: (v: string) => apply('000.000.000-00', v),
  cnpj: (v: string) => apply('00.000.000/0000-00', v),
  cpfCnpj: (v: string) => (digits(v).length <= 11 ? apply('000.000.000-00', v) : apply('00.000.000/0000-00', v)),
  phone: (v: string) => (digits(v).length <= 10 ? apply('(00) 0000-0000', v) : apply('(00) 00000-0000', v)),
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
