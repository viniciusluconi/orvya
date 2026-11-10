// Schemas Zod do módulo "financial" (contas, categorias, centros de custo, lançamentos, transferências, faturas) — doc 01 §3.12.
import { z } from 'zod';
import { isoDate } from './common';

const fId = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
const fKeep = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null));
const fKeepDate = z
  .union([fDateRe(), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null));
const fReq = z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório');
function fDateRe() {
  return isoDate;
}
const fDate = isoDate;
const fOptDate = z
  .union([fDate, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const fMoney = z
  .union([z.string(), z.number()], { error: 'Obrigatório' })
  .transform((v) => (typeof v === 'number' ? v.toFixed(2) : v.trim()))
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(v), 'Valor inválido');
const fPositive = fMoney.refine((v) => Number(v) > 0, 'Informe um valor maior que zero');
const fSignedMoney = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? v.toFixed(2) : v.trim() || '0'))
  .refine((v) => /^-?\d+(\.\d{1,2})?$/.test(v), 'Valor inválido');
const fStr = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo de ${max} caracteres`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const fCsv = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? undefined : (Array.isArray(v) ? v : [v]).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean)));

export const ENTRY_DIRECTIONS = ['IN', 'OUT'] as const;
export type EntryDirection = (typeof ENTRY_DIRECTIONS)[number];
export const ENTRY_IN_KINDS = ['STANDALONE', 'ADVANCE', 'HONORARY'] as const;
export const ENTRY_OUT_KINDS = ['STANDALONE', 'CLIENT_EXPENSE'] as const;
export const ENTRY_KIND_LABEL: Record<string, string> = {
  STANDALONE: 'Avulsa',
  ADVANCE: 'Adiantamento de despesa',
  HONORARY: 'Honorário',
  CLIENT_EXPENSE: 'Despesa de cliente',
  TRANSFER: 'Transferência',
};
export const ENTRY_IN_KIND_LABEL: Record<string, string> = { STANDALONE: 'Entrada avulsa', ADVANCE: 'Adiantamento de despesa', HONORARY: 'Honorário' };
export const ENTRY_OUT_KIND_LABEL: Record<string, string> = { STANDALONE: 'Saída avulsa', CLIENT_EXPENSE: 'Despesa de cliente' };
export const ACCOUNT_KINDS = ['CHECKING', 'OTHER'] as const;
export const ACCOUNT_KIND_LABEL: Record<string, string> = { CHECKING: 'Conta corrente', OTHER: 'Outros' };
export const BILL_STATUS_LABEL: Record<string, string> = { OPEN: 'Em aberto', OVERDUE: 'Vencida', PAID: 'Paga', CANCELED: 'Cancelada' };
export const FIN_STATUS_LABEL: Record<string, string> = { ACTIVE: 'Ativo', INACTIVE: 'Inativo' };

export const accountSchema = z.object({
  name: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(120, 'Máximo de 120 caracteres'),
  kind: z.enum(ACCOUNT_KINDS).default('CHECKING'),
  isDefault: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
  startDate: fOptDate,
  openingBalance: fSignedMoney.optional().default('0'),
  bankCode: fStr(60),
  agency: fStr(20),
  accountNumber: fStr(30),
  managerContactId: fId,
});
export type AccountInput = z.infer<typeof accountSchema>;

export const categorySchema = z.object({
  name: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(120, 'Máximo de 120 caracteres'),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida').default('#626E85'), // lint-allow-hex
  parentId: fId,
  allowsEntries: z.boolean().optional().default(true),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional().default('ACTIVE'),
});
export type CategoryInput = z.infer<typeof categorySchema>;

export const costCenterSchema = z.object({
  name: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(120, 'Máximo de 120 caracteres'),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional().default('ACTIVE'),
});
export type CostCenterInput = z.infer<typeof costCenterSchema>;

const entryBase = {
  settled: z.boolean().optional().default(false),
  dueDate: fDate,
  settledAt: fOptDate,
  counterpartId: fReq,
  description: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(500, 'Máximo de 500 caracteres'),
  value: fPositive,
  documentNumber: fStr(60),
  categoryId: fReq,
  costCenterId: fId,
  accountId: fReq,
  matterId: fId,
  recurringMonthly: z.boolean().optional().default(false),
};

export const entrySchema = z
  .object({ direction: z.enum(ENTRY_DIRECTIONS), kind: z.string().default('STANDALONE'), ...entryBase })
  .superRefine((v, ctx) => {
    const kinds: readonly string[] = v.direction === 'IN' ? ENTRY_IN_KINDS : ENTRY_OUT_KINDS;
    if (!kinds.includes(v.kind)) ctx.addIssue({ code: 'custom', path: ['kind'], message: 'Tipo inválido' });
  });
export type EntryInput = z.infer<typeof entrySchema>;

export const entryUpdateSchema = z.object({
  kind: z.string().optional(),
  settled: z.boolean().optional(),
  dueDate: fDate.optional(),
  settledAt: fKeepDate,
  counterpartId: fReq.optional(),
  description: entryBase.description.optional(),
  value: fPositive.optional(),
  documentNumber: fKeep,
  categoryId: fReq.optional(),
  costCenterId: fKeep,
  accountId: fReq.optional(),
  matterId: fKeep,
  scope: z.enum(['this', 'following']).optional().default('this'),
});
export type EntryUpdateInput = z.infer<typeof entryUpdateSchema>;

export const entryListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  cursor: z.string().optional(),
  q: z.string().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  accountId: fCsv,
  categoryId: fCsv,
  costCenterId: fCsv,
  direction: z.enum(ENTRY_DIRECTIONS).optional(),
  status: z.enum(['settled', 'pending', 'overdue']).optional(),
  counterpartId: z.string().optional(),
  matterId: z.string().optional(),
});
export type EntryListQuery = z.infer<typeof entryListQuery>;

export const settleSchema = z.object({ date: fDate, accountId: fId });
export const deleteScopeQuery = z.object({ scope: z.enum(['this', 'following']).optional().default('this') });

export const transferSchema = z
  .object({
    fromAccountId: fReq,
    toAccountId: fReq,
    date: fDate,
    value: fPositive,
    documentNumber: fStr(60),
    description: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(500, 'Máximo de 500 caracteres'),
    responsibleId: fReq,
  })
  .superRefine((v, ctx) => {
    if (v.fromAccountId && v.fromAccountId === v.toAccountId)
      ctx.addIssue({ code: 'custom', path: ['toAccountId'], message: 'A conta de destino deve ser diferente da conta de origem' });
  });
export type TransferInput = z.infer<typeof transferSchema>;

export const cashFlowQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  accountIds: fCsv,
  costCenterIds: fCsv,
});
export type CashFlowQuery = z.infer<typeof cashFlowQuery>;

export const billCreateSchema = z
  .object({
    clientId: fReq,
    honoraryIds: z.array(z.string()).optional().default([]),
    expenseIds: z.array(z.string()).optional().default([]),
    dueDate: fDate,
    notes: fStr(2000),
  })
  .superRefine((v, ctx) => {
    if (!v.honoraryIds.length && !v.expenseIds.length)
      ctx.addIssue({ code: 'custom', path: ['honoraryIds'], message: 'Selecione ao menos um item para faturar' });
  });
export type BillCreateInput = z.infer<typeof billCreateSchema>;

export const billListQuery = z.object({
  month: z
    .string()
    .regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido')
    .optional(),
  status: fCsv,
  clientId: z.string().optional(),
  q: z.string().optional(),
});
export const markPaidSchema = z.object({ date: fDate, accountId: fId });
export const billPdfQuery = z.object({ layout: z.enum(['grouped', 'separated']).default('grouped') });
