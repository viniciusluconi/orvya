import { z } from 'zod';
import { Errors } from '../core/errors';
import { DocxReadError, DocxVariablesError, fillDocx, inspectDocx, type DocxImage } from '../modules/documents/docx';
import { docxToPdf, pdfAvailable } from '../modules/documents/docx-pdf';
import { htmlToDocx, htmlToPdf } from '../modules/documents/html-export';
import { buildPiece } from '../modules/documents/piece';
import { base64, record } from '../http/schema';
import { Binary, MIME, table } from '../http/types';

const file = z.object({ fileBase64: base64 });
const piece = z.object({
  templateBase64: base64.nullish(),
  values: record(z.union([z.string(), z.number(), z.boolean(), z.null()]).transform((value) => (value === null ? '' : String(value)))),
  logo: z.object({ base64, extension: z.enum(['png', 'jpeg', 'gif']) }).nullish(),
  markup: z.string().min(1).max(200_000),
  office: z.object({
    name: z.string(),
    city: z.string(),
    dateLong: z.string(),
    footer: z.array(z.string()).max(6),
    signers: z.array(z.object({ name: z.string(), oab: z.string(), signs: z.enum(['ALL', 'WHEN_INDICATED']) })).max(10),
  }),
});
const html = z.object({ html: z.string(), title: z.string() });
const fill = z.object({
  templateBase64: base64,
  values: record(z.union([z.string(), z.number(), z.boolean(), z.null()]).transform((value) => (value === null ? '' : String(value)))),
  logo: z.object({ base64, extension: z.enum(['png', 'jpeg', 'gif']) }).nullish(),
});

/** Mesma tradução do `TemplatesService.inspect` do original: o erro aparece no campo `file`. */
function fileField<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof DocxReadError || error instanceof DocxVariablesError) throw Errors.field('file', error.message);
    throw error;
  }
}

export const dispatch = table({
  '/v1/documents/docx/inspect': ({ body }) => {
    const { fileBase64 } = file.parse(body);
    return fileField(() => inspectDocx(fileBase64));
  },
  '/v1/documents/docx/fill': async ({ body }) => {
    const { templateBase64, values, logo } = fill.parse(body);
    const image: DocxImage | null = logo ? { data: logo.base64, extension: logo.extension } : null;
    try {
      return new Binary(await fillDocx(templateBase64, new Map(Object.entries(values)), async () => image), MIME.docx);
    } catch (error) {
      if (error instanceof DocxReadError || error instanceof DocxVariablesError) throw Errors.rule('INVALID_TEMPLATE', error.message);
      throw error;
    }
  },
  // Peça do Assistente na marcação da base jurídica (11.3), no timbrado do escritório (11.7).
  '/v1/documents/piece': async ({ body }) => {
    const input = piece.parse(body);
    try {
      const result = await buildPiece({
        template: input.templateBase64 ?? null,
        values: new Map(Object.entries(input.values)),
        logo: input.logo ? { data: input.logo.base64, extension: input.logo.extension } : null,
        markup: input.markup,
        office: input.office,
      });
      return { docxBase64: result.docx.toString('base64'), warnings: result.warnings };
    } catch (error) {
      if (error instanceof DocxReadError || error instanceof DocxVariablesError) throw Errors.rule('INVALID_TEMPLATE', error.message);
      throw error;
    }
  },
  '/v1/documents/docx/pdf': async ({ body }) => {
    const { fileBase64 } = file.parse(body);
    return new Binary(await docxToPdf(fileBase64), MIME.pdf);
  },
  '/v1/documents/capabilities': async () => ({ pdf: await pdfAvailable() }),
  '/v1/documents/html/pdf': async ({ body }) => {
    const input = html.parse(body);
    return new Binary(await htmlToPdf(input.html, input.title), MIME.pdf);
  },
  '/v1/documents/html/docx': async ({ body }) => {
    const input = html.parse(body);
    return new Binary(await htmlToDocx(input.html, input.title), MIME.docx);
  },
});
