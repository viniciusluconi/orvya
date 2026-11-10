import { beforeEach, describe, expect, it, vi } from 'vitest';

/** DJEN simulado: o total e as páginas obedecem ao teto de 10.000 da API real. */
type Fake = { id: number; day: string; court: string };
let dataset: Fake[] = [];
const queries: Record<string, string>[] = [];

vi.mock('./coalescing', () => ({
  coalesceCnj: (_service: string, _identity: unknown, task: () => Promise<unknown>) => task(),
}));
vi.mock('../heartbeat', () => ({ reportService: vi.fn(async () => undefined) }));
vi.mock('./rate-limiter', async (original) => ({
  ...(await original<typeof import('./rate-limiter')>()),
  cnjRequest: vi.fn(
    async (_service: string, request: { url: URL }, options: { validateJson: (value: unknown) => boolean }) => {
      const params = Object.fromEntries(request.url.searchParams);
      queries.push(params);
      const from = params.dataDisponibilizacaoInicio ?? '0000-00-00';
      const to = params.dataDisponibilizacaoFim ?? '9999-99-99';
      const matched = dataset.filter(
        (item) =>
          item.day >= from && item.day <= to && (!params.siglaTribunal || item.court === params.siglaTribunal),
      );
      const page = Number(params.pagina);
      const size = Number(params.itensPorPagina);
      const visible = matched.slice(0, 10_000);
      const json = {
        status: 'success',
        count: Math.min(matched.length, 10_000),
        items: visible.slice((page - 1) * size, page * size).map((item) => ({
          id: item.id,
          data_disponibilizacao: item.day,
          siglaTribunal: item.court,
          numero_processo: String(item.id).padStart(20, '0'),
          texto: 'Intimação',
          ativo: true,
        })),
      };
      expect(options.validateJson(json)).toBe(true);
      return { status: 200, headers: {}, body: Buffer.alloc(0), json };
    },
  ),
}));

const { forEachCommunicationPage, splitPeriod } = await import('./djen');

it('interrompe antes da próxima página quando a busca foi pausada', async () => {
  dataset = Array.from({ length: 150 }, (_, i) => ({ id: i + 1, day: '2026-10-10', court: 'TJPR' }));
  queries.length = 0;
  let paused = false;
  await expect(forEachCommunicationPage(
    { numeroOab: '123456', ufOab: 'PR' },
    { priority: 'HIGH', beforeRequest: async () => { if (paused) throw new Error('Busca pausada'); } },
    async () => { paused = true; },
  )).rejects.toThrow('Busca pausada');
  expect(queries).toHaveLength(1);
});

function days(from: string, count: number): string[] {
  const start = new Date(`${from}T12:00:00Z`).getTime();
  return Array.from({ length: count }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10));
}

describe('splitPeriod', () => {
  it('divide o período ao meio, sem sobrepor nem pular dias', () => {
    expect(splitPeriod('2026-01-01', '2026-01-04')).toEqual([
      { from: '2026-01-01', to: '2026-01-02' },
      { from: '2026-01-03', to: '2026-01-04' },
    ]);
    expect(splitPeriod('2026-01-01', '2026-01-02')).toEqual([
      { from: '2026-01-01', to: '2026-01-01' },
      { from: '2026-01-02', to: '2026-01-02' },
    ]);
    expect(splitPeriod('2026-01-01', '2026-01-01')).toBeNull();
  });

  it('sem data inicial, começa em 0001', () => {
    expect(splitPeriod(null, '2026-11-01')?.[0].from).toBe('0001-01-01');
  });
});

describe('forEachCommunicationPage acima do teto de 10.000', () => {
  beforeEach(() => {
    queries.length = 0;
  });

  it('busca por OAB sem data inicial lê todas as comunicações dividindo o período', async () => {
    // 22.000 comunicações em 220 dias (100 por dia), como a OAB do TJPR que parava no teto.
    dataset = days('2025-03-01', 220).flatMap((day, d) =>
      Array.from({ length: 100 }, (_, i) => ({ id: d * 100 + i + 1, day, court: 'TJPR' })),
    );
    const seen: number[] = [];
    const completed: string[] = [];
    await forEachCommunicationPage(
      { numeroOab: '94049', ufOab: 'PR', siglaTribunal: 'TJPR', dataDisponibilizacaoFim: '2026-11-01' },
      { priority: 'HIGH', waitPause: true, onDayComplete: (day) => void completed.push(day) },
      async (items) => void seen.push(...items.map((item) => item.id)),
    );
    expect(seen).toHaveLength(22_000);
    expect(new Set(seen).size).toBe(22_000);
    // Ordem cronológica das partes, e o último dia confirmado é o fim do período.
    expect([...completed].sort()).toEqual(completed);
    expect(completed.at(-1)).toBe('2026-11-01');
    // Bem menos consultas que dia a dia (o período começa em 0001).
    expect(queries.length).toBeLessThan(300);
  });

  it('um dia acima do teto ainda é dividido por tribunal', async () => {
    dataset = [
      ...Array.from({ length: 9_000 }, (_, i) => ({ id: i + 1, day: '2026-10-10', court: 'TJPR' })),
      ...Array.from({ length: 2_000 }, (_, i) => ({ id: 20_000 + i, day: '2026-10-10', court: 'TJSP' })),
    ];
    const seen = new Set<number>();
    await forEachCommunicationPage(
      { nomeAdvogado: 'Fulano', dataDisponibilizacaoInicio: '2026-10-10', dataDisponibilizacaoFim: '2026-10-10' },
      { priority: 'LOW', waitPause: true, courts: ['TJPR', 'TJSP'] },
      async (items) => items.forEach((item) => seen.add(item.id)),
    );
    expect(seen.size).toBe(11_000);
  });

  it('dia e tribunal ainda no teto falham explicitamente', async () => {
    dataset = Array.from({ length: 10_500 }, (_, i) => ({ id: i + 1, day: '2026-10-10', court: 'TJPR' }));
    await expect(
      forEachCommunicationPage(
        { siglaTribunal: 'TJPR', dataDisponibilizacaoInicio: '2026-10-10', dataDisponibilizacaoFim: '2026-10-10' },
        { priority: 'LOW', waitPause: true, onWarning: () => undefined },
        async () => undefined,
      ),
    ).rejects.toThrow(/incompleta/);
  });
});
