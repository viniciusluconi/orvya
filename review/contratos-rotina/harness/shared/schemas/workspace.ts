import { z } from 'zod';
import { isoDateTime } from './common';

const count = z.number().int().nonnegative();

export const workspaceSummarySchema = z.object({
  commitments: z.object({ today: count, overdue: count, next7Days: count }),
  matters: z.object({ newMovementsToday: count, withoutMovements30dActive: count, withoutMovements60dActive: count }),
  signatures: z.object({ pending: count, signedToday: count, canceled: count }),
});
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;

export const workspaceCalendarQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido'),
});

/** Compromissos em aberto por dia do mês; dias sem compromisso ficam de fora. */
export const workspaceCalendarSchema = z.object({ days: z.record(z.string(), count) });
export type WorkspaceCalendar = z.infer<typeof workspaceCalendarSchema>;

/** Null significa ausência de permissão; zero continua significando ausência de valores. */
export const workspaceStatisticsSchema = z.object({
  activeConsultations: count,
  honorariesToBill: z.string().regex(/^-?\d+(\.\d{1,2})?$/).nullable(),
  expensesToBill: z.string().regex(/^-?\d+(\.\d{1,2})?$/).nullable(),
  documents30d: count,
  movements30d: count,
  updatedAt: isoDateTime,
});
export type WorkspaceStatistics = z.infer<typeof workspaceStatisticsSchema>;
