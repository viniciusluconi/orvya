import { z } from 'zod';
import { optId, optIsoDate } from './common';

// Schemas Zod do módulo "Atendimentos" (doc 01 §3.14, doc 04 §B.2).

const clientIds = z.array(z.string()).min(1, 'Informe ao menos um cliente');
const subject = z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(300, 'Máximo de 300 caracteres');

export const consultationCreateSchema = z.object({
  clientIds,
  subject,
  matterId: optId,
  responsibleId: optId,
  /** 1º registro do atendimento (rich text). */
  noteHtml: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
});
export type ConsultationCreateInput = z.infer<typeof consultationCreateSchema>;

export const consultationUpdateSchema = z.object({ clientIds, subject, matterId: optId, responsibleId: optId });
export type ConsultationUpdateInput = z.infer<typeof consultationUpdateSchema>;

export const consultationNoteSchema = z.object({
  contentHtml: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
  occurredAt: z.string().datetime({ offset: true }).optional().nullable(),
});

export const consultationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(25),
  cursor: z.string().optional(),
  q: z.string().optional(),
  status: z.enum(['ACTIVE', 'CLOSED', 'ALL']).default('ACTIVE'),
  clientId: z.string().optional(),
  matterId: z.string().optional(),
  from: optIsoDate,
  to: optIsoDate,
});

export const consultationConvertSchema = z.object({ type: z.enum(['LAWSUIT', 'CASE']) });

export const CONSULTATION_STATUS_LABEL = { ACTIVE: 'Ativo', CLOSED: 'Encerrado' } as const;
