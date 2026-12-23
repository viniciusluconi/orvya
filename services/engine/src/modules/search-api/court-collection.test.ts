/**
 * Coleta de um processo no tribunal, do conector ao registro: recurso ilegível, histórico longo, cache e causa das
 * falhas. Portal, banco, limitador e cache simulados; nenhum pedido sai da máquina.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicProcess } from './engine/server/publicCourts/types';

type Shared = {
  validate: (value: unknown) => unknown;
  task: (signal: AbortSignal, previous: unknown, id: string) => Promise<unknown>;
};
const events: Record<string, unknown>[] = [];
const released: unknown[] = [];
const cache = new Map<string, unknown>();
let courtConfig: Record<string, unknown> = {};

vi.mock('./engine/server/integrationConfig', () => ({
  getIntegration: vi.fn(async (kind: string) => ({ kind, exists: true, enabled: true, config: courtConfig, secrets: {} })),
}));
vi.mock('./engine/server/publicCourts/events', () => ({
  todayCount: vi.fn(async () => 0),
  recordPublicEvent: vi.fn(async (event: Record<string, unknown>) => (events.push(event), 'event')),
}));
vi.mock('./engine/server/publicCourts/limiter', () => ({
  acquireCourtSlot: vi.fn(async () => ({ release: async (outcome: unknown) => void released.push(outcome) })),
}));
// O cache de verdade fica no banco: aqui, a mesma ida e volta pelo JSON, com a coleta anterior sempre vencida.
vi.mock('./engine/server/publicCourts/shared', async (original) => ({
  ...(await original<object>()),
  sharedPublicCollect: vi.fn(async (options: Shared) => {
    const previous = cache.has('row') ? options.validate(cache.get('row')) : null;
    const value = await options.task(new AbortController().signal, previous, 'id');
    cache.set('row', JSON.parse(JSON.stringify(value)));
    return { value: options.validate(cache.get('row')), collectedAt: new Date(), reused: false, collectionId: 'id' };
  }),
}));

const { queryPublicCourt, PUBLIC_QUERY_TIMING } = await import('./engine/server/publicCourts/service');
PUBLIC_QUERY_TIMING.transientRetryMs = 0;

const DIGITS = '10001230620228260100';
const NUMBER = '1000123-06.2022.8.26.0100';
const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const detail = `<span id="numeroProcesso">${NUMBER}</span><div id="classeProcesso">Procedimento Comum</div><a href="show.do?processo.codigo=2S0">x</a>`;
const line = (date: string, text: string) =>
  `<tr class="containerMovimentacao"><td class="dataMovimentacao">${date}</td><td></td><td class="descricaoMovimentacao">${text}</td></tr>`;
const table = (rows: string) => `<table id="tabelaTodasMovimentacoes">${rows}</table>`;
const collect = (answer: (url: URL) => Response) =>
  queryPublicCourt(DIGITS, { kind: 'MONITORING', tenantId: 't', fetch: (async (url: URL) => answer(url)) as never });

beforeEach(() => {
  events.length = 0;
  released.length = 0;
  cache.clear();
  courtConfig = {};
});

describe('recurso que não abre', () => {
  it('fica o 1º grau, com o motivo do recurso', async () => {
    const result = await collect((url) => {
      if (url.pathname.startsWith('/cpopg/')) {
        if (url.pathname.endsWith('search.do')) return html(detail);
        return html(table(line('24/05/2026', 'Remetidos os Autos para o Tribunal de Justiça') + line('20/05/2026', 'Distribuído')));
      }
      return html('<h1>Novo portal</h1>');
    });
    expect(result.ok).toBe(true);
    const process = (result as { process: PublicProcess }).process;
    expect(process.movements).toHaveLength(2);
    expect(process).toMatchObject({ movementsComplete: false, appealError: 'INVALID_RESPONSE' });
    expect(process.partialReason).toMatch(/^o recurso não foi lido: /);
    // O registro do 1º grau é sucesso; o do recurso, erro com a causa.
    expect(events.map((event) => [event.grade, event.outcome])).toEqual([['G1', 'SUCCESS'], ['G2', 'ERROR']]);
  });
});

describe('registro da coleta parcial', () => {
  it('diz o que ficou de fora', async () => {
    await collect((url) =>
      html(url.pathname.endsWith('search.do') ? detail : table(line('24/05/2026', 'Conclusos') + line('', 'Sem data'))));
    expect(events[0].message).toBe('Coleta parcial dos andamentos públicos: 1 andamento sem data ou texto.');
  });
});
