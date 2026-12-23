import { z } from 'zod';
import { cleanCpfCnpj, isValidCpfCnpj, onlyDigits } from '@orvya/shared';

/**
 * Cartão digitado no checkout. Os dados só existem no formulário desta página e seguem, numa única requisição, para o
 * pagamento da fatura no Asaas (`POST /subscription/invoices/:id/card`): nada é guardado no navegador nem no Orvya.
 */

/** Bandeiras exibidas no checkout, na ordem da tela. */
export const CARD_BRANDS = ['VISA', 'MASTERCARD', 'ELO', 'AMEX', 'HIPERCARD', 'DINERS'] as const;
export type CardBrand = (typeof CARD_BRANDS)[number];
export const CARD_BRAND_LABEL: Record<CardBrand, string> = {
  VISA: 'Visa',
  MASTERCARD: 'Mastercard',
  ELO: 'Elo',
  AMEX: 'American Express',
  HIPERCARD: 'Hipercard',
  DINERS: 'Diners Club',
};

// Faixas de BIN (6 dígitos) da Elo, que divide prefixos com Visa e Mastercard e por isso é conferida antes delas.
const ELO_BINS: [number, number][] = [
  [401178, 401179],
  [431274, 431274],
  [438935, 438935],
  [451416, 451416],
  [457393, 457393],
  [457631, 457632],
  [504175, 504175],
  [506699, 506778],
  [509000, 509999],
  [627780, 627780],
  [636297, 636297],
  [636368, 636368],
  [650031, 650033],
  [650035, 650051],
  [650405, 650439],
  [650485, 650538],
  [650541, 650598],
  [650700, 650718],
  [650720, 650727],
  [650901, 650978],
  [651652, 651679],
  [655000, 655019],
  [655021, 655058],
];
const HIPERCARD_BINS = [606282, 384100, 384140, 384160];

/** Bandeira pelo início do número (a Elo e a Hipercard aparecem a partir do 6º dígito). */
export function detectCardBrand(value: string): CardBrand | null {
  const digits = onlyDigits(value);
  if (!digits) return null;
  if (digits.length >= 6) {
    const bin = Number(digits.slice(0, 6));
    if (ELO_BINS.some(([from, to]) => bin >= from && bin <= to)) return 'ELO';
    if (HIPERCARD_BINS.includes(bin)) return 'HIPERCARD';
  }
  if (/^3[47]/.test(digits)) return 'AMEX';
  if (/^3(0[0-5]|[689])/.test(digits)) return 'DINERS';
  if (/^(5[1-5]|222[1-9]|22[3-9]|2[3-6]|27[01]|2720)/.test(digits)) return 'MASTERCARD';
  if (digits.startsWith('4')) return 'VISA';
  return null;
}

/** Número com 13 a 19 dígitos e dígito verificador (Luhn) correto. */
export function isValidCardNumber(value: string) {
  const digits = onlyDigits(value);
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/** Número em blocos, como impresso no cartão: 4-6-5 no Amex, 4-6-4 no Diners de 14 dígitos e blocos de 4 nos demais. */
export function formatCardNumber(value: string) {
  const brand = detectCardBrand(value);
  const digits = onlyDigits(value).slice(0, brand === 'AMEX' ? 15 : 19);
  const groups =
    brand === 'AMEX' ? [4, 6, 5] : brand === 'DINERS' && digits.length <= 14 ? [4, 6, 4] : [4, 4, 4, 4, 3];
  const parts: string[] = [];
  let start = 0;
  for (const size of groups) {
    if (start >= digits.length) break;
    parts.push(digits.slice(start, start + size));
    start += size;
  }
  return parts.join(' ');
}

/** Validade "MM/AA" enquanto se digita ("5" vira "05"). */
export function formatExpiry(value: string) {
  let digits = onlyDigits(value).slice(0, 4);
  if (digits.length === 1 && Number(digits) > 1) digits = `0${digits}`;
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

/** "MM/AA" → mês e ano com 4 dígitos, como o Asaas pede. */
export function parseExpiry(value: string): { month: string; year: string } | null {
  const match = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec((value ?? '').replace(/\s/g, ''));
  return match ? { month: match[1], year: `20${match[2]}` } : null;
}

/** O cartão vale até o último dia do mês da validade. */
export function expiryError(value: string, now = new Date()): string | null {
  const expiry = parseExpiry(value);
  if (!expiry) return 'Informe a validade no formato MM/AA.';
  const current = now.getFullYear() * 12 + now.getMonth() + 1;
  const months = Number(expiry.year) * 12 + Number(expiry.month);
  if (months < current) return 'Cartão vencido. Confira a validade.';
  if (months > current + 20 * 12) return 'Validade inválida.';
  return null;
}

/** Amex usa 4 dígitos na frente; as demais bandeiras, 3 no verso. */
export const cvvLength = (brand: CardBrand | null) => (brand === 'AMEX' ? 4 : 3);
export const cvvHint = (brand: CardBrand | null) =>
  brand === 'AMEX' ? 'Código de 4 dígitos na frente do cartão.' : 'Código de 3 dígitos no verso.';

export const cardFormSchema = z
  .object({
    number: z.string().refine(isValidCardNumber, 'Número do cartão inválido.'),
    expiry: z.string().superRefine((value, ctx) => {
      const message = expiryError(value);
      if (message) ctx.addIssue({ code: 'custom', message });
    }),
    ccv: z.string().regex(/^\d{3,4}$/, 'Código de segurança inválido.'),
    holderName: z
      .string()
      .trim()
      .min(2, 'Informe o nome impresso no cartão.')
      .max(100, 'Use até 100 caracteres.'),
    document: z.string().refine(isValidCpfCnpj, 'CPF/CNPJ inválido.'),
    phone: z
      .string()
      .refine((v) => [10, 11].includes(onlyDigits(v).length), 'Celular inválido. Informe DDD e número.'),
    postalCode: z.string().refine((v) => onlyDigits(v).length === 8, 'CEP inválido.'),
    addressNumber: z
      .string()
      .trim()
      .min(1, 'Informe o número do endereço.')
      .max(20, 'Use até 20 caracteres.'),
  })
  .superRefine((value, ctx) => {
    const size = cvvLength(detectCardBrand(value.number));
    if (/^\d{3,4}$/.test(value.ccv) && value.ccv.length !== size)
      ctx.addIssue({
        code: 'custom',
        path: ['ccv'],
        message: `Informe os ${size} dígitos do código de segurança.`,
      });
  });
export type CardForm = z.input<typeof cardFormSchema>;

export const emptyCard = (
  holder: Partial<Pick<CardForm, 'document' | 'phone' | 'postalCode' | 'addressNumber'>> = {},
): CardForm => ({
  number: '',
  expiry: '',
  ccv: '',
  holderName: '',
  document: holder.document ?? '',
  phone: holder.phone ?? '',
  postalCode: holder.postalCode ?? '',
  addressNumber: holder.addressNumber ?? '',
});

/** Corpo do pagamento: só dígitos nos campos numéricos; sem e-mail próprio do titular, a API usa o de cobrança. */
export function cardPayload(value: CardForm, email?: string | null) {
  const expiry = parseExpiry(value.expiry);
  if (!expiry) throw new Error('Validade do cartão inválida.');
  return {
    card: {
      holderName: value.holderName.trim(),
      number: onlyDigits(value.number),
      expiryMonth: expiry.month,
      expiryYear: expiry.year,
      ccv: value.ccv,
    },
    holder: {
      cpfCnpj: cleanCpfCnpj(value.document),
      email: email?.trim() || null,
      phone: onlyDigits(value.phone),
      postalCode: onlyDigits(value.postalCode),
      addressNumber: value.addressNumber.trim(),
    },
  };
}

/** Campo do formulário correspondente a cada caminho de erro da API. */
export const CARD_FIELD_OF: Record<string, keyof CardForm> = {
  'card.number': 'number',
  'card.expiryMonth': 'expiry',
  'card.expiryYear': 'expiry',
  'card.ccv': 'ccv',
  'card.holderName': 'holderName',
  'holder.cpfCnpj': 'document',
  'holder.phone': 'phone',
  'holder.postalCode': 'postalCode',
  'holder.addressNumber': 'addressNumber',
};
