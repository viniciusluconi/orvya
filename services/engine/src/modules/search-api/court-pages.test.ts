/**
 * Páginas inesperadas dos portais: desconhecida, vazia, cortada, em manutenção e com itens ilegíveis. Página não
 * reconhecida é erro, nunca lista vazia nem "não encontrado". Páginas sintéticas e portais simulados no próprio
 * processo; nenhum pedido sai da máquina.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readPublicCourtConfig } from './engine/server/publicCourts/config';
import { eprocAccountDetailPage, type ConnectorDeps } from './engine/server/publicCourts/connectors';
import { PUBLIC_COURT_DEFS, type PublicCourtDef } from './engine/server/publicCourts/courts';
import { parseEprocDetail } from './engine/server/publicCourts/parsers';
import { CourtSession } from './engine/server/publicCourts/session';
import type { PublicCourt } from '@prisma/client';

const fixture = (name: string) => readFileSync(join(__dirname, '../../../test/fixtures/search-api', name), 'utf8');
const EPROC = '60012342020268160021';
const html = (body: string, init: ResponseInit = {}) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, ...init });

/** Portal simulado: responde pelo caminho e pela busca; o que não estiver previsto é 404. */
function portal(answer: (url: URL, init: RequestInit) => Response | string | null, requests: string[] = []) {
  return (async (url: URL, init: RequestInit) => {
    requests.push(`${init.method ?? 'GET'} ${url.pathname}${url.search}`);
    const reply = answer(url, init);
    return reply === null ? new Response('', { status: 404 }) : typeof reply === 'string' ? html(reply) : reply;
  }) as NonNullable<ConnectorDeps['fetch']>;
}

function deps(court: PublicCourt, fetch: NonNullable<ConnectorDeps['fetch']>, definition?: PublicCourtDef): ConnectorDeps {
  const config = readPublicCourtConfig(court, {
    kind: PUBLIC_COURT_DEFS[court].integration, exists: true, enabled: true, config: {}, secrets: {},
    updatedAt: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null,
  });
  return { court, config, solver: null, fetch, definition, trace: { captcha: 'NONE' } };
}

const failure = (work: () => unknown) =>
  Promise.resolve().then(work).then(() => null, (error: Error & { code?: string }) => error);

const eprocPage = (rows: string, extra = '') =>
  fixture('eproc-detail.html').replace(/<tr class="infraTrClara"><td>2<\/td>[\s\S]*?<\/table>/, `${rows}</table>${extra}`);

describe('eproc: página não reconhecida é erro', () => {
  it('capa sem a tabela de eventos não vira histórico vazio e completo', async () => {
    const page = fixture('eproc-detail.html').replace('<th class="infraTh">Evento</th>', '<th class="infraTh">Ocorrência</th>');
    expect(await failure(() => parseEprocDetail(page, 'TJPR', EPROC))).toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('tabela de eventos sem nenhuma linha (página cortada) também não', async () => {
    expect(await failure(() => parseEprocDetail(eprocPage(''), 'TJPR', EPROC))).toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('eproc com a conta', () => {
  const menu = '<a href="controlador.php?acao=sair&hash=1">Sair</a>';
  const form = `${menu}<form action="controlador.php?acao=pesquisa_rapida&hash=2"><input type="text" name="txtNumProcessoPesquisaRapida" value=""></form>`;
  const search = (result: string) => {
    const def = PUBLIC_COURT_DEFS.TJPR;
    const session = new CourtSession(def.baseUrl, { fetch: portal((_url, init) => (init.method === 'POST' ? result : form)) });
    return failure(() => eprocAccountDetailPage(session, EPROC, def));
  };
  it('resultado não reconhecido não é "não encontrado"', async () => {
    expect(await search(`${menu}<h1>Painel do Advogado</h1>`)).toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('"nenhum registro" e "processo não encontrado" continuam "não encontrado"', async () => {
    expect(await search(`${menu}<div id="infraLabelTabelaNenhumRegistro">Nenhum registro encontrado.</div>`)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await search(`${menu}<div class="infraAviso">Processo não encontrado.</div>`)).toMatchObject({ code: 'NOT_FOUND' });
  });
});
