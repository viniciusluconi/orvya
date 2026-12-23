/**
 * Coleta de um processo no tribunal, do conector ao registro: recurso ilegível, histórico longo, cache e causa das
 * falhas. Portal, banco, limitador e cache simulados; nenhum pedido sai da máquina.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseRegionalProcess } from './engine/server/publicCourts/regional';
import { CIRCUIT_FAILURES, PUBLIC_SEALED_MESSAGE, PublicCourtError, type PublicProcess } from './engine/server/publicCourts/types';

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
/** Dia do andamento mais recente já gravado no sistema que caiu (`recordedUntil`). */
let recorded: string | null = null;
const recordedQueries: unknown[][] = [];

vi.mock('./engine/server/integrationConfig', () => ({
  getIntegration: vi.fn(async (kind: string) => ({ kind, exists: true, enabled: true, config: courtConfig, secrets: {} })),
}));
vi.mock('./engine/server/db', () => ({
  db: {
    $queryRaw: vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
      if (!sql.join('?').includes('"Movement"')) return [];
      recordedQueries.push(values);
      return [{ day: recorded }];
    }),
  },
}));
vi.mock('./engine/server/publicCourts/events', () => ({
  todayCount: vi.fn(async () => 0),
  recordPublicEvent: vi.fn(async (event: Record<string, unknown>) => (events.push(event), 'event')),
  stoppedBefore: vi.fn(async (event: { message: string }) => events.some((earlier) => earlier.message === event.message)),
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
  recorded = null;
  recordedQueries.length = 0;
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

describe('recurso lido pela primeira vez', () => {
  it('andamento igual a um já gravado do 1º grau não encerra a leitura', async () => {
    const days = Array.from({ length: 12 }, (_, index) => `${String(24 - index).padStart(2, '0')}/05/2026`);
    let appeal = false;
    const portal = (url: URL) => {
      const first = url.pathname.startsWith('/cpopg/');
      if (url.pathname.endsWith('search.do')) return html(first || appeal ? detail : 'Não existem informações disponíveis para os parâmetros informados.');
      const rows = (from: string[], before = '') => table(before + from.map((day) => line(day, 'Conclusos')).join(''));
      if (first) return html(rows(days, line('25/05/2026', 'Remetidos os Autos para o Tribunal de Justiça')));
      return url.searchParams.has('cursor')
        ? html(rows(days.slice(6)))
        : html(`${rows(days.slice(0, 6))}<table><tr id="trCursorMovimentacoes" data-cursor="cursor-dois"></tr></table>`);
    };
    await collect(portal);
    appeal = true;
    const process = ((await collect(portal)) as { process: PublicProcess }).process;
    expect(process.movements.filter((movement) => movement.grade === 'G2')).toHaveLength(12);
  });
});

describe('recurso já conhecido', () => {
  it('continua lido quando a remessa saiu das páginas novas do 1º grau', async () => {
    const day = (n: number) => `${String(n).padStart(2, '0')}/05/2026`;
    let appeal = ['Distribuído'];
    const origin = [...Array.from({ length: 8 }, (_, index) => line(day(20 - index), 'Juntada')), line(day(2), 'Remetidos os Autos para o Tribunal de Justiça')];
    const portal = (url: URL) => {
      if (url.pathname.endsWith('search.do')) return html(detail);
      if (!url.pathname.startsWith('/cpopg/')) return html(table(appeal.map((text, index) => line(day(25 - index), text)).join('')));
      return url.searchParams.has('cursor')
        ? html(table(origin.slice(5).join('')))
        : html(`${table(origin.slice(0, 5).join(''))}<table><tr id="trCursorMovimentacoes" data-cursor="cursor-dois"></tr></table>`);
    };
    await collect(portal);
    appeal = ['Acórdão', 'Distribuído'];
    const process = ((await collect(portal)) as { process: PublicProcess }).process;
    expect(process.movements.map((movement) => movement.description)).toContain('Acórdão');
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
  const esaj = (acts: { n: number; date: string; text?: string }[], requests: string[], down?: (cursor: string | null) => Response | null) => (url: URL) => {
    if (url.pathname.endsWith('search.do')) return html(detail);
    const cursor = url.searchParams.get('cursor');
    requests.push(cursor ?? 'início');
    const refused = down?.(cursor);
    if (refused) return refused;
    const from = cursor ? acts.findIndex((act) => `cursor-antes-de-${act.n}` === cursor) : 0;
    const next = acts[from + 5];
    return html(
      `${table(acts.slice(from, from + 5).map((act) => line(act.date, act.text ?? `Ato ${act.n}`)).join(''))}` +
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

  it('andamento novo igual ao último já lido, no mesmo dia, não se perde na emenda', async () => {
    courtConfig = { maxMovementPages: 3 };
    const old = history(20).map((act) => (act.n === 20 ? { ...act, text: 'Certidão' } : act));
    await read(esaj(old, []));
    const today = old[0].date;
    const fresh = [25, 24, 23, 22].map((n) => ({ n, date: today })).concat({ ...old[0], n: 21 });
    courtConfig = {};
    const process = await read(esaj([...fresh, ...old], []));
    expect(process.movements).toHaveLength(25);
    expect(process.movements.filter((item) => item.description === 'Certidão')).toHaveLength(2);
    expect(process.movementsComplete).toBe(true);
  });

  it('recurso longo também continua de onde parou, sem perder o 1º grau', async () => {
    courtConfig = { maxMovementPages: 3 };
    const requests: string[] = [];
    const origin = [{ n: 13, date: '20/01/2025', text: 'Remetidos os Autos para o Tribunal de Justiça' }, ...history(12)];
    const court = (acts: { n: number; date: string }[]) => (url: URL) => esaj(url.pathname.startsWith('/cpopg/') ? origin : acts, url.pathname.startsWith('/cpopg/') ? [] : requests)(url);
    const first = await read(court(history(40)));
    expect(first).toMatchObject({ movementsComplete: false, movementsCursor: 'cursor-antes-de-25', appellate: { grade: 'G2' } });
    requests.length = 0;
    const second = await read(court(history(42)));
    expect(requests).toEqual(['início', 'cursor-antes-de-25', 'cursor-antes-de-20']);
    expect(second.movements.filter((item) => !item.grade)).toHaveLength(13);
    await read(court(history(42)));
    const last = await read(court(history(42)));
    expect(last).toMatchObject({ movementsComplete: true, movementsCursor: null });
    cache.clear();
    courtConfig = {};
    const whole = await read(court(history(42)));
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
    expect(second).toMatchObject({ movementsComplete: false, movementsCursor: null, movementsRetry: true });
  });
});

describe('leitura que para no meio do histórico', () => {
  it('é tentada de novo; se para no mesmo ponto, fica o que o tribunal mostrou', async () => {
    const portal = (url: URL) => {
      if (url.pathname.endsWith('search.do')) return html(detail);
      if (url.searchParams.has('cursor')) return html('<h1>Novo portal</h1>');
      return html(`${table(line('24/05/2026', 'Conclusos'))}<table><tr id="trCursorMovimentacoes" data-cursor="cursor-dois"></tr></table>`);
    };
    const read = async () => ((await collect(portal)) as { process: PublicProcess }).process;
    expect(await read()).toMatchObject({ movementsComplete: false, movementsCursor: null, movementsRetry: true });
    expect(await read()).toMatchObject({ movementsComplete: false, movementsRetry: false });
  });
});

describe('eproc com mais de 100 eventos', () => {
  const EPROC = '60012342020268160021';
  const cover = readFileSync(join(__dirname, '../../../test/fixtures/search-api/eproc-detail.html'), 'utf8');
  const form = '<form id="frmProcessoLista" action="externo_controlador.php?acao=processo_consulta_publica"><input type="text" name="txtNumProcesso" value=""></form>';
  const link = '<a href="externo_controlador.php?acao=processo_seleciona_publica&amp;todos=S&amp;hash=9">Listar todos os eventos</a>';
  const page = (last: number, first: number, extra = '') => {
    const rows = Array.from({ length: last - first + 1 }, (_, index) => last - index)
      .map((n) => `<tr id="trEvento${n}"><td>${n}</td><td>09/10/2026 16:46:05</td><td>Ato ${n}</td><td></td><td></td></tr>`);
    return cover.replace(/<tr class="infraTrClara"><td>2<\/td>[\s\S]*?<\/table>/, `${rows.join('')}</table>${extra}`);
  };
  /** Portal que abre a capa com os 100 eventos mais recentes e, pelo link, o histórico inteiro. */
  const read = async (last: number, requests: string[] = []) => {
    const answer = (url: URL, init: RequestInit) => {
      if (init.method === 'POST') return html(page(last, last - 99, link));
      if (!/todos=S/.test(url.search)) return html(form);
      requests.push('todos');
      return html(page(last, 1));
    };
    const result = await queryPublicCourt(EPROC, { kind: 'MONITORING', tenantId: 't', fetch: (async (url: URL, init: RequestInit) => answer(url, init)) as never });
    return (result as { process: PublicProcess }).process;
  };
  const stored = (movements: PublicProcess['movements']) => ({ ...(cache.get('row') as { process: PublicProcess }), process: { ...(cache.get('row') as { process: PublicProcess }).process, movements } });

  it('coleta gravada como completa sem o começo do histórico é lida de novo até o evento 1', async () => {
    const whole = await read(150);
    expect(whole.movements).toHaveLength(150);
    cache.set('row', stored(whole.movements.filter((movement) => movement.sequence! > 50)));
    const { sharedPublicCollect } = await import('./engine/server/publicCourts/shared');
    vi.mocked(sharedPublicCollect).mockImplementationOnce(async (options) => ({ value: options.validate(cache.get('row'))!, collectedAt: new Date(), reused: true, collectionId: 'id' }));
    expect(await read(152)).toMatchObject({ movementsComplete: false, movementsRetry: true });
    const again = await read(152);
    expect(again.movements).toHaveLength(152);
    expect(again).toMatchObject({ movementsComplete: true, partialReason: null });
  });

  it('com o histórico inteiro gravado, só a capa é lida', async () => {
    await read(150);
    const requests: string[] = [];
    expect((await read(152, requests)).movements).toHaveLength(152);
    expect(requests).toEqual([]);
  });
});

describe('tribunal com mais de um sistema', () => {
  const cover = readFileSync(join(__dirname, '../../../test/fixtures/search-api/eproc-detail.html'), 'utf8');
  const form = '<form id="frmProcessoLista" action="externo_controlador.php?acao=processo_consulta_publica"><input type="text" name="txtNumProcesso" value=""></form>';
  // Número do PJe do TJRJ (08): o PJe vai primeiro, e o eproc depois.
  const TJRJ = '08012346820268190001';
  const read = (eproc: () => Response) =>
    queryPublicCourt(TJRJ, {
      kind: 'MONITORING',
      tenantId: 't',
      fetch: (async (url: URL, init: RequestInit) => {
        if (url.hostname === 'tjrj.pje.jus.br') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
        return init.method === 'POST' ? eproc() : html(form);
      }) as never,
    });

  it('sistema fora do ar não impede a leitura no outro', async () => {
    const result = await read(() => html(cover.replaceAll('6001234-20.2026.8.16.0021', '0801234-68.2026.8.19.0001')));
    expect(result).toMatchObject({ ok: true, process: { system: 'EPROC', digits: TJRJ } });
  });

  it('com um sistema fora do ar, "não encontrado" no outro não vale como resposta', async () => {
    const result = await read(() => html('<textarea id="txaInfraValidacao">Processo não encontrado.</textarea>'));
    expect(result).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE', message: 'O tribunal interrompeu a conexão.' } });
  });

  // TJAC: o eproc vai primeiro, e o e-SAJ depois.
  const TJAC = '07001238120228010001';
  const copy = (status: string) =>
    queryPublicCourt(TJAC, {
      kind: 'MONITORING',
      tenantId: 't',
      fetch: (async (url: URL) => {
        if (url.hostname.startsWith('eproc')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
        return html(
          url.pathname.endsWith('search.do')
            ? `${detail.replace(NUMBER, '0700123-81.2022.8.01.0001')}<span id="labelSituacaoProcesso">${status}</span>`
            : table(line('24/05/2026', 'Conclusos')),
        );
      }) as never,
    });
  const DOWN = { ok: false, error: { code: 'UNAVAILABLE', message: 'O tribunal interrompeu a conexão.' } };

  it('com o eproc fora do ar, a cópia antiga de um processo migrado não vale como coleta', async () => {
    expect(await copy('Migrado para o eproc')).toMatchObject(DOWN);
    expect(ttl).toBe(60_000);
  });

  it('processo já acompanhado no sistema fora do ar não troca de sistema por uma cópia sem nada mais novo', async () => {
    recorded = '2026-05-24';
    expect(await copy('Em andamento')).toMatchObject(DOWN);
    expect(recordedQueries[0]).toEqual(expect.arrayContaining(['TJAC:EPROC:']));
    // Andamento mais novo que os gravados: o processo passou mesmo para o outro sistema.
    recorded = '2026-05-23';
    expect(await copy('Em andamento')).toMatchObject({ ok: true, process: { system: 'ESAJ' } });
  });

  /** TJMG com o eproc fora do ar e o PJe pedindo CAPTCHA; `answer` é a resposta da pesquisa no PJe. */
  const paid = async (answer: string) => {
    const solve = vi.fn(async () => ({ id: '1', value: 'token' }));
    const result = await queryPublicCourt('50001233220228130024', {
      kind: 'MONITORING',
      tenantId: 't',
      solver: { solve, rejected: async () => undefined } as never,
      fetch: (async (url: URL, init: RequestInit) => {
        if (url.hostname.startsWith('eproc')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
        if (init.method === 'POST') return html(answer);
        return html('<form id="fPP" action="/pje/x"><input name="fPP:numProcesso-inputNumeroProcesso" value=""><input name="javax.faces.ViewState" value="1"><div class="g-recaptcha" data-sitekey="6LcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"></div></form>');
      }) as never,
    });
    expect(solve).toHaveBeenCalledOnce();
    return result;
  };

  it('CAPTCHA pago e recusado pelo outro sistema fica com a própria causa', async () => {
    expect(await paid('<p>Captcha inválido</p>')).toMatchObject({ ok: false, error: { code: 'CAPTCHA_FAILED' } });
    expect(events).toMatchObject([{ outcome: 'ERROR', errorCode: 'CAPTCHA_FAILED', captcha: 'FAILED' }]);
    expect(ttl).toBe(900_000);
  });

  it('CAPTCHA pago sem achar o processo não é pago de novo um minuto depois', async () => {
    expect(await paid('<p>Consulta pública</p><table><tbody id="fPP:processosTable:tb"></tbody></table>')).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE' } });
    expect(ttl).toBe(900_000);
  });
});

describe('prazo da coleta', () => {
  const TJMS = '08001238320228120001';
  const timeout = () => Promise.reject(new PublicCourtError('TIMEOUT'));
  const slow = (fetch: () => Promise<Response>) =>
    queryPublicCourt(TJMS, { kind: 'MONITORING', tenantId: 't', fetch: fetch as never });

  it('dois sistemas sem responder: a rodada que não cabe no prazo não se repete, e a falha fica registrada', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const fetch = vi.fn(async () => {
        vi.setSystemTime(Date.now() + 90_000);
        return timeout();
      });
      expect(await slow(fetch)).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(events).toMatchObject([{ court: 'TJMS', outcome: 'ERROR', errorCode: 'TIMEOUT', durationMs: 180_000 }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('demora curta nos dois sistemas ainda tem nova tentativa', async () => {
    const fetch = vi.fn(timeout);
    await slow(fetch);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['fim do prazo vai para o registro', new PublicCourtError('TIMEOUT'), 1],
    ['coleta interrompida pelo Orvya não conta contra o tribunal', new Error('Reserva perdida.'), 0],
  ])('%s', async (_, reason, recordedEvents) => {
    const { sharedPublicCollect } = await import('./engine/server/publicCourts/shared');
    const controller = new AbortController();
    vi.mocked(sharedPublicCollect).mockImplementationOnce((options) => options.task(controller.signal, null, 'id') as never);
    const fetch = async () => {
      controller.abort(reason);
      throw reason;
    };
    await slow(fetch).catch(() => undefined);
    expect(events).toHaveLength(recordedEvents);
    if (recordedEvents) expect(events[0]).toMatchObject({ court: 'TJMS', grade: 'G1', outcome: 'ERROR', errorCode: 'TIMEOUT', numberDigits: TJMS });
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
