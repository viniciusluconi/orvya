import { z } from 'zod';
import { buildPdf, type PdfBlock } from '../core/reports';
import { Binary, MIME, table } from '../http/types';

/** O PHP entrega números, booleanos e `null` nas células; o gerador trabalha com texto. */
const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]).transform((value) => (value === null ? null : String(value)));
const text = cell.transform((value) => value ?? '');
const item = z
  .array(cell)
  .min(1)
  .max(2)
  .transform(([label, value]): [string, string | null] => [label ?? '', value ?? null]);

const block = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('heading'), text }),
  z.object({ kind: z.literal('text'), text, muted: z.boolean().nullish().transform((value) => value ?? undefined) }),
  z.object({ kind: z.literal('fields'), items: z.array(item) }),
  z.object({ kind: z.literal('record'), items: z.array(item) }),
  z.object({
    kind: z.literal('table'),
    columns: z.array(
      z.object({
        header: text,
        width: z.coerce.number().positive(),
        align: z.enum(['left', 'right']).nullish().transform((value) => value ?? undefined),
      }),
    ),
    rows: z.array(z.array(text)),
  }),
  z.object({ kind: z.literal('spacer') }),
  z.object({ kind: z.literal('pageBreak') }),
]);

const report = z.object({
  title: z.string(),
  subtitle: z.string().nullish().transform((value) => value ?? undefined),
  office: z.string().nullish().transform((value) => value ?? undefined),
  blocks: z.array(block),
});

export const dispatch = table({
  '/v1/reports/pdf': async ({ body }) => {
    const { title, subtitle, office, blocks } = report.parse(body);
    return new Binary(await buildPdf({ title, subtitle, office, blocks: blocks as PdfBlock[] }), MIME.pdf);
  },
});
