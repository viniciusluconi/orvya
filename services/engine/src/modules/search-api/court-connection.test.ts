/** "Testar conexão" do tribunal com mais de um sistema. Portais, banco e limitador simulados; nenhum pedido sai da máquina. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicCourt } from '@prisma/client';

let portal: (url: URL, init: RequestInit) => Response;
let courtConfig: Record<string, unknown> = {};
const tests: unknown[][] = [];
const recorded: unknown[] = [];

vi.mock('./engine/server/db', () => ({ db: { $queryRaw: async () => [] } }));
vi.mock('./engine/server/heartbeat', () => ({ reportService: async () => undefined }));
vi.mock('./engine/server/integrationConfig', () => ({
  getIntegration: async (kind: string) => ({ kind, exists: true, enabled: true, config: courtConfig, secrets: {} }),
  saveIntegration: async () => undefined,
  recordIntegrationTest: async (...args: unknown[]) => void tests.push(args),
}));
vi.mock('./engine/server/publicCourts/events', async (original) => ({ ...(await original<object>()), recordPublicEvent: async (event: unknown) => (recorded.push(event), 'event') }));
vi.mock('./engine/server/publicCourts/limiter', () => ({ acquireCourtSlot: async () => ({ release: async () => undefined }) }));
vi.mock('./engine/server/publicCourts/egress', () => ({ courtFetch: async (url: URL, init: RequestInit) => portal(url, init) }));

const { testPublicCourt } = await import('./engine/server/publicCourts/admin');
const { PUBLIC_QUERY_TIMING } = await import('./engine/server/publicCourts/service');
PUBLIC_QUERY_TIMING.transientRetryMs = 0;

const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const reset = () => {
  throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
};
const pje = (url: URL, init: RequestInit) =>
  html(
    init.method === 'POST'
      ? '<p>Consulta pública</p><table><tbody id="fPP:processosTable:tb"></tbody></table>'
      : '<form id="fPP" action="/pje/x"><input name="fPP:numProcesso-inputNumeroProcesso" value=""><input name="javax.faces.ViewState" value="1"></form>',
  );
const run = (court: PublicCourt, main: () => Response, other = pje) => {
  portal = (url, init) => (url.hostname.startsWith('eproc') ? main() : other(url, init));
  return testPublicCourt(court);
};

beforeEach(() => {
  tests.length = 0;
  courtConfig = {};
});

describe('principal fora do ar e outro sistema no ar', () => {
  it.each([
    ['interrompe a conexão', reset, 'está fora do ar'],
    ['responde com erro', () => new Response('', { status: 503 }), 'está fora do ar'],
    ['recusa o acesso', () => new Response('', { status: 403 }), 'recusou o acesso'],
  ])('o eproc %s: a consulta é testada no PJe, e o resultado diz isso', async (_, main, reason) => {
    const result = await run('TJMG', main as () => Response);
    expect(result).toEqual({
      ok: true,
      message: `Consulta funcionando pelo PJe. O eproc ${reason}.`,
      steps: [
        { label: 'Portal do tribunal', ok: true, message: `O eproc ${reason}; PJe acessível.` },
        { label: 'Consulta processual', ok: true, message: 'Consulta concluída (número de teste não encontrado, como esperado).' },
      ],
    });
    expect(tests).toEqual([['PUBLIC_TJMG', true, result.message]]);
  });

  it('processo de referência que só o principal tem: falha, com o motivo', async () => {
    courtConfig = { testNumber: '50001233220228130024' };
    expect(await run('TJMG', reset)).toMatchObject({
      ok: false,
      steps: [{ ok: true }, { label: 'Consulta processual', ok: false, message: 'O tribunal interrompeu a conexão.' }],
    });
    expect(recorded.at(-1)).toMatchObject({ kind: 'TEST', outcome: 'ERROR', errorCode: 'UNAVAILABLE' });
  });

  it('os dois fora do ar: o teste falha com a causa', async () => {
    expect(await run('TJMG', reset, reset)).toMatchObject({ ok: false, message: 'O tribunal interrompeu a conexão.', steps: [{ ok: false }, { ok: false }] });
  });

  it('página do principal que mudou de formato continua sendo falha', async () => {
    expect(await run('TJMG', () => html('<h1>Novo portal</h1>'))).toMatchObject({ ok: false, steps: [{ ok: false }, { ok: false }] });
  });
});
