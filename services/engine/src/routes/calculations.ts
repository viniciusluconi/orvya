import { z } from 'zod';
import type { Sheet } from '@orvya/shared/calc/presentation/sheet';
import { renderCalculationPdf } from '../modules/calculations/pdf';
import { Binary, MIME, table } from '../http/types';

const columnKey = z.enum(['seq', 'description', 'date', 'value', 'updatedValue', 'interest', 'interestPeriod', 'penalty', 'total']);
const cells = z.record(z.string(), z.string().nullable()).transform((value) =>
  Object.fromEntries(Object.entries(value).filter(([, cell]) => cell !== null)) as Record<string, string>,
);

const sheet = z.object({
  title: z.string(),
  description: z.string().nullish().transform((value) => value ?? ''),
  headerLines: z.array(z.string()),
  columns: z.array(z.object({ key: columnKey, label: z.string(), numeric: z.boolean().default(false) })),
  rows: z.array(
    z.object({
      seq: z.number().default(0),
      isFuture: z.boolean().default(false),
      isPayment: z.boolean().default(false),
      cells,
      memo: z.array(z.string()).default([]),
    }),
  ),
  totals: cells,
  summary: z.array(
    z.object({
      label: z.string(),
      sign: z.string().nullish().transform((value) => value ?? ''),
      value: z.string(),
      emphasis: z.enum(['normal', 'subtotal', 'total']).default('normal'),
    }),
  ),
  vertical: z.array(z.any()).default([]),
  notes: z.array(z.string()).default([]),
});

const request = z.object({ sheet, user: z.string() });

export const dispatch = table({
  '/v1/calculations/pdf': async ({ body }) => {
    const input = request.parse(body);
    return new Binary(await renderCalculationPdf(input.sheet as unknown as Sheet, input.user), MIME.pdf);
  },
});
