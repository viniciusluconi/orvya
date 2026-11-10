// Schemas Zod do módulo "workflows" (modelos de atividades).
import { z } from 'zod';
import { ACTIVITY_TYPES } from '../enums';
import { isoDate } from './common';

export const WORKFLOW_BASE_DATES = ['ACTIVITY_DATE', 'CREATION_DATE'] as const;
export const WORKFLOW_BASE_DATE_LABEL: Record<(typeof WORKFLOW_BASE_DATES)[number], string> = {
  ACTIVITY_DATE: 'data da atividade',
  CREATION_DATE: 'data da criação',
};
export const WORKFLOW_RESPONSIBLE_MODES = ['CREATOR', 'ACTIVITY_RESPONSIBLE', 'SPECIFIC_USER'] as const;
export const WORKFLOW_RESPONSIBLE_LABEL: Record<(typeof WORKFLOW_RESPONSIBLE_MODES)[number], string> = {
  CREATOR: 'Criador da tarefa',
  ACTIVITY_RESPONSIBLE: 'Responsável pela atividade',
  SPECIFIC_USER: 'Uma pessoa específica',
};

export const workflowStepSchema = z
  .object({
    id: z.string().optional(),
    type: z.enum(ACTIVITY_TYPES).default('TASK'),
    title: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(500, 'Máximo de 500 caracteres'),
    sign: z.union([z.literal(1), z.literal(-1)]).default(1),
    days: z.coerce.number().int().min(0, 'Mínimo 0').max(3650),
    businessDays: z.boolean().default(true),
    baseDate: z.enum(WORKFLOW_BASE_DATES).default('ACTIVITY_DATE'),
    priority: z.coerce.number().int().min(0).max(3).default(0),
    responsibleMode: z.enum(WORKFLOW_RESPONSIBLE_MODES).default('ACTIVITY_RESPONSIBLE'),
    responsibleUserId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
  })
  .superRefine((s, ctx) => {
    if (s.responsibleMode === 'SPECIFIC_USER' && !s.responsibleUserId)
      ctx.addIssue({ code: 'custom', path: ['responsibleUserId'], message: 'Obrigatório' });
  });
export type WorkflowStepInput = z.infer<typeof workflowStepSchema>;

export const workflowSchema = z.object({
  title: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(116, 'Máximo de 116 caracteres'),
  description: z
    .string()
    .trim()
    .max(256, 'Máximo de 256 caracteres')
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
  steps: z.array(workflowStepSchema).max(100).default([]),
});
export type WorkflowInput = z.infer<typeof workflowSchema>;

export const workflowPreviewSchema = z.object({ baseDate: isoDate.optional().nullable() });
