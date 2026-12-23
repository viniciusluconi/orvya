/**
 * Coleta de um processo no tribunal, do conector ao registro: recurso ilegível, histórico longo, cache e causa das
 * falhas. Portal, banco, limitador e cache simulados; nenhum pedido sai da máquina.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseRegionalProcess } from './engine/server/publicCourts/regional';
import { CIRCUIT_FAILURES, PUBLIC_SEALED_MESSAGE, type PublicProcess } from './engine/server/publicCourts/types';

type Shared = {
  validate: (value: unknown) => unknown;
  ttl: (value: unknown) => number;
  task: (signal: AbortSignal, previous: unknown, id: string) => Promise<unknown>;
};
let ttl = 0;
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
    ttl = options.ttl(value);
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
    // Outro escritório aproveita a coleta por 15 minutos, como na falha: repetir na hora não traria o que faltou.
    expect(ttl).toBe(900_000);
  });
});

describe('e-SAJ com histórico maior que o teto de páginas', () => {
  const day = (n: number) => `${String((n % 28) + 1).padStart(2, '0')}/${String((Math.floor(n / 28) % 12) + 1).padStart(2, '0')}/2025`;
  const history = (total: number) => Array.from({ length: total }, (_, index) => total - index).map((n) => ({ n, date: day(n) }));
  /** Portal de 5 em 5, como o real, com o cursor pelo número do próximo andamento. */
  const esaj = (acts: { n: number; date: string }[], requests: string[], down?: (cursor: string | null) => Response | null) => (url: URL) => {
    if (url.pathname.endsWith('search.do')) return html(detail);
    const cursor = url.searchParams.get('cursor');
    requests.push(cursor ?? 'início');
    const refused = down?.(cursor);
    if (refused) return refused;
    const from = cursor ? acts.findIndex((act) => `cursor-antes-de-${act.n}` === cursor) : 0;
    const next = acts[from + 5];
    return html(
      `${table(acts.slice(from, from + 5).map((act) => line(act.date, `Ato ${act.n}`)).join(''))}` +
        (next ? `<table><tr id="trCursorMovimentacoes" data-cursor="cursor-antes-de-${next.n}"></tr></table>` : ''),
    );
  };
  const read = async (answer: (url: URL) => Response) => {
    const result = await collect(answer);
    expect(result.ok).toBe(true);
    return (result as { process: PublicProcess }).process;
  };

  it('continua de onde parou até o fim, inclusive com andamentos novos no meio', async () => {
    courtConfig = { maxMovementPages: 3 };
    const requests: string[] = [];
    const first = await read(esaj(history(40), requests));
    expect(first).toMatchObject({ movementsComplete: false, movementsCursor: 'cursor-antes-de-25' });
    expect(ttl).toBe(60_000);
    expect(events.at(-1)!.message).toBe('Coleta parcial dos andamentos públicos: histórico longo, 15 andamentos lidos.');
    requests.length = 0;
    const second = await read(esaj(history(42), requests));
    expect(requests).toEqual(['início', 'cursor-antes-de-25', 'cursor-antes-de-20']);
    expect(second.movements.map((item) => item.description).slice(0, 4)).toEqual(['Ato 42', 'Ato 41', 'Ato 40', 'Ato 39']);
    const third = await read(esaj(history(42), requests));
    const last = await read(esaj(history(42), requests));
    expect(third.movementsComplete).toBe(false);
    expect(last).toMatchObject({ movementsComplete: true, movementsCursor: null });
    // O mesmo resultado, com as mesmas chaves, de uma leitura inteira.
    cache.clear();
    courtConfig = {};
    const whole = await read(esaj(history(42), requests));
    expect(last.movements.map((item) => item.key)).toEqual(whole.movements.map((item) => item.key));
  });

  it('página fora do ar no meio: guarda as já lidas e continua dela', async () => {
    const requests: string[] = [];
    let down = true;
    const portal = esaj(history(40), requests, (cursor) => (down && cursor === 'cursor-antes-de-30' ? html('', 502) : null));
    expect(await read(portal)).toMatchObject({ movementsComplete: false, movementsCursor: 'cursor-antes-de-30' });
    down = false;
    expect((await read(portal)).movements).toHaveLength(40);
  });

  it.each([200, 500])('cursor que o tribunal não aceita mais (%i): fica o que foi lido e a próxima coleta recomeça', async (status) => {
    courtConfig = { maxMovementPages: 3 };
    await read(esaj(history(40), []));
    const second = await read(esaj(history(40), [], (cursor) => (cursor === 'cursor-antes-de-25' ? html('<p>Sessão encerrada</p>', status) : null)));
    expect(second.movements).toHaveLength(15);
    expect(second).toMatchObject({ movementsComplete: false, movementsCursor: null });
  });
});

describe('segredo de justiça', () => {
  it('o motivo sobrevive ao cache compartilhado', async () => {
    const digits = '10000015120268110041';
    const answer = Response.json({ totalRegistros: 1, itens: [{ numeroUnico: digits, segredoJustica: true }] });
    const result = await queryPublicCourt(digits, { kind: 'MONITORING', tenantId: 't', fetch: (async () => answer) as never });
    expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND', message: PUBLIC_SEALED_MESSAGE } });
  });
  it('TJRR: o processo sigiloso traz o motivo, não um "não encontrado" qualquer', () => {
    expect(() => parseRegionalProcess({ segredoJustica: true }, { court: 'TJRR' }, '1')).toThrow(PUBLIC_SEALED_MESSAGE);
  });
});

describe('causa da falha', () => {
  const failing = (fetch: () => Promise<unknown>) =>
    queryPublicCourt(DIGITS, { kind: 'MONITORING', tenantId: 't', fetch: fetch as never });
  const network = (code: string) => async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) });
  };

  it('erro do próprio Orvya não é "mudou de formato", não repete e não conta contra o tribunal', async () => {
    const fetch = vi.fn(async () => ({}));
    const result = await failing(fetch);
    expect(result).toMatchObject({ ok: false, error: { code: 'INTERNAL', message: 'Falha do Orvya ao ler a resposta do tribunal.' } });
    expect(fetch).toHaveBeenCalledOnce();
    expect(events[0]).toMatchObject({ outcome: 'ERROR', errorCode: 'INTERNAL' });
    expect(CIRCUIT_FAILURES.has('INTERNAL')).toBe(false);
  });

  it.each([
    ['ENOTFOUND', 'O endereço do site do tribunal não foi encontrado.'],
    ['CERT_HAS_EXPIRED', 'O certificado de segurança do site do tribunal está vencido ou não é confiável.'],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'O certificado de segurança do site do tribunal está vencido ou não é confiável.'],
    ['ECONNREFUSED', 'O site do tribunal não aceitou a conexão.'],
    ['ECONNRESET', 'O tribunal interrompeu a conexão.'],
    ['OUTRO', 'Falha de conexão com o tribunal.'],
  ])('rede: %s', async (code, message) => {
    expect(await failing(network(code))).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE', message } });
  });

  it('erro do site (5xx) e manutenção têm mensagem própria', async () => {
    expect(await failing(async () => html('', 500))).toMatchObject({ error: { code: 'UNAVAILABLE', message: 'O site do tribunal respondeu com erro.' } });
    expect(await failing(async () => html('', 503))).toMatchObject({ error: { code: 'UNAVAILABLE', message: 'O site do tribunal está fora do ar ou em manutenção.' } });
  });

  it.each([
    '<html><head><title>e-SAJ</title></head><body><h1>Sistema temporariamente indisponível.</h1><p>Tente mais tarde.</p></body></html>',
    '<html><body>O portal está em manutenção programada até as 8h.</body></html>',
    '',
  ])('página de instabilidade com status 200 é nova tentativa, não mudança de formato: %s', async (page) => {
    let calls = 0;
    const result = await collect((url) => {
      if (calls++ === 0) return html(page);
      return html(url.pathname.endsWith('search.do') ? detail : table(line('24/05/2026', 'Conclusos')));
    });
    expect(result.ok).toBe(true);
    cache.clear();
    expect(await collect(() => html(page))).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE' } });
  });

  it('andamento que fala em sistema indisponível não é instabilidade', async () => {
    const result = await collect((url) =>
      html(url.pathname.endsWith('search.do') ? detail : table(line('24/05/2026', 'Prazo prorrogado: sistema indisponível'))));
    expect(result.ok).toBe(true);
  });
});
