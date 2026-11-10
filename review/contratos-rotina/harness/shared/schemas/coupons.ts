import { z } from 'zod';
import { partialObject } from './common';

// Cupons de desconto das assinaturas da plataforma (Super Admin, checkout e assistente).

export const COUPON_DISCOUNT_TYPES = ['PERCENT', 'FIXED'] as const;
export type CouponDiscountType = (typeof COUPON_DISCOUNT_TYPES)[number];
export const COUPON_DISCOUNT_TYPE_LABEL: Record<CouponDiscountType, string> = { PERCENT: 'Percentual', FIXED: 'Valor fixo' };

/** Teto do percentual: cupom não concede gratuidade, que é feita por cortesia ou plano gratuito. */
export const COUPON_MAX_PERCENT = 95;
/** Menor valor recorrente aceito depois do desconto. */
export const COUPON_MIN_FINAL_VALUE = 5;
export const COUPON_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,29}$/;

const optText = (max: number) => z.string().trim().max(max, `Máximo de ${max} caracteres.`).optional().nullable().transform((v) => (v ? v : null));
const optDate = z.string().datetime({ offset: true, message: 'Data inválida.' }).optional().nullable().or(z.literal('').transform(() => null)).transform((v) => v ?? null);

export const couponCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(COUPON_CODE_RE, 'Use de 3 a 30 letras, números, hífen ou sublinhado.');

const couponFields = z.object({
  code: couponCode,
  description: optText(200),
  discountType: z.enum(COUPON_DISCOUNT_TYPES, { error: 'Selecione o tipo de desconto.' }),
  discountValue: z.coerce.number({ error: 'Informe o desconto.' }).positive('Informe um desconto maior que zero.').max(100000, 'Desconto acima do permitido.'),
  validFrom: optDate,
  validUntil: optDate,
  maxRedemptions: z.coerce.number().int('Use um número inteiro.').min(1, 'Informe ao menos 1 uso.').max(1000000).optional().nullable().transform((v) => v ?? null),
  planCodes: z.array(z.string().min(1)).max(100).default([]),
  cycles: z.array(z.enum(['MONTHLY', 'YEARLY'])).max(2).default([]),
  isActive: z.boolean().default(true),
  assistantEnabled: z.boolean().default(false),
  assistantGuidance: optText(500),
});

export const couponCreateSchema = couponFields.superRefine((v, ctx) => {
  if (v.discountType === 'PERCENT' && v.discountValue > COUPON_MAX_PERCENT)
    ctx.addIssue({ code: 'custom', path: ['discountValue'], message: `O percentual máximo é ${COUPON_MAX_PERCENT}%.` });
  if (v.validFrom && v.validUntil && new Date(v.validUntil) <= new Date(v.validFrom))
    ctx.addIssue({ code: 'custom', path: ['validUntil'], message: 'O fim da validade deve ser posterior ao início.' });
});
export type CouponCreateInput = z.infer<typeof couponCreateSchema>;

/** O código e o desconto ficam fixos depois do cadastro: uma alteração mudaria condições já divulgadas. */
export const couponUpdateSchema = partialObject(couponFields.omit({ code: true, discountType: true, discountValue: true }));
export type CouponUpdateInput = z.infer<typeof couponUpdateSchema>;

/** Desconto arredondado em centavos sobre o valor de uma contratação. */
export function applyCouponDiscount(coupon: { discountType: CouponDiscountType; discountValue: number }, price: number) {
  const raw = coupon.discountType === 'PERCENT' ? (price * coupon.discountValue) / 100 : coupon.discountValue;
  const discount = Math.min(price, Math.round(raw * 100) / 100);
  return { discount, finalValue: Math.round((price - discount) * 100) / 100 };
}
