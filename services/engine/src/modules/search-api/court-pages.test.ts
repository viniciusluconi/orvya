/**
 * Páginas inesperadas dos portais: desconhecida, vazia, cortada, em manutenção e com itens ilegíveis. Página não
 * reconhecida é erro, nunca lista vazia nem "não encontrado". Páginas sintéticas e portais simulados no próprio
 * processo; nenhum pedido sai da máquina.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readPublicCourtConfig } from './engine/server/publicCourts/config';
import { eprocAccountDetailPage, projudiAccountDetail, type ConnectorDeps } from './engine/server/publicCourts/connectors';
import { PUBLIC_COURT_DEFS, type PublicCourtDef } from './engine/server/publicCourts/courts';
import { classifyProjudiResult, parseEprocDetail, parseProjudiDetail } from './engine/server/publicCourts/parsers';
import { CourtSession } from './engine/server/publicCourts/session';
import type { PublicCourt } from '@prisma/client';

const fixture = (name: string) => readFileSync(join(__dirname, '../../../test/fixtures/search-api', name), 'utf8');
const EPROC = '60012342020268160021';
const PROJUDI = '00350000620258160021';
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

describe('Projudi: página não reconhecida é erro', () => {
  const number = '0035000-06.2025.8.16.0021';
  it('só é "não encontrado" quando o portal o diz', () => {
    expect(classifyProjudiResult('<html><body><h1>Bem-vindo</h1></body></html>', PROJUDI).kind).toBe('UNKNOWN');
    expect(classifyProjudiResult('', PROJUDI).kind).toBe('UNKNOWN');
    expect(classifyProjudiResult('<table class="resultTable"><tr><td>Nenhum registro encontrado</td></tr></table>', PROJUDI).kind).toBe('NOT_FOUND');
    // A tabela com outra aninhada termina antes do aviso; a frase da página basta.
    expect(classifyProjudiResult('<table class="resultTable"><tr><td><table></table>Nenhum registro encontrado</td></tr></table>', PROJUDI).kind).toBe('NOT_FOUND');
    expect(classifyProjudiResult('<ul id="ulMensErros"><li>Processo não encontrado</li></ul>', PROJUDI).kind).toBe('NOT_FOUND');
  });
  it('página do processo sem andamentos não vira histórico vazio e completo', async () => {
    const page = fixture('projudi-detail-sintetico.html').replace(/<tbody>[\s\S]*?<\/tbody>/, '<tbody></tbody>');
    expect(page).toContain(number);
    expect(await failure(() => parseProjudiDetail(page, PROJUDI))).toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  const logout = '<a href="/projudi/logon.do?actionType=logout">Sair</a>';
  const form = (field: string) =>
    `${logout}<form id="buscaProcessosQualquerInstanciaForm" action="/projudi/processo/buscaProcessosQualquerInstancia.do?actionType=pesquisar"><input type="text" name="${field}" value=""><input type="hidden" name="numeroProcesso" value=""></form>`;
  const none = `${logout}<table class="resultTable"><tr><td>Nenhum registro encontrado</td></tr></table>`;
  /** Busca da conta: 1º a de processos, depois a troca para "Buscar Recursos" e a busca do recurso. */
  const search = (first: string, switched: string, appeal: string) => {
    const session = new CourtSession('https://projudi.tjpr.jus.br', {
      fetch: portal((_url, init) => {
        if (init.method !== 'POST') return form('x');
        const body = String(init.body);
        return /instanciaSuperior=true/.test(body) ? switched : /numeroRecurso=\d/.test(body) ? appeal : first;
      }),
    });
    return failure(() => projudiAccountDetail(session, PROJUDI));
  };
  it('conta: página desconhecida na busca não é "não encontrado", nem quando o recurso não existe', async () => {
    const unknown = `${logout}<h1>Mesa do Advogado</h1>`;
    expect(await search(unknown, form('numeroRecurso'), none)).toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(await search(none, form('numeroRecurso'), unknown)).toMatchObject({ code: 'INVALID_RESPONSE' });
    // Sem o formulário da "Buscar Recursos" ninguém procurou o recurso.
    expect(await search(none, unknown, none)).toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(await search(none, form('numeroRecurso'), none)).toMatchObject({ code: 'NOT_FOUND' });
  });
});
