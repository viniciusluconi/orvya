// Schemas Zod do módulo "kanban".
import { z } from 'zod';
import { ACTIVITY_STATUSES, ACTIVITY_TYPES } from '../enums';
import { csvList } from './activities';
import { isoDate, isoDateTime } from './common';

export const kanbanColumnSchema = z.object({
  id: z.string().optional(),
  name: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(25, 'Máximo de 25 caracteres'),
  position: z.coerce.number({ error: 'Obrigatório' }).int('Inteiro').min(1, 'Mínimo 1').max(99),
  mapsToStatus: z
    .union([z.enum(ACTIVITY_STATUSES), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v ? v : null)),
});

export const kanbanBoardSchema = z.object({
  name: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(30, 'Máximo de 30 caracteres'),
  columns: z
    .array(kanbanColumnSchema)
    .max(20, 'Máximo de 20 colunas')
    .default([])
    .transform((cols) =>
      cols.length
        ? cols
        : [
            { name: 'A Fazer', position: 1, mapsToStatus: null },
            { name: 'Fazendo', position: 2, mapsToStatus: null },
            { name: 'Concluído', position: 3, mapsToStatus: 'DONE' as const },
          ],
    ),
});
export type KanbanBoardInput = z.infer<typeof kanbanBoardSchema>;

export const kanbanCardsQuery = z.object({
  from: z.union([isoDate, isoDateTime]).optional(),
  to: z.union([isoDate, isoDateTime]).optional(),
  responsibleIds: csvList,
  types: csvList.pipe(z.array(z.enum(ACTIVITY_TYPES)).optional()),
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});

export const kanbanMoveSchema = z.object({
  columnId: z.string().min(1, 'Obrigatório'),
  position: z.coerce.number().int().min(0).default(0),
});
