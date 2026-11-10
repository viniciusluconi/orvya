import { AsyncLocalStorage } from 'node:async_hooks';
import { inflateSync } from 'node:zlib';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream, type PDFObject } from 'pdf-lib';
import ByteStream from 'pdf-lib/cjs/core/parser/ByteStream';
import { SIGNATURE_MAX_BYTES, SIGNATURE_MAX_PAGES } from '@orvya/shared';
import { Errors } from '../../core/errors';
const badRequest = (message: string) => Errors.rule('SIGNATURE_INVALID', message);
import { docxToPdf } from '../documents/docx-pdf';

/**
 * Preparação do PDF apresentado aos signatários (artefato `PREPARED`), portada do ODSign
 * (`engine/files/pdf-sanitize.ts › higienizarPdf`, JOB-110): DOCX vira PDF pelo conversor de
 * Documentos; o PDF é reescrito sem JavaScript, `/OpenAction`, `/AA`, ações perigosas, arquivos
 * embutidos e XFA, com os formulários achatados, e salvo sem object streams (o selo PAdES é
 * incremental). O original nunca é regravado. `pages` traz o tamanho de cada página como exibida
 * (CropBox com `/Rotate`), o mesmo espaço dos campos.
 */

export type PageSize = { w: number; h: number };

/** Ações que executam código, abrem programas ou enviam dados. */
const DANGEROUS = new Set([
  'JavaScript',
  'Launch',
  'SubmitForm',
  'ImportData',
  'ResetForm',
  'Rendition',
  'Movie',
  'Sound',
  'GoToE',
  'RichMediaExecute',
]);
const N = (s: string) => PDFName.of(s);
const nameOf = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : undefined);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Total descompactado ao abrir um PDF: bem acima do que a estrutura de um arquivo de 25 MB precisa. */
export const PDF_MAX_INFLATED_BYTES = 100 * 1024 * 1024;
const INFLATE_CHUNK = 1024 * 1024;
const inflation = new AsyncLocalStorage<{ left: number; exceeded: boolean }>();
class PdfInflationError extends Error {}

/**
 * O pdf-lib descompacta object streams e xref streams ao abrir, sem limite e em memória: um arquivo
 * pequeno derrubaria o processo. Este é o único ponto por onde passam, em qualquer filtro ou cadeia
 * de filtros, e o orçamento vale só dentro de `openPdf`. Os demais streams não são lidos aqui.
 */
const decodeUnbounded = ByteStream.fromPDFRawStream;
const FLATE = new Set(['FlateDecode', 'Fl']);
const filterNames = (dict: PDFDict) => {
  const f = dict.get(N('Filter'));
  if (f instanceof PDFArray) return f.asArray().map(nameOf);
  return f ? [nameOf(f)] : [];
};
/**
 * O FlateStream do pdf-lib descomprime um bloco deflate inteiro antes de devolver o primeiro chunk: um único
 * bloco gigante passava pelo teto acima (REV-DOC-01). A sondagem pelo zlib nativo para no orçamento restante.
 * Flate depois de outro filtro não tem sondagem possível sem decodificar o anterior: recusado (raro em object
 * e xref streams, que são os únicos streams lidos aqui).
 */
function assertFlateWithinBudget(raw: Parameters<typeof decodeUnbounded>[0], budget: { left: number; exceeded: boolean }) {
  const filters = filterNames(raw.dict);
  const at = filters.findIndex((f) => f !== undefined && FLATE.has(f));
  if (at < 0) return;
  const fail = () => { budget.exceeded = true; throw new PdfInflationError(); };
  if (at > 0) fail();
  try {
    inflateSync(raw.contents, { maxOutputLength: Math.max(1, budget.left + 1) });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') fail();
    // Dado corrompido: o pdf-lib decide como antes, com o teto por chunk abaixo.
  }
}
ByteStream.fromPDFRawStream = (raw) => {
  const budget = inflation.getStore();
  if (!budget) return decodeUnbounded(raw);
  if (budget.exceeded) throw new PdfInflationError();
  assertFlateWithinBudget(raw, budget);
  const stream = decodePDFRawStream(raw);
  const chunks: Uint8Array[] = [];
  for (let chunk = stream.getBytes(INFLATE_CHUNK); chunk.length; chunk = stream.getBytes(INFLATE_CHUNK)) {
    budget.left -= chunk.length;
    if (budget.left < 0) {
      budget.exceeded = true;
      throw new PdfInflationError();
    }
    chunks.push(Buffer.from(chunk));
  }
  return ByteStream.of(Buffer.concat(chunks));
};

export async function openPdf(bytes: Uint8Array): Promise<PDFDocument> {
  const budget = { left: PDF_MAX_INFLATED_BYTES, exceeded: false };
  try {
    const doc = await inflation.run(budget, () =>
      PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false }),
    );
    // Com `throwOnInvalidObject: false` o parser engole o erro e segue: a marca é o que vale.
    if (budget.exceeded) throw new PdfInflationError();
    return doc;
  } catch (e) {
    if (e instanceof PdfInflationError)
      throw badRequest('O PDF excede o limite de conteúdo compactado. Gere o arquivo novamente.');
    if (
      /encrypt/i.test((e as Error)?.message ?? '') ||
      (e as Error)?.constructor?.name === 'EncryptedPDFError'
    )
      throw badRequest('PDF protegido por senha. Envie um PDF sem senha.');
    throw badRequest('PDF corrompido ou ilegível.');
  }
}

/** Tamanho das páginas como exibidas (CropBox com `/Rotate`), em pontos. */
export function pageSizes(doc: PDFDocument): PageSize[] {
  return doc.getPages().map((p) => {
    const { width, height } = p.getCropBox();
    const rot = ((p.getRotation().angle % 360) + 360) % 360;
    const swap = rot === 90 || rot === 270;
    return { w: round2(swap ? height : width), h: round2(swap ? width : height) };
  });
}

export async function sanitizePdf(bytes: Uint8Array): Promise<{ pdf: Uint8Array; pages: PageSize[] }> {
  const doc = await openPdf(bytes);
  const count = doc.getPageCount();
  if (count === 0) throw badRequest('O PDF não possui páginas.');
  if (count > SIGNATURE_MAX_PAGES) throw badRequest(`O PDF tem mais de ${SIGNATURE_MAX_PAGES} páginas.`);
  const cat = doc.catalog;
  for (const k of ['OpenAction', 'AA', 'URI']) cat.delete(N(k));
  const names = cat.lookupMaybe(N('Names'), PDFDict);
  if (names) for (const k of ['JavaScript', 'EmbeddedFiles']) names.delete(N(k));

  // Formulários: as aparências viram conteúdo da página; XFA sai.
  const acro = cat.lookupMaybe(N('AcroForm'), PDFDict);
  if (acro) {
    acro.delete(N('XFA'));
    try {
      const form = doc.getForm();
      if (form.getFields().length) form.flatten({ updateFieldAppearances: true });
    } catch {
      // Formulário inválido: sai sem achatar.
    }
    cat.delete(N('AcroForm'));
  }

  for (const page of doc.getPages()) {
    const node = page.node;
    node.delete(N('AA'));
    const annots = node.lookupMaybe(N('Annots'), PDFArray);
    if (!annots) continue;
    const keep: PDFObject[] = [];
    for (let i = 0; i < annots.size(); i++) {
      const raw = annots.get(i);
      const a = raw instanceof PDFRef ? doc.context.lookup(raw) : raw;
      if (!(a instanceof PDFDict)) continue;
      const sub = nameOf(a.get(N('Subtype')));
      if (['Widget', 'Screen', 'RichMedia', 'Movie', 'Sound', 'FileAttachment'].includes(sub ?? '')) continue;
      a.delete(N('AA'));
      const act = a.lookupMaybe(N('A'), PDFDict);
      if (act && DANGEROUS.has(nameOf(act.get(N('S'))) ?? '')) a.delete(N('A'));
      keep.push(raw);
    }
    if (keep.length !== annots.size()) {
      if (keep.length) node.set(N('Annots'), doc.context.obj(keep));
      else node.delete(N('Annots'));
    }
  }

  // Varredura final: nenhuma chave /JS, /AA, /OpenAction nem ação perigosa sobrevive.
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFStream ? obj.dict : obj instanceof PDFDict ? obj : null;
    if (!dict) continue;
    for (const k of ['JS', 'AA', 'OpenAction']) dict.delete(N(k));
    const s = nameOf(dict.get(N('S')));
    if (s && DANGEROUS.has(s) && nameOf(dict.get(N('Type'))) !== 'Annot') {
      dict.set(N('S'), N('GoTo'));
      dict.set(N('D'), doc.context.obj([]));
    }
    const type = nameOf(dict.get(N('Type')));
    if (type === 'EmbeddedFile' || type === 'Filespec') dict.delete(N('EF'));
  }

  const pages = pageSizes(doc);
  doc.setProducer('Orvya');
  const pdf = await doc.save({
    useObjectStreams: false,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  if (pdf.length > SIGNATURE_MAX_BYTES) throw badRequest('O PDF preparado excede 25 MB.');
  return { pdf, pages };
}

/**
 * Documentos preparados em um PDF só, na ordem recebida: é o que o signatário lê, sem sumário nem
 * marca de onde cada documento começa. A página mantém tamanho, `/Rotate` e CropBox do documento.
 */
export async function combinePreparedPdfs(files: Uint8Array[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const file of files) {
    const source = await openPdf(file);
    for (const page of await doc.copyPages(source, source.getPageIndices())) doc.addPage(page);
  }
  doc.setProducer('Orvya');
  return doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
}

/** Arquivo do documento (PDF ou DOCX) → PDF preparado. */
export async function prepareSignaturePdf(source: Buffer, name: string) {
  if (source.length > SIGNATURE_MAX_BYTES) throw badRequest('O arquivo excede 25 MB.');
  const isDocx = /\.docx$/i.test(name);
  if (!isDocx && !/\.pdf$/i.test(name)) throw badRequest('Selecione um documento PDF ou DOCX.');
  const bytes = isDocx ? await docxToPdf(source) : source;
  if (!bytes.subarray(0, 1024).includes(Buffer.from('%PDF-')))
    throw badRequest('Selecione um PDF ou DOCX válido.');
  return sanitizePdf(bytes);
}
