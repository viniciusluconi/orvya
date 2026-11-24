import { z } from 'zod';
import { mergeBoletos, type BoletoItem } from '../modules/asaas/boletos';
import { efiReceipt } from '../modules/efi/receipt';
import { splitPdf } from '../modules/pdf/split';
import { base64, nullableString } from '../http/schema';
import { Binary, MIME, table } from '../http/types';

const receipt = z.object({
  line: z.object({
    sourceLabel: z.string(),
    statusLabel: nullableString,
    amount: z.union([z.string(), z.number()]).transform(String),
    dateOnly: z.boolean(),
    date: z.string(),
    occurredAt: z.string(),
    direction: z.enum(['IN', 'OUT']),
    counterpartName: nullableString,
    counterpartDoc: nullableString,
    counterpartBank: nullableString,
    description: nullableString,
    endToEndId: nullableString,
    txid: nullableString,
    chargeId: nullableString,
  }),
  officeName: nullableString,
  accountName: z.string(),
});

const item = z.union([
  z.object({ id: z.string(), pdfBase64: base64 }).transform(({ id, pdfBase64 }) => ({ id, pdf: pdfBase64 })),
  z.object({
    id: z.string(),
    simulated: z.object({
      payment: z.object({ id: z.string(), value: z.number(), dueDate: z.string(), description: z.string().nullish() }),
      customer: z.string(),
      line: z.string(),
    }),
  }),
]);

export const dispatch = table({
  '/v1/pdf/efi-receipt': async ({ body }) => {
    const { line, officeName, accountName } = receipt.parse(body);
    return new Binary(await efiReceipt(line, officeName, accountName), MIME.pdf);
  },
  '/v1/pdf/boletos': async ({ body }) => {
    const { items } = z.object({ items: z.array(item).min(1) }).parse(body);
    const { pdf, failed } = await mergeBoletos(items as BoletoItem[]);
    return { pdfBase64: pdf.toString('base64'), failed };
  },
  // Segmentador de PDF dos cálculos previdenciários: intervalos de páginas, cada um num PDF.
  '/v1/pdf/split': async ({ body }) => {
    const { pdfBase64, ranges } = z
      .object({
        pdfBase64: base64,
        ranges: z.array(z.object({ from: z.number().int().min(1), to: z.number().int().min(1) })).min(1).max(60),
      })
      .parse(body);
    const { totalPages, segments } = await splitPdf(pdfBase64, ranges);
    return { totalPages, segments: segments.map(({ from, to, pages, pdf }) => ({ from, to, pages, pdfBase64: pdf.toString('base64') })) };
  },
});
