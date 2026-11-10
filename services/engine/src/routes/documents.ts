import { z } from 'zod';
import { Errors } from '../core/errors';
import { assertPassiveDocx, DocxReadError, DocxVariablesError, fillDocx, inspectDocx, type DocxImage } from '../modules/documents/docx';
import { docxToPdf, pdfAvailable } from '../modules/documents/docx-pdf';
import { htmlToDocx, htmlToPdf } from '../modules/documents/html-export';
import { base64, record } from '../http/schema';
import { Binary, MIME, table } from '../http/types';

const file = z.object({ fileBase64: base64 });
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
  '/v1/documents/docx/validate': ({ body }) => {
    const { fileBase64 } = file.parse(body);
    fileField(() => assertPassiveDocx(fileBase64));
    return { ok: true };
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
