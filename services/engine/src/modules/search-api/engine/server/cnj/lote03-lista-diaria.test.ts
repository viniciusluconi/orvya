import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import type { DailyListTransport } from './dailyList';

type Run = { day: Date; status: string; startedAt: Date; finishedAt: Date | null; error?: string | null };
const fake = vi.hoisted(() => ({ runs: new Map<string, unknown>(), signals: [] as string[] }));
const reportService = vi.hoisted(() => vi.fn(async () => undefined));
const runs = fake.runs as Map<string, Run>;
const key = (day: Date) => day.toISOString().slice(0, 10);

vi.mock('../db', () => {
  type Where = { day: { gte: Date; lt: Date }; status?: string };
  const between = ({ day, status }: Where) =>
    [...(fake.runs as Map<string, Run>).values()].filter((r) => r.day >= day.gte && r.day < day.lt && (!status || r.status === status));
  const db = {
    dailyListRun: {
      findUnique: async ({ where }: { where: { day: Date } }) => fake.runs.get(where.day.toISOString().slice(0, 10)) ?? null,
      findFirst: async ({ where }: { where?: Where }) =>
        (where ? between(where) : [...(fake.runs as Map<string, Run>).values()]).sort((a, b) => a.day.getTime() - b.day.getTime())[0] ?? null,
      findMany: async ({ where }: { where: Where }) => between(where),
      updateMany: async ({ where, data }: { where: { day: Date }; data: object }) => {
        Object.assign(fake.runs.get(where.day.toISOString().slice(0, 10))!, data);
        return { count: 1 };
      },
      deleteMany: async () => ({ count: 0 }),
    },
    processChangeSignal: { deleteMany: async () => ({ count: 0 }) },
    $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
      if (sql.join('').includes('"ProcessMonitoring"')) return [{ numberDigits: '1'.repeat(20) }, { numberDigits: '3'.repeat(20) }];
      const day = String(values[0]);
      fake.runs.set(day, { day: new Date(`${day}T00:00:00Z`), status: 'RUNNING', startedAt: values[1], finishedAt: null });
      return [{ day }];
    },
    // INSERT dos sinais: o dia e o lote em JSON.
    $executeRaw: async (_sql: TemplateStringsArray, _day: string, batch: string) => {
      fake.signals.push(...(JSON.parse(batch) as { digits: string }[]).map((r) => r.digits));
      return 1;
    },
    $transaction: async (task: (tx: unknown) => Promise<unknown>) => task(db),
  };
  return { db };
});
vi.mock('../integrationConfig', () => ({ getIntegration: async () => ({ enabled: true, config: {} }) }));
vi.mock('../heartbeat', () => ({ reportService }));
vi.mock('./ownership', () => ({ assertCnjOwnership: async () => undefined }));
vi.mock('../matters/changeSignals', () => ({ applyChangeSignals: async () => undefined, invalidateListHealth: () => undefined }));

const { runDailyList } = await import('./dailyList');
const { decompressDailyList } = await import('./dailyListStream');

const row = (digits: string) => JSON.stringify({ numeroProcesso: digits, tipoOperacao: 'ALTERACAO_MOVIM' });
function transport(days: string[], lines = [row('1'.repeat(20))]): DailyListTransport & { read: string[] } {
  const read: string[] = [];
  return {
    read,
    listFiles: async () => days.map((day) => `lista.jus.br/processos_${day.replace(/-/g, '')}.json.bz2`),
    async *lines(url) {
      read.push(url.pathname);
      yield* lines;
    },
  };
}
const run = (day: string, status: string, startedAt = `${day}T15:35:00Z`): Run => ({
  day: new Date(`${day}T00:00:00Z`), status, startedAt: new Date(startedAt), finishedAt: status === 'RUNNING' ? null : new Date(startedAt),
});
const NOW = new Date('2026-12-23T16:35:00Z');

beforeEach(() => {
  runs.clear();
  fake.signals.length = 0;
  reportService.mockClear();
});

it('registro ilegível não derruba a lista: os legíveis valem e o painel diz quantos ficaram de fora', async () => {
  const source = transport(['2026-12-22'], ['[', row('1'.repeat(20)) + ',', row('2'.repeat(19)) + ',', row('3'.repeat(20)), ']']);
  expect(await runDailyList({ now: NOW, transport: source })).toEqual({ day: '2026-12-22', records: 2, matched: 2 });
  expect(runs.get('2026-12-22')!.status).toBe('DONE');
  expect(fake.signals).toEqual(['1'.repeat(20), '3'.repeat(20)]);
  expect(reportService).toHaveBeenCalledWith('CNJ_DAILY_LIST', true, '1 registro ilegível foi ignorado na lista de 22/12/2026.', { force: true });
  // Concluído: a rodada seguinte não baixa o arquivo de novo.
  await runDailyList({ now: new Date(NOW.getTime() + 3_600_000), transport: source });
  expect(source.read).toHaveLength(1);
});

it('lista com mais registros ilegíveis que legíveis é mudança de formato e falha', async () => {
  const source = transport(['2026-12-22'], [row('1'.repeat(20)), row('2'), row('3')]);
  expect(await runDailyList({ now: NOW, transport: source })).toBeNull();
  expect(runs.get('2026-12-22')).toMatchObject({ status: 'FAILED', error: 'A maior parte da lista está ilegível (formato mudou?).' });
  expect(fake.signals).toEqual([]);
});

it('registro acima do teto conta como ilegível, sem interromper a leitura', async () => {
  const big = JSON.stringify({ numeroProcesso: '2'.repeat(20), texto: 'x'.repeat(5 * 1024 * 1024) });
  const compressed = execFileSync('bzip2', ['-c'], { input: `[\n${row('1'.repeat(20))},\n${big},\n${row('3'.repeat(20))}\n]\n`, maxBuffer: 64 * 1024 * 1024 });
  const lines: string[] = [];
  for await (const line of decompressDailyList(Readable.from([compressed]))) lines.push(line);
  expect(lines.map((line) => line.length < 100)).toEqual([true, true, true, true, true]);
  expect([lines[1], lines[3]]).toEqual([row('1'.repeat(20)) + ',', row('3'.repeat(20))]);
  const source = transport(['2026-12-22'], lines);
  expect(await runDailyList({ now: NOW, transport: source })).toMatchObject({ records: 2 });
});

it('dia que nem foi tentado, ou que parou no meio, é lido quando a lista de ontem já está em dia', async () => {
  runs.set('2026-12-18', run('2026-12-18', 'DONE'));
  runs.set('2026-12-20', run('2026-12-20', 'RUNNING'));
  runs.set('2026-12-22', run('2026-12-22', 'DONE'));
  const source = transport(['2026-12-17', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']);
  const days: (string | undefined)[] = [];
  for (let hour = 0; hour < 4; hour++) days.push((await runDailyList({ now: new Date(NOW.getTime() + hour * 3_600_000), transport: source }))?.day);
  // 17/12 é anterior à primeira lista lida aqui: não é falta, e não é baixado.
  expect(days).toEqual(['2026-12-19', '2026-12-20', '2026-12-21', undefined]);
});

it('o dia que falhou por último espera os que faltam', async () => {
  runs.set('2026-12-19', run('2026-12-19', 'FAILED', '2026-12-23T15:35:00Z'));
  runs.set('2026-12-20', run('2026-12-20', 'FAILED', '2026-12-22T15:35:00Z'));
  runs.set('2026-12-22', run('2026-12-22', 'DONE'));
  const source = transport(['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']);
  const days: (string | undefined)[] = [];
  for (let i = 0; i < 3; i++) days.push((await runDailyList({ now: NOW, transport: source }))?.day);
  expect(days).toEqual(['2026-12-21', '2026-12-20', '2026-12-19']);
});

it('enquanto a lista de ontem não sai, recupera os dias anteriores', async () => {
  runs.set('2026-12-20', run('2026-12-20', 'DONE'));
  const source = transport(['2026-12-20', '2026-12-21']);
  // 23/12, 10h35 de Brasília: a de 22/12 ainda está dentro do prazo de publicação.
  const morning = new Date('2026-12-23T13:35:00Z');
  expect(await runDailyList({ now: morning, transport: source })).toMatchObject({ day: '2026-12-21' });
  expect(await runDailyList({ now: morning, transport: source })).toBeNull();
  expect(runs.has('2026-12-22')).toBe(false);
});

it('dia anterior que o CNJ não publicou não vira falha nova a cada hora', async () => {
  runs.set('2026-12-20', run('2026-12-20', 'DONE'));
  runs.set('2026-12-21', run('2026-12-21', 'FAILED'));
  runs.set('2026-12-22', run('2026-12-22', 'DONE'));
  expect(await runDailyList({ now: NOW, transport: transport(['2026-12-20', '2026-12-22']) })).toBeNull();
  expect(reportService).not.toHaveBeenCalled();
});
