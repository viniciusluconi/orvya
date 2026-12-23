import { describe, expect, it, vi } from 'vitest';
import { CourtSession } from './engine/server/publicCourts/session';

const rows = (last: number, first: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => last - index)
    .map((n) => `<tr id="trEvento${n}"><td>${n}</td><td>09/10/2026 16:46:05</td><td>Ato ${n}</td><td><a href="controlador.php?acao=acessar_documento&doc=${n}" data-doc="d${n}">PET${n}</a></td></tr>`)
    .join('');
const menu = '<a href="controlador.php?acao=sair&hash=1">Sair</a>';
const head = '<table><tr><th>Evento</th><th>Data</th><th>Descrição</th></tr>';
const more = '<a href="controlador.php?acao=processo_selecionar&todos=S&hash=2">Listar todos os eventos</a>';
const pages: string[] = [];
const fetch = (async (url: URL, init: RequestInit) => {
  pages.push(`${init.method ?? 'GET'} ${url.search}`);
  const body =
    init.method === 'POST'
      ? `${menu}<fieldset id="fldCapa">Capa do Processo 6001234-20.2026.8.16.0021</fieldset>${head}${rows(150, 51)}</table>${more}`
      : /todos=S/.test(url.search)
        ? `${menu}${head}${rows(150, 1)}</table>`
        : `${menu}<form action="controlador.php?acao=pesquisa"><input type="text" name="txtNumProcesso" value=""></form>`;
  return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
}) as never;

vi.mock('./engine/server/publicCourts/config', async (original) => ({
  ...(await original<object>()),
  getPublicCourtConfig: vi.fn(async () => ({ enabled: true, useAccount: true, intervalSeconds: 2, concurrency: 1, maxMovementPages: 60 })),
}));
vi.mock('./engine/server/publicCourts/limiter', () => ({ acquireCourtSlot: vi.fn(async () => ({ release: async () => undefined })) }));
vi.mock('./engine/server/publicCourts/courtAccount', async (original) => ({
  ...(await original<object>()),
  withCourtAccount: vi.fn(async (_key: string, task: (session: CourtSession) => unknown) =>
    task(new CourtSession('https://eproc1g.tjpr.jus.br', { fetch }))),
}));

const { listCourtDocuments, listCourtDocumentsBatch } = await import('./engine/server/publicCourts/courtDocuments');
const ref = { system: 'EPROC' as const, grade: 'G1' as const, digits: '60012342020268160021' };

describe('documentos de um evento fora da primeira página do eproc', () => {
  it('são achados nas demais páginas', async () => {
    expect((await listCourtDocuments({ ...ref, sequence: 3 })).map((item) => item.name)).toEqual(['PET3']);
    const batch = await listCourtDocumentsBatch({ ...ref, sequences: [120, 3, 999] });
    expect(batch.map((item) => item.items?.map((entry) => entry.name) ?? null)).toEqual([['PET120'], ['PET3'], null]);
  });
  it('evento da primeira página não pede as outras', async () => {
    pages.length = 0;
    await listCourtDocuments({ ...ref, sequence: 120 });
    expect(pages.some((page) => /todos=S/.test(page))).toBe(false);
  });
});
