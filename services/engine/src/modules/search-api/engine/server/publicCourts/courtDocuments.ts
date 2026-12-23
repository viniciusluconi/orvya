import { createHash } from 'node:crypto';
import { gradeProfiles } from './courts';
import { getPublicCourtConfig, courtConcurrency } from './config';
import { eprocAccountDetailPage, eprocEventPages, projudiAccountDetail, type ProjudiAccountDetail } from './connectors';
import { accountKeyFor, withCourtAccount } from './courtAccount';
import { decodeEntities, htmlText, tableRows } from './html';
import { acquireCourtSlot } from './limiter';
import { eprocEventTable } from './parsers';
import { withProjudiAccount } from './projudiAccount';
import type { CourtSession, PageResponse } from './session';
import { PublicCourtError } from './types';

/**
 * Documentos dos andamentos do TJPR (Projudi e eproc), abertos na hora pela conta da plataforma, sem
 * gravar no armazenamento do Orvya. Os links do tribunal só valem dentro da sessão que os gerou (no
 * Projudi, o `_tj` é cifrado com a chave da sessão; no eproc, o `hash` assina a sessão; observado em
 * 17/12/2026), por isso o navegador do usuário não pode abri-los: o engine relê a página do processo,
 * acha o andamento pelo número (sequência do Projudi, evento do eproc) e devolve a lista ou o arquivo.
 */

export type CourtDocumentSystem = 'PROJUDI' | 'EPROC';

export type CourtDocumentRef = {
  system: CourtDocumentSystem;
  /** Instância do andamento: `G2` é o recurso (Projudi) ou o eproc do 2º grau. */
  grade: 'G1' | 'G2';
  /** Número do processo (ou do recurso, no 2º grau), só dígitos. */
  digits: string;
  /** Sequência do andamento no Projudi; número do evento no eproc. */
  sequence: number;
};

export type CourtDocumentItem = {
  /** Identificador estável na lista do andamento (o link do tribunal nunca sai do engine). */
  id: string;
  name: string;
  /** Tipo informado pelo tribunal ("pdf", "html", "mp3"…), quando houver. */
  type: string | null;
};

export type CourtDocumentFile = { bytes: Buffer; contentType: string; filename: string };

type Located = CourtDocumentItem & { open: (session: CourtSession) => Promise<CourtDocumentFile> };

/** Espera máxima pela vez no tribunal: é uma pessoa esperando com a tela aberta. */
const SLOT_WAIT_MS = 30_000;

/** Teto de páginas de andamentos do Projudi percorridas para achar a sequência (500 por página). */
const PROJUDI_PAGES = 20;
/** Teto de páginas de eventos do eproc depois da capa. */
const EPROC_PAGES = 20;

function itemId(index: number, name: string): string {
  return createHash('sha256').update(`${index}\u0000${name}`).digest('hex').slice(0, 16);
}

function safeFilename(name: string, type: string | null, contentType: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'documento';
  if (/\.[a-z0-9]{2,5}$/i.test(base)) return base;
  const extension =
    type && /^[a-z0-9]{2,5}$/i.test(type)
      ? type.toLowerCase()
      : /pdf/i.test(contentType)
        ? 'pdf'
        : /html/i.test(contentType)
          ? 'html'
          : null;
  return extension ? `${base}.${extension}` : base;
}

/** Arquivo lido pela sessão; HTML só é aceito quando o próprio documento é HTML (eproc). */
function fileOf(page: PageResponse, name: string, type: string | null, acceptHtml: boolean): CourtDocumentFile {
  if (page.bytes)
    return {
      bytes: page.bytes,
      contentType: page.contentType?.split(';')[0].trim() || 'application/octet-stream',
      filename: safeFilename(name, type, page.contentType ?? ''),
    };
  if (!acceptHtml || !page.text.trim())
    throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal não devolveu o documento.');
  // O texto já foi convertido para UTF-8: a declaração original (ISO-8859-1) estragaria os acentos do arquivo salvo.
  const html = page.text
    .replace(/^\s*<\?xml\b[^>]*\?>\s*/i, '')
    .replace(/(<meta\b[^>]*\bcharset\s*=\s*["']?)[\w-]+/gi, '$1utf-8');
  return {
    bytes: Buffer.from(html, 'utf8'),
    contentType: 'text/html; charset=utf-8',
    filename: safeFilename(name, 'html', 'text/html'),
  };
}

// ---------- Projudi ----------

type ProjudiRow = { sequence: number; hasFiles: boolean; ajax: { url: string; parameters: string } | null };

/** Linhas de andamento (`<tr id="mov…">`) com a sequência e a chamada que lista os arquivos. */
export function projudiMovementRows(html: string): ProjudiRow[] {
  const rows: ProjudiRow[] = [];
  const pattern = /<tr\b[^>]*\bid\s*=\s*["'](mov[^"']*)["'][^>]*>([\s\S]*?)(?=<tr\b|<\/table>)/gi;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    const [, id, body] = match;
    // Sequência: a primeira das células iniciais só com o número (a 1ª traz o ícone e o script da lista).
    const cells = [...body.matchAll(/<td\b[^>]*>([\s\S]*?)(?=<td\b|$)/gi)].slice(0, 3);
    const sequence = cells
      .map((cell) => htmlText(cell[1].replace(/<script[\s\S]*?<\/script>/gi, ' ')))
      .find((text) => /^\d{1,9}$/.test(text));
    if (!sequence) continue;
    const ajax = body.match(/AjaxJspTag\.HtmlContent\(\s*["']([^"']+)["'][\s\S]*?parameters:\s*["']([^"']*)["']/);
    rows.push({
      sequence: Number(sequence),
      hasFiles: !/SEMARQUIVO/i.test(id),
      ajax: ajax ? { url: decodeEntities(ajax[1]), parameters: decodeEntities(ajax[2]) } : null,
    });
  }
  return rows;
}

/**
 * Arquivos da lista do andamento (resposta da chamada da linha): nome e link de download. Cada linha traz
 * um menu em tabela aninhada antes do link (observado em 17/12/2026), por isso a leitura vai pelos links
 * `arquivo.do` com `class="link"`, e o rótulo é a primeira célula do trecho desde o link anterior.
 */
export function projudiFileLinks(html: string): { name: string; href: string; type: string | null }[] {
  const files: { name: string; href: string; type: string | null }[] = [];
  const pattern = /<a\b([^>]*\bhref\s*=\s*["']([^"']*\/arquivo\.do\?[^"']*)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let from = 0;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    const [, attrs, href, text] = match;
    if (!/\bclass\s*=\s*["'][^"']*\blink\b/i.test(attrs) && !/baixar/i.test(attrs)) continue;
    const segment = html.slice(from, match.index);
    from = match.index + match[0].length;
    const fileName = htmlText(text);
    // Linha do arquivo: o último `<tr>` do trecho que não é item do menu (`onclick`), e a 1ª célula dela.
    const rows = [...segment.matchAll(/<tr\b(?![^>]*onclick)[^>]*>/gi)];
    const rowStart = rows.length ? (rows[rows.length - 1].index ?? 0) : 0;
    const firstCell = segment.slice(rowStart).match(/<td\b[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? '';
    // Rótulo "19.1 Arquivo: Petição – Petição": o nome do arquivo ("online.pdf") só entra sem rótulo.
    const label = htmlText(firstCell.replace(/<script[\s\S]*?<\/script>/gi, ' ')).replace(/\bArquivo:\s*/i, '');
    const name = label && !/^\d+$/.test(label) ? label : fileName;
    files.push({
      name: (name || 'Documento').slice(0, 300),
      href: decodeEntities(href),
      type: fileName.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? null,
    });
  }
  return files;
}

/**
 * Abre o processo no Projudi uma vez e acha as linhas das sequências pedidas, percorrendo as páginas de andamentos
 * só enquanto faltar alguma (uma leitura serve para todos os andamentos da tela).
 */
async function projudiRows(
  session: CourtSession,
  ref: Pick<CourtDocumentRef, 'digits' | 'grade'>,
  sequences: readonly number[],
): Promise<{ detail: PageResponse; found: Map<number, ProjudiRow> }> {
  const opened: ProjudiAccountDetail = await projudiAccountDetail(session, ref.digits, { grade: ref.grade });
  const { detail, view, tabFields, signedIn } = opened;
  const wanted = new Set(sequences);
  const found = new Map<number, ProjudiRow>();
  const collect = (page: string) => {
    for (const row of projudiMovementRows(page)) if (wanted.has(row.sequence) && !found.has(row.sequence)) found.set(row.sequence, row);
  };
  let html = detail.text;
  collect(html);
  for (let number = 2; found.size < wanted.size && tabFields && number <= PROJUDI_PAGES && /arrowNextOn/.test(html); number++) {
    const page = await session.post(
      new URL(view.action, detail.url),
      [
        ...tabFields.filter(([name]) => name !== `${view.pages}PageNumber`),
        ['selectedIcon', view.movementsTab],
        [`${view.pages}PageNumber`, String(number)],
      ],
      { Referer: detail.url },
    );
    signedIn(page.text);
    html = page.text;
    collect(html);
  }
  return { detail, found };
}

/** Arquivos de uma linha do Projudi: a chamada da própria linha, na mesma sessão que abriu a página. */
async function projudiFiles(session: CourtSession, detail: PageResponse, row: ProjudiRow): Promise<Located[]> {
  if (!row.hasFiles || !row.ajax) return [];
  const fields = new URLSearchParams(row.ajax.parameters);
  const list = await session.post(new URL(row.ajax.url, detail.url), [...fields.entries()], {
    Referer: detail.url,
    'X-Requested-With': 'XMLHttpRequest',
  });
  // A lista é um trecho de HTML (sem o cabeçalho da sessão): `signedIn` não serve aqui. O login perdido
  // volta como a página de entrada inteira.
  if (/<form\b[^>]*logon|name\s*=\s*["']senha["']/i.test(list.text)) throw new PublicCourtError('LOGIN_REQUIRED');
  const files = projudiFileLinks(list.text);
  if (!files.length)
    throw new PublicCourtError('INVALID_RESPONSE', 'O Projudi não listou os arquivos do andamento.');
  return files.map((file, index) => ({
    id: itemId(index, file.name),
    name: file.name,
    type: file.type,
    open: async (current) => {
      const page = await current.file(new URL(file.href, list.url), { Referer: detail.url });
      return fileOf(page, file.name, file.type, false);
    },
  }));
}

async function projudiFind(session: CourtSession, ref: CourtDocumentRef): Promise<Located[]> {
  const { detail, found } = await projudiRows(session, ref, [ref.sequence]);
  const row = found.get(ref.sequence);
  if (!row) throw new PublicCourtError('NOT_FOUND', 'O andamento não foi encontrado no Projudi.');
  return projudiFiles(session, detail, row);
}

// ---------- eproc ----------

type EprocLink = { doc: string; name: string; type: string | null; href: string };

/** Documentos do evento na capa do eproc: links `acessar_documento` da linha do número do evento. */
export function eprocEventDocuments(html: string, sequence: number): EprocLink[] | null {
  const table = eprocEventTable(html);
  if (!table) return null;
  const row = tableRows(table).find((item) => htmlText(item.cells[0] ?? '') === String(sequence));
  if (!row) return null;
  const links: EprocLink[] = [];
  for (const anchor of row.cells.join(' ').matchAll(/<a\b([^>]*acao=acessar_documento[^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = anchor[1];
    const href = attrs.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    const url = decodeEntities(href);
    const doc = attrs.match(/data-doc\s*=\s*["']([^"']+)["']/i)?.[1] ?? new URL(url, 'https://x/').searchParams.get('doc');
    if (!doc || links.some((link) => link.doc === doc)) continue;
    const type = attrs.match(/data-mimetype\s*=\s*["']([^"']*)["']/i)?.[1]?.toLowerCase() || null;
    links.push({ doc, name: htmlText(anchor[2]) || 'Documento', type, href: url });
  }
  return links;
}

/**
 * Endereço do conteúdo na página do documento do eproc: no PDF, o `src` de um `<iframe>`; no documento em HTML
 * (certidão, despacho, decisão), a `url` de um `$.ajax` no script da página (observado em 23/12/2026).
 */
export function eprocDocumentContentUrl(html: string): string | null {
  const url = html.match(/["']([^"'\s<>]*\bacao=acessar_documento_implementacao\b[^"'\s<>]*)["']/i)?.[1];
  return url ? decodeEntities(url) : null;
}

/** Capa do processo no eproc, com a tabela de eventos e os links dos documentos de cada um. */
async function eprocDetail(session: CourtSession, ref: Pick<CourtDocumentRef, 'digits' | 'grade'>): Promise<PageResponse> {
  const def = gradeProfiles('TJPR', ref.grade, ref.digits, { useAccount: true })[0];
  if (!def) throw new PublicCourtError('NOT_SUPPORTED');
  return eprocAccountDetailPage(session, ref.digits, def);
}

function eprocLocated(detail: PageResponse, links: EprocLink[]): Located[] {
  return links.map((link) => ({
    id: link.doc,
    name: link.name,
    type: link.type,
    open: async (current) => {
      // A página do documento não traz o arquivo, só o endereço dele (`acessar_documento_implementacao`).
      const first = await current.file(new URL(link.href, detail.url), { Referer: detail.url });
      if (first.bytes) return fileOf(first, link.name, link.type, false);
      const content = eprocDocumentContentUrl(first.text);
      if (!content) throw new PublicCourtError('INVALID_RESPONSE', 'O eproc não abriu o documento.');
      const page = await current.file(new URL(content, first.url), { Referer: first.url });
      return fileOf(page, link.name, link.type, link.type === 'html');
    },
  }));
}

/** Documentos dos eventos pedidos: na capa e, só para os que faltarem, nas demais páginas de eventos. */
async function eprocEvents(
  session: CourtSession,
  ref: Pick<CourtDocumentRef, 'digits' | 'grade'>,
  sequences: readonly number[],
): Promise<Map<number, Located[]>> {
  const found = new Map<number, Located[]>();
  const collect = (page: PageResponse) => {
    for (const sequence of sequences) {
      const links = found.has(sequence) ? null : eprocEventDocuments(page.text, sequence);
      if (links) found.set(sequence, eprocLocated(page, links));
    }
    return found.size === new Set(sequences).size;
  };
  const detail = await eprocDetail(session, ref);
  if (collect(detail)) return found;
  for await (const page of eprocEventPages(session, detail, EPROC_PAGES)) if (collect(page)) break;
  return found;
}

async function eprocFind(session: CourtSession, ref: CourtDocumentRef): Promise<Located[]> {
  const documents = (await eprocEvents(session, ref, [ref.sequence])).get(ref.sequence);
  if (!documents) throw new PublicCourtError('NOT_FOUND', 'O evento não foi encontrado no eproc.');
  return documents;
}

// ---------- Entrada ----------

/** Vez no tribunal (prioridade de pessoa) e sessão da conta; a vaga é devolvida ao fim. */
async function inCourt<T>(ref: CourtDocumentRef, work: (session: CourtSession) => Promise<T>): Promise<T> {
  const court = ref.system === 'PROJUDI' ? 'TJPR_PROJUDI' : 'TJPR';
  const config = await getPublicCourtConfig(court);
  if (!config.enabled || !config.useAccount)
    throw new PublicCourtError('DISABLED', 'A consulta com a conta do tribunal está desligada.');
  const definition = gradeProfiles(court, ref.grade, ref.digits, { useAccount: true })[0];
  if (!definition) throw new PublicCourtError('NOT_SUPPORTED');
  const slot = await acquireCourtSlot(court, {
    intervalMs: config.intervalSeconds * 1000,
    waitMs: SLOT_WAIT_MS,
    concurrency: courtConcurrency(config, ref.grade),
    service: definition.service,
    priority: 'HIGH',
  });
  let failure: PublicCourtError | null = null;
  try {
    return ref.system === 'PROJUDI'
      ? await withProjudiAccount(work)
      : await withCourtAccount(accountKeyFor('TJPR', ref.grade), work);
  } catch (error) {
    if (error instanceof PublicCourtError) failure = error;
    throw error;
  } finally {
    await slot.release(
      failure && failure.code !== 'NOT_FOUND'
        ? { ok: false, code: failure.code, retryAfterMs: failure.retryAfterMs }
        : { ok: true },
      null,
    );
  }
}

function find(session: CourtSession, ref: CourtDocumentRef): Promise<Located[]> {
  return ref.system === 'PROJUDI' ? projudiFind(session, ref) : eprocFind(session, ref);
}

/** Documentos do andamento, lidos agora no tribunal. */
export async function listCourtDocuments(ref: CourtDocumentRef): Promise<CourtDocumentItem[]> {
  return inCourt(ref, async (session) =>
    (await find(session, ref)).map(({ id, name, type }) => ({ id, name, type })),
  );
}

/** Um documento do andamento, lido agora no tribunal e devolvido sem passar pelo disco. */
export async function openCourtDocument(ref: CourtDocumentRef, id: string): Promise<CourtDocumentFile> {
  return inCourt(ref, async (session) => {
    const item = (await find(session, ref)).find((entry) => entry.id === id);
    if (!item) throw new PublicCourtError('NOT_FOUND', 'O documento não está mais no andamento.');
    return item.open(session);
  });
}

/** Andamentos de um mesmo processo (sistema, instância e número), para listar numa só abertura. */
export type CourtDocumentBatch = Omit<CourtDocumentRef, 'sequence'> & { sequences: number[] };

/** `items` nulo: o andamento não foi achado ou a lista dele falhou (o backend não guarda em cache). */
export type CourtDocumentBatchItem = { sequence: number; items: CourtDocumentItem[] | null };

const plain = ({ id, name, type }: Located): CourtDocumentItem => ({ id, name, type });

/**
 * Documentos de vários andamentos do mesmo processo, numa só vez no tribunal: a página do processo é aberta uma
 * vez (no Projudi, mais uma chamada por andamento com arquivos; no eproc, a capa já traz todos os links). A falha de
 * um andamento não derruba os outros; a perda do login, sim.
 */
export async function listCourtDocumentsBatch(batch: CourtDocumentBatch): Promise<CourtDocumentBatchItem[]> {
  const sequences = [...new Set(batch.sequences)];
  const ref: CourtDocumentRef = { ...batch, sequence: sequences[0] };
  return inCourt(ref, async (session) => {
    if (batch.system === 'EPROC') {
      const found = await eprocEvents(session, ref, sequences);
      return sequences.map((sequence) => ({ sequence, items: found.get(sequence)?.map(plain) ?? null }));
    }
    const { detail, found } = await projudiRows(session, ref, sequences);
    const result: CourtDocumentBatchItem[] = [];
    for (const sequence of sequences) {
      const row = found.get(sequence);
      if (!row) {
        result.push({ sequence, items: null });
        continue;
      }
      try {
        result.push({ sequence, items: (await projudiFiles(session, detail, row)).map(plain) });
      } catch (error) {
        if (error instanceof PublicCourtError && error.code === 'LOGIN_REQUIRED') throw error;
        result.push({ sequence, items: null });
      }
    }
    return result;
  });
}
