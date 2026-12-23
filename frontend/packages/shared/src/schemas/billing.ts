// Schemas Zod do módulo "billing" (honorários e despesas) — doc 01 §3.13.
import { z } from 'zod';
import { isoDate } from './common';

const bId = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
const bKeep = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null));
const bReq = z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório');
const bDate = isoDate;
const bMoney = z
  .union([z.string(), z.number()], { error: 'Obrigatório' })
  .transform((v) => (typeof v === 'number' ? v.toFixed(2) : v.trim()))
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(v), 'Valor inválido')
  .refine((v) => Number(v) > 0, 'Informe um valor maior que zero');
const bDesc = (max = 1000) =>
  z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(max, `Máximo de ${max} caracteres`);

export const HONORARY_KINDS = ['FIXED', 'SUCCESS_PERCENTAGE'] as const;
export const HONORARY_STATUS_LABEL: Record<string, string> = {
  TO_BILL: 'A faturar',
  BILLED: 'Faturado',
  RECEIVED: 'Recebido',
  PENDING_SUCCESS: 'Aguardando êxito',
};
export const EXPENSE_KINDS = ['CLIENT_EXPENSE', 'ADVANCE'] as const;
export const EXPENSE_STATUS_LABEL: Record<string, string> = {
  TO_REIMBURSE: 'A reembolsar',
  BILLED: 'Faturada',
  REIMBURSED: 'Reembolsada',
  ADVANCED: 'Adiantado',
};

/** Vínculos comuns dos itens de faturamento. */
const billingLinks = {
  matterId: bId,
  consultationId: bId,
  clientId: bReq,
  responsibleId: bReq,
};

export const honoraryRowSchema = z.object({
  dueDate: bDate,
  value: bMoney,
  description: bDesc(),
  recurringMonthly: z.boolean().optional().default(false),
});

export const honoraryCreateSchema = z
  .object({
    kind: z.enum(HONORARY_KINDS).default('FIXED'),
    items: z.array(honoraryRowSchema).max(60, 'Máximo de 60 linhas').optional().default([]),
    successPct: z.coerce
      .number({ error: 'Obrigatório' })
      .gt(0, 'Informe o percentual')
      .max(100, 'Percentual inválido')
      .optional()
      .nullable(),
    alertOnClose: z.boolean().optional().default(false),
    description: z.string().trim().max(1000, 'Máximo de 1000 caracteres').optional().nullable(),
    ...billingLinks,
  })
  .superRefine((v, ctx) => {
    if (!v.matterId && !v.consultationId)
      ctx.addIssue({ code: 'custom', path: ['matterId'], message: 'Obrigatório' });
    if (v.kind === 'FIXED' && v.items.length === 0)
      ctx.addIssue({ code: 'custom', path: ['items'], message: 'Adicione ao menos uma linha' });
    if (v.kind === 'SUCCESS_PERCENTAGE') {
      if (!v.successPct) ctx.addIssue({ code: 'custom', path: ['successPct'], message: 'Obrigatório' });
      if (!v.description) ctx.addIssue({ code: 'custom', path: ['description'], message: 'Obrigatório' });
    }
  });

export const honoraryUpdateSchema = z.object({
  dueDate: bDate.optional().nullable(),
  value: bMoney.optional().nullable(),
  description: bDesc().optional(),
  successPct: z.coerce
    .number({ error: 'Percentual inválido' })
    .gt(0, 'Informe o percentual')
    .max(100, 'Percentual inválido')
    .optional()
    .nullable(),
  alertOnClose: z.boolean().optional(),
  recurringMonthly: z.boolean().optional(),
  matterId: bKeep,
  consultationId: bKeep,
  clientId: bReq.optional(),
  responsibleId: bReq.optional(),
});

export const expenseRowSchema = z.object({ date: bDate, value: bMoney, description: bDesc() });
export const expenseCreateSchema = z.object({
  kind: z.enum(EXPENSE_KINDS).default('CLIENT_EXPENSE'),
  items: z.array(expenseRowSchema).min(1, 'Adicione ao menos uma linha').max(60, 'Máximo de 60 linhas'),
  ...billingLinks,
});
export const expenseUpdateSchema = z.object({
  kind: z.enum(EXPENSE_KINDS).optional(),
  date: bDate.optional(),
  value: bMoney.optional(),
  description: bDesc().optional(),
  matterId: bKeep,
  consultationId: bKeep,
  clientId: bReq.optional(),
  responsibleId: bReq.optional(),
});
