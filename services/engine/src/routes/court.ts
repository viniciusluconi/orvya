import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import {
  searchApiAccountUpdateSchema,
  searchApiCaptchaUpdateSchema,
  searchApiCourtUpdateSchema,
  searchApiTrtUpdateSchema,
  searchApiPeriodSchema,
  searchApiQuerySchema,
  searchApiSourceSchema,
  searchApiSourceUpdateSchema,
} from '@orvya/shared';
import { z } from 'zod';
import { Ctx, type RequestCtx } from '../core/context';
import { Errors } from '../core/errors';
import { courtRuntime } from '../court/runtime';
import { HttpError, toErrorResponse } from '../http/errors';
import { nullableDate, nullableString, optionalBoolean, optionalObject, optionalString, record } from '../http/schema';
import { Binary, STREAMED, type Dispatch, type EngineRequest } from '../http/types';
import { collectAlerts } from '../modules/alerts/alerts.service';
import { withCourtName, type CourtCollectionOptions, type CourtLawsuit, type CourtSearchOptions, type OabSearchGaps } from '../modules/matters/court-data.provider';
import type { PublicationSearchRef } from '../modules/publications/publication.provider';
import { oabPreview } from '../modules/search-api/oab-preview';
import {
  listCourtDocuments,
  listCourtDocumentsBatch,
  openCourtDocument,
  type CourtDocumentBatch,
  type CourtDocumentRef,
} from '../modules/search-api/engine/server/publicCourts/courtDocuments';
import { PublicCourtError } from '../modules/search-api/engine/server/publicCourts/types';

const context = optionalObject(
  z.object({
    requestId: optionalString,
    ip: optionalString,
    userAgent: optionalString,
    userId: optionalString,
    userName: optionalString,
    tenantId: optionalString,
    platformRole: z.enum(['NONE', 'SUPPORT', 'SUPER_ADMIN']).nullish().transform((value) => value ?? undefined),
    sessionId: optionalString,
    impersonatedBy: optionalString,
    impersonationMode: optionalString,
    member: z.object({ profile: optionalString }).passthrough().nullish().transform((value) => value ?? undefined),
  }),
);

const stopped = () => Errors.conflict('SEARCH_STOPPED', 'A execução desta busca foi pausada ou removida.');

/** Executa no `Ctx` do original, com o escritório e o usuário informados pelo Laravel. */
function inContext<T>(input: z.output<typeof context>, work: () => T): T {
  const ctx = (input ?? {}) as Omit<RequestCtx, 'requestId'> & { requestId?: string };
  return Ctx.run({ ...ctx, requestId: ctx.requestId ?? `engine_${randomUUID()}` }, work);
}

// ---------- /v1/court/provider/<método> ----------

const searchOptions = optionalObject(
  z.object({
    idempotencyKey: optionalString,
    selectedSource: optionalBoolean,
    modalityId: z.string().nullish(),
    parameters: record(z.string()).nullish().transform((value) => value ?? undefined),
    resumeSearchId: z.string().nullish(),
    grade: z.enum(['G1', 'G2', 'TR', 'SUP']).nullish().transform((value) => value ?? undefined),
    automatic: optionalBoolean,
    assertActive: optionalObject(z.object({ lawsuitMonitorId: z.string(), attempt: z.number().int() })),
  }),
);

const providerBody = {
  searchByCnj: z.object({ context, cnj: z.string(), courtCode: nullableString, options: searchOptions }),
  searchByOab: z.object({ context, oabNumber: z.string(), uf: z.string(), courtCode: nullableString, since: nullableDate, options: searchOptions, stream: optionalBoolean }),
  fetchMovements: z.object({ context, cnj: z.string(), courtCode: nullableString, since: nullableDate, options: searchOptions }),
};

/** As funções de `CourtSearchOptions` não cruzam o HTTP: aqui viram consulta ao banco e eventos da resposta. */
function searchHooks(request: EngineRequest, raw: z.output<typeof searchOptions>, onResults?: (items: CourtLawsuit[]) => Promise<void>) {
  const { assertActive: active, ...options } = raw ?? {};
  return {
    ...options,
    onAccepted: async () => undefined,
    ...(onResults ? { onResults } : {}),
    assertActive: async () => {
      if (request.signal.aborted) throw stopped();
      if (!active) return;
      const found = await courtRuntime().prisma.admin.lawsuitMonitor.findFirst({
        where: { id: active.lawsuitMonitorId, tenantId: Ctx.tenantId(), searchAttempt: active.attempt, pausedAt: null },
        select: { id: true },
      });
      if (!found) throw stopped();
    },
  };
}

function writer(res: ServerResponse) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  return (event: unknown) => {
    if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`);
  };
}

async function provider(method: string, request: EngineRequest): Promise<unknown> {
  const { provider: court } = courtRuntime();
  // O juízo sai no formato do app (`withCourtName`) em tudo o que volta ao Laravel.
  if (method === 'searchByCnj') {
    const input = providerBody.searchByCnj.parse(request.body);
    return inContext(input.context, async () => {
      const found = await court.searchByCnj(input.cnj, input.courtCode, searchHooks(request, input.options) as CourtSearchOptions);
      return { result: found ? withCourtName(found) : found };
    });
  }
  if (method === 'searchByOab') {
    const input = providerBody.searchByOab.parse(request.body);
    let gaps: OabSearchGaps | null = null;
    const onGaps = (value: OabSearchGaps) => {
      gaps = value;
    };
    if (!input.stream) {
      return inContext(input.context, async () => {
        const options = { ...searchHooks(request, input.options), onGaps } as CourtSearchOptions;
        const result = await court.searchByOab(input.oabNumber, input.uf, input.courtCode, input.since, options);
        return { result: result.map(withCourtName), gaps };
      });
    }
    const send = writer(request.res);
    const onResults = async (lawsuits: CourtLawsuit[]) => send({ event: 'results', lawsuits: lawsuits.map(withCourtName) });
    try {
      const result = await inContext(input.context, () =>
        court.searchByOab(input.oabNumber, input.uf, input.courtCode, input.since, { ...searchHooks(request, input.options, onResults), onGaps } as CourtSearchOptions),
      );
      send({ event: 'result', result: result.map(withCourtName), gaps });
    } catch (error) {
      send({ event: 'error', error: toErrorResponse(error).error });
    }
    request.res.end();
    return STREAMED;
  }
  if (method === 'fetchMovements') {
    const input = providerBody.fetchMovements.parse(request.body);
    return inContext(input.context, async () => {
      let snapshot: CourtLawsuit | null = null;
      const options = {
        ...searchHooks(request, input.options),
        onSnapshot: (lawsuit: CourtLawsuit) => {
          snapshot = withCourtName(lawsuit);
        },
      } as CourtCollectionOptions;
      return { result: await court.fetchMovements(input.cnj, input.courtCode, input.since, options), snapshot };
    });
  }
  throw new HttpError(404, 'NOT_FOUND', 'Método não encontrado.');
}

// ---------- /v1/court/publications/<método> ----------

const publicationSearch = z
  .object({
    id: z.string(),
    kind: z.string(),
    name: z.string(),
    oabNumber: nullableString,
    oabUf: nullableString,
    scope: z.string(),
    states: z.array(z.string()),
    personKind: optionalString,
  })
  .transform((search) => search as PublicationSearchRef);

async function publications(method: string, request: EngineRequest): Promise<unknown> {
  const runtime = courtRuntime();
  if (method === 'fetchNew') {
    const input = z.object({ context, search: publicationSearch, since: nullableDate }).parse(request.body);
    return inContext(input.context, async () => ({ result: await runtime.publications.fetchNew(input.search, input.since) }));
  }
  if (method === 'oabPreview') {
    // Busca pública pela OAB: só contagens, na fila de baixa prioridade do DJEN.
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
    const input = z
      .object({ oabNumber: z.string().regex(/^\d{1,7}$/), uf: z.string().regex(/^[A-Z]{2}$/), since: day, until: day, maxPages: z.number().int().min(1).max(30) })
      .parse(request.body);
    return { result: await oabPreview(input) };
  }
  throw new HttpError(404, 'NOT_FOUND', 'Método não encontrado.');
}

// ---------- /v1/court/admin/<método> ----------

const period = searchApiPeriodSchema;
const page = searchApiQuerySchema.shape.page;
const limit = searchApiQuerySchema.shape.pageSize;
const slug = z.string();
const kind = searchApiSourceSchema;
const grade = z.enum(['G1', 'G2', 'TR', 'SUP']).optional();

/** Só estes métodos, nesta forma: são os que o `search-api.controller.ts` do original expunha. */
const adminMethods: Record<string, (args: unknown[]) => unknown> = {
  availability: () => courtRuntime().searchApi.availability(),
  overview: ([p]) => courtRuntime().searchApi.overview(period.parse(p)),
  board: ([p]) => courtRuntime().searchApi.board(period.parse(p)),
  egress: () => courtRuntime().searchApi.egress(),
  publicStatus: () => courtRuntime().searchApi.publicStatus(),
  publicCoverage: () => courtRuntime().searchApi.publicCoverage(),
  detail: ([s, p]) => courtRuntime().searchApi.detail(slug.parse(s), period.parse(p)),
  events: ([s, p, l]) => courtRuntime().searchApi.events(slug.parse(s), page.parse(p), limit.parse(l)),
  credentials: () => courtRuntime().searchApi.credentials(),
  coverage: () => courtRuntime().searchApi.coverage(),
  captcha: ([p]) => courtRuntime().searchApi.captcha(period.parse(p)),
  captchaSolves: ([p, l]) => courtRuntime().searchApi.captchaSolves(page.parse(p), limit.parse(l)),
  saveCaptcha: ([input]) => courtRuntime().searchApi.saveCaptcha(searchApiCaptchaUpdateSchema.strict().parse(input)),
  testCaptcha: () => courtRuntime().searchApi.testCaptcha(),
  clearCaptcha: () => courtRuntime().searchApi.clearCaptcha(),
  saveCourt: ([s, input]) => courtRuntime().searchApi.saveCourt(slug.parse(s), searchApiCourtUpdateSchema.strict().parse(input)),
  trts: ([p]) => courtRuntime().searchApi.trts(period.parse(p)),
  saveTrts: ([input]) => courtRuntime().searchApi.saveTrts(searchApiTrtUpdateSchema.strict().parse(input)),
  testCourt: ([s, g]) => courtRuntime().searchApi.testCourt(slug.parse(s), grade.parse(g ?? undefined)),
  account: ([s, operation, input]) => {
    const op = z.enum(['save', 'delete', 'test']).parse(operation);
    return courtRuntime().searchApi.account(slug.parse(s), op, op === 'save' ? searchApiAccountUpdateSchema.strict().parse(input) : undefined);
  },
  source: ([k]) => courtRuntime().searchApi.source(kind.parse(k)),
  saveSource: ([k, input]) => courtRuntime().searchApi.saveSource(kind.parse(k), searchApiSourceUpdateSchema.parse(input)),
  testSource: ([k]) => courtRuntime().searchApi.testSource(kind.parse(k)),
  removeSource: ([k]) => courtRuntime().searchApi.removeSource(kind.parse(k)),
  restart: ([k]) => courtRuntime().searchApi.restart(kind.parse(k)),
  jobStatus: ([id]) => courtRuntime().searchApi.jobStatus(z.string().parse(id)),
  dailyRun: () => courtRuntime().searchApi.dailyRun(),
  catalog: () => courtRuntime().searchApi.catalog(),
  weeklyOabRerun: () => courtRuntime().searchApi.weeklyOabRerun(),
};

async function admin(method: string, request: EngineRequest): Promise<unknown> {
  if (!Object.hasOwn(adminMethods, method)) throw new HttpError(404, 'NOT_FOUND', 'Método não encontrado.');
  const input = z.object({ context, args: z.array(z.unknown()).default([]) }).parse(request.body);
  return inContext(input.context, async () => ({ result: (await adminMethods[method](input.args)) ?? null }));
}

// ---------- /v1/court/documents/<método> ----------

const documentRef = z.object({
  system: z.enum(['PROJUDI', 'EPROC']),
  grade: z.enum(['G1', 'G2']),
  digits: z.string().regex(/^\d{20}$/),
  sequence: z.number().int().positive(),
});

/** Erro do tribunal na abertura de documento: a mensagem do conector chega à tela do usuário. */
function documentError(error: unknown): never {
  if (!(error instanceof PublicCourtError)) throw error;
  const status = error.code === 'NOT_FOUND' ? 404 : error.code === 'DISABLED' || error.code === 'NOT_SUPPORTED' ? 422 : 503;
  throw new HttpError(status, `COURT_${error.code}`, error.message);
}

async function documents(name: string, request: EngineRequest): Promise<unknown> {
  if (name === 'list') {
    const input = z.object({ ref: documentRef }).parse(request.body);
    try {
      return { items: await listCourtDocuments(input.ref as CourtDocumentRef) };
    } catch (error) {
      documentError(error);
    }
  }
  // Vários andamentos do mesmo processo numa abertura só (a lista da aba Andamentos, já aberta ao entrar).
  if (name === 'list-many') {
    const input = z
      .object({ batch: documentRef.omit({ sequence: true }).extend({ sequences: z.array(z.number().int().positive()).min(1).max(100) }) })
      .parse(request.body);
    try {
      return { items: await listCourtDocumentsBatch(input.batch as CourtDocumentBatch) };
    } catch (error) {
      documentError(error);
    }
  }
  if (name === 'open') {
    const input = z.object({ ref: documentRef, id: z.string().min(1).max(200) }).parse(request.body);
    try {
      const file = await openCourtDocument(input.ref as CourtDocumentRef, input.id);
      return new Binary(file.bytes, file.contentType, { 'X-Document-Name': encodeURIComponent(file.filename) });
    } catch (error) {
      documentError(error);
    }
  }
  throw new HttpError(404, 'NOT_FOUND', 'Método não encontrado.');
}

// ---------- /v1/court/jobs/<nome> ----------

async function jobs(name: string, request: EngineRequest): Promise<unknown> {
  const input = z.object({ context, data: record(z.unknown()).nullish() }).parse(request.body);
  const { jobs: registry } = courtRuntime();
  return inContext(input.context, () => collectAlerts(() => registry.runNow(name, input.data ?? {})));
}

export const dispatch: Dispatch = (request) => {
  const [, version, area, group, name, extra] = request.path.split('/');
  if (version !== 'v1' || area !== 'court' || !group || !name || extra !== undefined) throw new HttpError(404, 'NOT_FOUND', 'Rota não encontrada.');
  switch (group) {
    case 'provider':
      return provider(name, request);
    case 'publications':
      return publications(name, request);
    case 'admin':
      return admin(name, request);
    case 'jobs':
      return jobs(name, request);
    case 'documents':
      return documents(name, request);
    default:
      throw new HttpError(404, 'NOT_FOUND', 'Rota não encontrada.');
  }
};
