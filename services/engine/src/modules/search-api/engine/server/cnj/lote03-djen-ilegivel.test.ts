import { beforeEach, describe, expect, it, vi } from 'vitest';

let items: unknown[] = [];
const reportService = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./coalescing', () => ({
  coalesceCnj: (_service: string, _identity: unknown, task: () => Promise<unknown>) => task(),
}));
vi.mock('../heartbeat', () => ({ reportService }));
vi.mock('./rate-limiter', async (original) => ({
  ...(await original<typeof import('./rate-limiter')>()),
  // A API simulada devolve `items` de 100 em 100; a resposta recusada vira falha do serviço, como no limitador.
  cnjRequest: vi.fn(async (_service: string, request: { url: URL }, options: { validateJson: (value: unknown) => boolean }) => {
    const page = Number(request.url.searchParams.get('pagina'));
    const json = { status: 'success', count: items.length, items: items.slice((page - 1) * 100, page * 100) };
    if (!options.validateJson(json)) throw new Error('resposta inválida');
    return { status: 200, headers: {}, body: Buffer.alloc(0) };
  }),
}));

const { forEachCommunicationPage } = await import('./djen');

const item = (id: unknown, extra: Record<string, unknown> = {}) => ({
  id, data_disponibilizacao: '2026-12-10', siglaTribunal: 'TJSP', numero_processo: String(id).padStart(20, '0').slice(-20), texto: 'Intimação', ativo: true, ...extra,
});
async function read(options: { includeUnnumbered?: boolean } = {}) {
  const ids: number[] = [];
  const numbers: string[] = [];
  const unreadable: string[][] = [];
  await forEachCommunicationPage(
    { numeroOab: '1', ufOab: 'SP' },
    { priority: 'LOW', ...options, onUnreadable: (keys) => void unreadable.push(keys) },
    async (page) => {
      ids.push(...page.map((c) => c.id));
      numbers.push(...page.map((c) => c.processNumber));
    },
  );
  return { ids, numbers, unreadable };
}

describe('comunicação ilegível no DJEN', () => {
  beforeEach(() => reportService.mockClear());

  it('entrega as legíveis, avisa da ilegível e conclui a leitura', async () => {
    items = [item(1), item(null), item(3), item(4, { data_disponibilizacao: 'ontem' })];
    const { ids, unreadable } = await read();
    expect(ids).toEqual([1, 3]);
    // A chave de cada ilegível é a mesma em toda releitura: o aviso não se repete.
    expect(unreadable).toHaveLength(1);
    expect(unreadable[0]).toHaveLength(2);
    expect((await read()).unreadable).toEqual(unreadable);
    expect(reportService).toHaveBeenCalledWith('DJEN', true, '2 comunicações ilegíveis foram ignoradas (sem identificador ou data).', { force: true });
  });

  it('a ilegível sozinha na última página não derruba as páginas já lidas', async () => {
    items = [...Array.from({ length: 100 }, (_, i) => item(i + 1)), item(null)];
    const { ids, unreadable } = await read();
    expect(ids).toHaveLength(100);
    expect(unreadable[0]).toHaveLength(1);
  });

  it('primeira página só com ilegíveis é mudança de formato: falha, e o período é relido', async () => {
    items = [item(null), item(null)];
    await expect(read()).rejects.toThrow('O DJEN não respondeu.');
  });

  it('comunicação sem número de processo é legível: entra na captura e fica fora da busca de processos', async () => {
    items = [item(1), item(2, { numero_processo: '1234/2019', numeroprocessocommascara: null })];
    expect(await read({ includeUnnumbered: true })).toMatchObject({ ids: [1, 2], numbers: ['00000000000000000001', ''], unreadable: [] });
    expect((await read()).ids).toEqual([1]);
  });

  it('identificador acima de 2.147.483.647 é aceito', async () => {
    items = [item(2_147_483_648)];
    expect((await read()).ids).toEqual([2_147_483_648]);
  });

  it('página cheia sem nenhum número de processo é mudança de formato, não 20 comunicações sem número', async () => {
    items = Array.from({ length: 20 }, (_, i) => item(i + 1, { numero_processo: null }));
    await expect(read({ includeUnnumbered: true })).rejects.toThrow('O DJEN não respondeu.');
  });
});
