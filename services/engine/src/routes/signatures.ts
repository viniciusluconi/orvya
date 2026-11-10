import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { AppError, Errors } from '../core/errors';
import { authPoints, composeSignatureDocument, composeSignatureReport, type ComposeInput, type ComposeSigner } from '../modules/signatures/compose';
import { canonicalJson, evidenceHash, genesisHash, stableNumbers, verifyChain } from '../modules/signatures/evidence';
import { evidenceLog } from '../modules/signatures/evidence-log';
import { analyzeIdPhoto, classifyIdText, idPhotoProblem, type IdDocumentAnalysis } from '../modules/signatures/id-document';
import { decodeImage } from '../modules/signatures/images';
import { combinePreparedPdfs, openPdf, pageSizes, prepareSignaturePdf, sanitizePdf } from '../modules/signatures/pdf';
import { base64, isoDate, nullableDate, nullableNumber, nullableString, optionalBase64, optionalBoolean, optionalString, record } from '../http/schema';
import { Binary, MIME, table } from '../http/types';

const idPhoto = z.object({
  side: z.enum(['FRONT', 'BACK']),
  sha256: z.string(),
  uploadedAt: isoDate,
  image: optionalBase64,
  reduced: optionalBoolean,
});

const composeSigner = z.object({
  name: z.string(),
  email: nullableString,
  cpf: nullableString,
  birthDate: nullableDate,
  status: z.string(),
  delivery: z.string(),
  group: z.number(),
  viewedAt: nullableDate,
  signedAt: nullableDate,
  refusedAt: nullableDate,
  refusalReason: nullableString,
  signedIp: nullableString,
  signedUserAgent: nullableString,
  consentSha256: nullableString,
  consentVersion: nullableString,
  signedLocationStatus: nullableString,
  signedLatitude: nullableNumber,
  signedLongitude: nullableNumber,
  signedLocationAccuracy: nullableNumber,
  codeVerifiedAt: nullableDate,
  signatureImage: optionalBase64,
  signatureImageSha256: nullableString,
  initialsImage: optionalBase64,
  initialsImageSha256: nullableString,
  requireIdPhotos: z.boolean(),
  idPhotos: z.array(idPhoto).default([]),
  geo: z.object({ address: nullableString, map: optionalBase64 }).nullish().transform((value) => value ?? null),
});

const composeInput = z.object({
  envelopeId: z.string(),
  title: z.string(),
  publicCode: z.string(),
  officeName: z.string(),
  createdAt: isoDate,
  sentAt: nullableDate,
  completedAt: isoDate,
  originalSha256: z.string(),
  preparedSha256: z.string(),
  presentedSha256: optionalString,
  documents: z.array(z.object({ title: z.string(), publicCode: z.string(), originalSha256: z.string(), preparedSha256: z.string() })).nullish().transform((value) => value ?? undefined),
  sequential: z.boolean(),
  signers: z.array(composeSigner),
  fields: z.array(z.object({ signerIndex: z.number().int(), type: z.string(), page: z.number().int(), x: z.number(), y: z.number(), w: z.number(), h: z.number(), value: nullableString })).default([]),
  chainIntact: z.boolean(),
  verifyUrl: z.string(),
  seal: z.object({ level: z.string(), holder: z.string(), icpBrasil: z.boolean(), isTest: z.boolean(), tsa: z.boolean() }),
  events: z.array(z.object({ at: isoDate, message: z.string() })).default([]),
});

const pdfFile = z.object({ pdfBase64: base64 });
const compose = z.object({ preparedBase64: base64, input: composeInput, maxBytes: z.number().int().positive().nullish() });
const report = z.object({ input: composeInput });

const evidenceBuild = z.object({
  envelopeId: z.string(),
  seq: z.number().int(),
  type: z.string(),
  actor: nullableString,
  occurredAt: z.string().nullish().transform((value, ctx) => {
    if (!value) return new Date();
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) ctx.addIssue({ code: 'custom', message: 'Data inválida.' });
    return date;
  }),
  prevHash: nullableString,
  payload: record(z.unknown()).nullish().transform((value) => value ?? {}),
  ip: nullableString,
  userAgent: nullableString,
});

const evidenceEvent = z.object({
  seq: z.number().int(),
  type: z.string(),
  actor: nullableString,
  payload: z.unknown(),
  occurredAt: isoDate,
  prevHash: z.string(),
  hash: z.string(),
});

const evidenceLogRequest = z.object({
  evidences: z.array(z.object({ type: z.string(), text: z.string(), actor: nullableString, ip: nullableString, payload: z.unknown(), occurredAt: isoDate })),
  publicCode: z.string(),
  originalSha256: optionalString,
  signers: z.array(z.object({ id: z.string(), name: z.string(), email: nullableString })),
  operators: record(z.string()).default({}),
  authPoints: record(z.array(z.string())).default({}),
});

const authPointsRequest = z.object({
  signer: z.object({
    delivery: z.string(),
    codeVerifiedAt: z.string().nullish(),
    birthDate: z.string().nullish(),
    cpf: z.string().nullish(),
    idPhotos: z.array(z.unknown()).nullish(),
    signatureImageSha256: z.string().nullish(),
    signedLocationStatus: z.string().nullish(),
  }),
});

const toPdf = (pdf: Uint8Array) => new Binary(pdf, MIME.pdf);
const asBase64 = (pdf: Uint8Array) => Buffer.from(pdf).toString('base64');

export const dispatch = table({
  '/v1/signatures/prepare': async ({ body }) => {
    const { fileBase64, name } = z.object({ fileBase64: base64, name: z.string() }).parse(body);
    const { pdf, pages } = await prepareSignaturePdf(fileBase64, name);
    return { pdfBase64: asBase64(pdf), pages };
  },
  '/v1/signatures/sanitize': async ({ body }) => {
    const { pdf, pages } = await sanitizePdf(pdfFile.parse(body).pdfBase64);
    return { pdfBase64: asBase64(pdf), pages };
  },
  '/v1/signatures/combine': async ({ body }) => {
    const { filesBase64 } = z.object({ filesBase64: z.array(base64).min(1) }).parse(body);
    return toPdf(await combinePreparedPdfs(filesBase64));
  },
  '/v1/signatures/pages': async ({ body }) => ({ pages: pageSizes(await openPdf(pdfFile.parse(body).pdfBase64)) }),
  '/v1/signatures/compose': async ({ body }) => {
    const { preparedBase64, input, maxBytes } = compose.parse(body);
    try {
      return toPdf(await composeSignatureDocument(preparedBase64, input as ComposeInput, maxBytes ?? Infinity));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw Errors.rule('SIGNATURE_COMPOSE_FAILED', (error as Error).message);
    }
  },
  '/v1/signatures/report': async ({ body }) => {
    const { input } = report.parse(body);
    try {
      return toPdf(await composeSignatureReport(input as ComposeInput));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw Errors.rule('SIGNATURE_COMPOSE_FAILED', (error as Error).message);
    }
  },
  '/v1/signatures/id-document/analyze': async ({ body }) => {
    const { imageBase64 } = z.object({ imageBase64: base64 }).parse(body);
    try {
      return await analyzeIdPhoto(imageBase64);
    } catch {
      throw Errors.upstream('Não foi possível conferir a foto agora. Tente novamente em instantes.');
    }
  },
  '/v1/signatures/id-document/problem': ({ body }) => {
    const { analysis, side, expectedCpf } = z
      .object({ analysis: z.object({}).passthrough(), side: z.enum(['FRONT', 'BACK']), expectedCpf: z.string().nullish() })
      .parse(body);
    return { problem: idPhotoProblem(analysis as unknown as IdDocumentAnalysis, side, expectedCpf) };
  },
  '/v1/signatures/id-document/classify': ({ body }) => classifyIdText(z.object({ text: z.string() }).parse(body).text),
  '/v1/signatures/image/decode': ({ body }) => {
    const { data, photo } = z.object({ data: z.string(), photo: z.boolean().optional() }).parse(body);
    const image = decodeImage(data, photo ?? false);
    return { base64: image.bytes.toString('base64'), mimeType: image.mimeType, size: image.bytes.length };
  },
  '/v1/signatures/png/validate': async ({ body }) => {
    const { imagesBase64 } = z.object({ imagesBase64: z.array(base64).min(1) }).parse(body);
    try {
      const doc = await PDFDocument.create();
      for (const png of imagesBase64) await doc.embedPng(png);
      return { valid: true };
    } catch {
      return { valid: false };
    }
  },
  '/v1/signatures/auth-points': ({ body }) => {
    const { signer } = authPointsRequest.parse(body);
    return { points: authPoints({ ...signer, idPhotos: signer.idPhotos ?? [] } as unknown as ComposeSigner) };
  },
  '/v1/signatures/evidence/build': ({ body }) => {
    const input = evidenceBuild.parse(body);
    const prevHash = input.prevHash ?? genesisHash(input.envelopeId);
    // Mesma montagem de `appendEvidence`: o valor gravado é o que entra no hash, depois da ida e volta pela JSON.
    const ip = input.ip?.slice(0, 100) ?? null;
    const userAgent = input.userAgent?.slice(0, 500) ?? null;
    const withRequest = { ...(ip !== null ? { ip } : {}), ...(userAgent !== null ? { userAgent } : {}), ...input.payload };
    const payload = JSON.parse(canonicalJson(stableNumbers(withRequest)));
    const hash = evidenceHash({ seq: input.seq, envelopeId: input.envelopeId, type: input.type, actor: input.actor, payload, occurredAt: input.occurredAt, prevHash });
    return { payload, ip, userAgent, occurredAt: input.occurredAt.toISOString(), prevHash, hash };
  },
  '/v1/signatures/evidence/verify': ({ body }) => {
    const { envelopeId, events } = z.object({ envelopeId: z.string(), events: z.array(evidenceEvent) }).parse(body);
    const brokenSeq = verifyChain(envelopeId, events);
    return { intact: brokenSeq === null, brokenSeq };
  },
  '/v1/signatures/evidence/log': ({ body }) => {
    const input = evidenceLogRequest.parse(body);
    const events = evidenceLog(input.evidences, {
      publicCode: input.publicCode,
      originalSha256: input.originalSha256,
      signers: input.signers,
      operators: new Map(Object.entries(input.operators)),
      authPoints: new Map(Object.entries(input.authPoints)),
    });
    return { events };
  },
});
