/**
 * Páginas inesperadas dos portais: desconhecida, vazia, cortada, em manutenção e com itens ilegíveis. Página não
 * reconhecida é erro, nunca lista vazia nem "não encontrado". Páginas sintéticas e portais simulados no próprio
 * processo; nenhum pedido sai da máquina.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBrowserFetch } from './engine/server/publicCourts/browserFetch';
import { readPublicCourtConfig } from './engine/server/publicCourts/config';
import { connectorFor, eprocAccountDetailPage, projudiAccountDetail, projudiAccountSearch, type ConnectorDeps } from './engine/server/publicCourts/connectors';
import { PUBLIC_COURT_DEFS, type PublicCourtDef } from './engine/server/publicCourts/courts';
import { classifyProjudiResult, parseEprocDetail, parseEsajMovements, parseProjudiDetail } from './engine/server/publicCourts/parsers';
import { parsePjeJtDetail } from './engine/server/publicCourts/pjeJt';
import { CourtSession, looksUnavailable } from './engine/server/publicCourts/session';
import { parseStjPage } from './engine/server/publicCourts/stj';
import { parseTjmtDetail } from './engine/server/publicCourts/tjmt';
import { parseTjpaResponse } from './engine/server/publicCourts/tjpa';
import type { PublicCourt } from '@prisma/client';

const fixture = (name: string) => readFileSync(join(__dirname, '../../../test/fixtures/search-api', name), 'utf8');
const EPROC = '60012342020268160021';
const PROJUDI = '00350000620258160021';
const ESAJ = '10001230620228260100';
const esajDetail = '<span id="numeroProcesso">1000123-06.2022.8.26.0100</span><a href="show.do?processo.codigo=2S000TESTE000">x</a>';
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

describe('demais sistemas: vazio e desconhecido são coisas diferentes', () => {
  const run = (court: PublicCourt, digits: string, fetch: NonNullable<ConnectorDeps['fetch']>) =>
    connectorFor(court)(digits, deps(court, fetch));

  it('PJe: a linha do processo vale mais que a contagem "10 resultados encontrados"', async () => {
    const digits = '00111531920268173090';
    const number = '0011153-19.2026.8.17.3090';
    const process = await run('TJPE', digits, portal((url, init) => {
      if (init.method === 'POST')
        return `<table><tbody id="fPP:processosTable:tb"><tr><td>ProceComCiv ${number} <a onclick="openPopUp('x','/1g/ConsultaPublica/DetalheProcessoConsultaPublica/listView.seam?ca=1')">ver</a></td></tr></tbody></table>10 resultados encontrados`;
      if (/DetalheProcesso/.test(url.pathname))
        return `<html>${number}<dl><dt>Classe judicial</dt><dd>PROCEDIMENTO COMUM CÍVEL (7)</dd></dl><table><tbody id="j:processoEvento:tb"><tr><td>30/04/2026 10:30:31 - Distribuído</td></tr></tbody></table>1 resultados encontrados</html>`;
      return '<form id="fPP" action="/1g/lista.seam"><input type="text" name="fPP:numProcesso-inputNumeroProcesso" value=""><input type="hidden" name="javax.faces.ViewState" value="1"></form>';
    }));
    expect(process.movements.map((item) => item.description)).toEqual(['Distribuído']);
  });

  it('TJGO: detalhe do processo com uma tabela vazia continua sendo o processo', async () => {
    const digits = '50000012020268090051';
    const page = `<span id="span_proc_numero">5000001-20.2026.8.09.0051</span><div>Classe</div><span>7 - Processo Cível -> Procedimento Comum</span>
      <table><tr><td>Nenhum registro de apensos</td></tr></table>
      <table><tbody id="tabListaProcesso"><tr class="filtro-entrada"><td>1</td><td><span class="filtro_tipo_movimentacao">Distribuído</span></td><td>01/02/2026 10:00:00</td></tr></tbody></table>`;
    const process = await run('TJGO', digits, portal((_url, init) =>
      init.method === 'POST' ? page : '<form id="f" action="BuscaProcesso"><input type="text" name="ProcessoNumero" value=""></form>'));
    expect(process.movements).toHaveLength(1);
    expect(await failure(() => run('TJGO', digits, portal((_url, init) =>
      init.method === 'POST' ? '<p>Nenhum processo encontrado</p>' : '<form id="f" action="BuscaProcesso"><input type="text" name="ProcessoNumero" value=""></form>')))).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('PJe-JT: resposta 200 em branco não é "não encontrado" e detalhe sem a lista de itens não é histórico vazio', async () => {
    const digits = '00000018120265090001';
    const json = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    expect(await failure(() => run('TRT9', digits, portal(() => json(''))))).toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(await failure(() => run('TRT9', digits, portal(() => json('[]'))))).toMatchObject({ code: 'NOT_FOUND' });
    expect(await failure(() => run('TRT9', digits, portal(() => new Response(null, { status: 204 }))))).toMatchObject({ code: 'NOT_FOUND' });
    const detail = { numero: digits, classe: 'ATOrd' };
    expect(await failure(() => parsePjeJtDetail(detail, digits, { court: 'TRT9' }))).toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(parsePjeJtDetail({ ...detail, itensProcesso: [] }, digits, { court: 'TRT9' }).movements).toEqual([]);
  });

  it('e-SAJ: tabela com andamentos que o leitor não entende é erro; tabela vazia, não', async () => {
    const table = (rows: string) => `<table><tbody id="tabelaTodasMovimentacoes">${rows}</tbody></table>`;
    expect(await failure(() => parseEsajMovements(table('<tr class="novoFormato"><td>24/05/2026</td><td>Conclusos</td></tr>')))).toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(parseEsajMovements(table('')).movements).toEqual([]);
  });

  it('TJPA: andamentos só no bloco do 2º grau, que o leitor não lê, são erro', async () => {
    const xml = (block: string) => `<ns2:dadosProcessoCNJResponse><return><classe>APELAÇÃO</classe><numeroCNJ>0000001-20.2016.8.14.0301</numeroCNJ>${block}<status><resultado>SUCESSO</resultado></status></return></ns2:dadosProcessoCNJResponse>`;
    const digits = '00000012020168140301';
    expect(await failure(() => parseTjpaResponse(xml('<movimentos2g><x>1</x></movimentos2g>'), digits))).toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(parseTjpaResponse(xml(''), digits)).toMatchObject({ kind: 'PROCESS' });
  });

  it('STJ: quadro das fases sem nenhuma fase reconhecida é erro', async () => {
    const page = '<div id="idDivDetalhes"><div><span class="classSpanDetalhesLabel">PROCESSO:</span><span class="classSpanDetalhesTexto">REsp 1</span></div></div><div id="idDivFases"><div class="novaLinha">01/02/2026 Conclusos</div></div>';
    const known = page.replace(/<div class="novaLinha">.*?<\/div>/, '<div class="classDivFaseLinha"><span class="classSpanFaseData">01/02/2026</span><span class="classSpanFaseTexto">Conclusos</span></div>');
    expect(parseStjPage(known, '00000012020263000000', { court: 'STJ' }).movements).toHaveLength(1);
    expect(await failure(() => parseStjPage(page, '00000012020263000000', { court: 'STJ' }))).toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('um andamento ilegível não derruba os demais', () => {
  const row = (n: number, at: string, text: string) => `<tr id="trEvento${n}"><td>${n}</td><td>${at}</td><td>${text}</td><td></td><td></td></tr>`;
  const at = '09/10/2026 16:46:05';

  it('eproc: aproveita os legíveis, marca parcial e diz qual evento', async () => {
    const p = parseEprocDetail(eprocPage([row(3, at, 'Conclusos'), row(2, '', 'Ato sem data'), row(1, at, 'Distribuído')].join('')), 'TJPR', EPROC);
    expect(p.movements.map((m) => m.sequence)).toEqual([3, 1]);
    expect(p).toMatchObject({ movementsComplete: false, partialReason: '1 andamento sem data ou texto (evento 2)' });
    // Mais ilegíveis que legíveis: o formato mudou.
    const changed = eprocPage([row(3, '', 'A'), row(2, '', 'B'), row(1, at, 'C')].join(''));
    expect(await failure(() => parseEprocDetail(changed, 'TJPR', EPROC))).toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('e-SAJ: idem, também com a linha sem a célula da data', async () => {
    const line = (date: string, text: string) => `<tr class="containerMovimentacao"><td class="dataMovimentacao">${date}</td><td></td><td class="descricaoMovimentacao">${text}</td></tr>`;
    const page = parseEsajMovements(`<table id="tabelaTodasMovimentacoes">${line('24/05/2026', 'Conclusos')}${line('', 'Sem data')}${line('20/05/2026', 'Distribuído')}</table>`);
    expect(page.movements.map((m) => m.description)).toEqual(['Conclusos', 'Distribuído']);
    expect(page.unreadable).toBe(1);
    const run = (rows: string) =>
      connectorFor('TJSP')(ESAJ, deps('TJSP', portal((url) =>
        url.pathname.endsWith('search.do') ? esajDetail : `<table id="tabelaTodasMovimentacoes">${rows}</table>`)));
    expect(await run(line('24/05/2026', 'Conclusos') + line('', 'Sem data'))).toMatchObject({
      movementsComplete: false,
      partialReason: '1 andamento sem data ou texto',
    });
    // Só ilegíveis: o formato mudou.
    expect(await failure(() => run(line('', 'Sem data')))).toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('PJe-JT, TJMT e STJ: idem', () => {
    const jt = parsePjeJtDetail(
      { numero: '00000018120265090001', classe: 'ATOrd', itensProcesso: [{ data: '2026-05-24T10:00', titulo: 'Conclusos' }, { data: '2026-05-23T10:00', titulo: '' }] },
      '00000018120265090001', { court: 'TRT9' });
    expect(jt.movements).toHaveLength(1);
    expect(jt).toMatchObject({ movementsComplete: false, partialReason: '1 andamento sem data ou texto' });
    const mt = parseTjmtDetail({ numeroUnico: '1', classe: { nome: 'X' }, partes: [], eventos: [{ data: '2026-05-24T10:00', tipo: 'Conclusos' }, { data: null, tipo: 'Y' }] }, '1');
    expect(mt).toMatchObject({ movementsComplete: false, partialReason: '1 andamento sem data ou texto' });
  });
});

describe('histórico em mais de uma página', () => {
  /** Linhas da tabela de eventos do eproc, do evento `last` ao `first`. */
  const rows = (last: number, first: number) =>
    Array.from({ length: last - first + 1 }, (_, index) => last - index)
      .map((n) => `<tr id="trEvento${n}"><td>${n}</td><td>09/10/2026 16:46:05</td><td>Ato ${n}</td><td></td><td></td></tr>`)
      .join('');
  const link = '<a href="externo_controlador.php?acao=processo_seleciona_publica&amp;todos=S&amp;hash=9">Listar todos os eventos</a>';
  const form = '<form id="frmProcessoLista" action="externo_controlador.php?acao=processo_consulta_publica"><input type="text" name="txtNumProcesso" value=""></form>';
  const run = (first: string, more: (url: URL) => Response | string | null, requests: string[] = [], knownKeys?: ReadonlySet<string>) =>
    connectorFor('TJPR')(EPROC, {
      ...deps('TJPR', portal((url, init) => (init.method === 'POST' ? first : /todos=S/.test(url.search) ? more(url) : form), requests)),
      knownKeys,
    });

  it('eproc: segue o link dos demais eventos até o evento 1', async () => {
    const process = await run(eprocPage(rows(150, 51), link), () => eprocPage(rows(150, 1)));
    expect(process.movements).toHaveLength(150);
    expect(process.movements[0].sequence).toBe(150);
    expect(process.movementsComplete).toBe(true);
  });
  it('eproc: a página seguinte pode vir só com as linhas', async () => {
    const process = await run(eprocPage(rows(150, 51), link), () => rows(50, 1));
    expect(process.movements).toHaveLength(150);
    expect(process.movementsComplete).toBe(true);
  });
  it('eproc: sem o link, ou com ele fora do ar, fica o que foi lido, como parcial', async () => {
    const reason = 'os eventos anteriores ao 51 não foram lidos';
    expect(await run(eprocPage(rows(150, 51)), () => null)).toMatchObject({ movementsComplete: false, partialReason: reason });
    const failed = await run(eprocPage(rows(150, 51), link), () => null);
    expect(failed).toMatchObject({ movementsComplete: false, partialReason: reason });
    expect(failed.movements).toHaveLength(100);
    // Fora do ar, a próxima coleta pode trazer o resto; endereço recusado, não.
    expect(failed.movementsRetry).toBe(false);
    const down = await run(eprocPage(rows(150, 51), link), () => html('', { status: 502 }));
    expect(down).toMatchObject({ movementsComplete: false, partialReason: reason, movementsRetry: true });
    // Página que se repete não prende a coleta.
    expect(await run(eprocPage(rows(150, 51), link), () => eprocPage(rows(150, 51), link))).toMatchObject({ movementsComplete: false });
  });
  it('eproc: o que já está gravado não é lido de novo', async () => {
    const requests: string[] = [];
    const process = await run(eprocPage(rows(150, 51), link), () => eprocPage(rows(150, 1)), requests, new Set(Array.from({ length: 120 }, (_, n) => `TJPR:EPROC:${n + 1}`)));
    expect(process).toMatchObject({ movementsComplete: true, partialReason: null });
    expect(requests).toHaveLength(2);
  });

  const projudi = (movements: string, next = false) =>
    fixture('projudi-detail-sintetico.html').replace(/<tbody>[\s\S]*?<\/tbody>/, `<tbody>${movements}</tbody>`) +
    (next ? '<a class="arrowNextOn" href="#">Próxima página</a>' : '');
  const act = (n: number, at = '11/09/2025 09:10:00') => `<tr><td>${n}</td><td>${at}</td><td>ATO ${n}</td><td>S</td></tr>`;
  it('Projudi: página do processo com "próxima página" não é o histórico completo', () => {
    expect(parseProjudiDetail(projudi(act(3) + act(2), true), PROJUDI)).toMatchObject({ movementsComplete: false });
    expect(parseProjudiDetail(projudi(act(2) + act(1)), PROJUDI)).toMatchObject({ movementsComplete: true });
  });
});

describe('Projudi com a conta: páginas de andamentos', () => {
  const logout = '<a href="/projudi/logon.do?actionType=logout">Sair</a>';
  const search = `${logout}<form id="buscaProcessosQualquerInstanciaForm" action="/projudi/processo/buscaProcessosQualquerInstancia.do?actionType=pesquisar"><input type="hidden" name="numeroProcesso" value=""></form>`;
  const act = (n: number, at = '11/09/2025 09:10:00') => `<tr><td>${n}</td><td>${at}</td><td>ATO ${n}</td><td>S</td></tr>`;
  const detail = (movements: string, next: boolean) =>
    `${logout}<form id="processoForm"><input type="hidden" name="movimentacoesPageSize" value="500"></form>` +
    fixture('projudi-detail-sintetico.html').replace(/<tbody>[\s\S]*?<\/tbody>/, `<tbody>${movements}</tbody>`) +
    (next ? '<a class="arrowNextOn" href="#">Próxima página</a>' : '');
  const run = (pages: (string | null)[]) => {
    const session = new CourtSession('https://projudi.tjpr.jus.br', {
      fetch: portal((url, init) => {
        const body = String(init.body ?? '');
        const page = /movimentacoesPageNumber=(\d+)/.exec(body)?.[1];
        if (page) return pages[Number(page) - 1];
        if (/selectedIcon=/.test(body)) return `${logout}`;
        return init.method === 'POST' ? pages[0] : search;
      }),
    });
    return projudiAccountSearch(session, PROJUDI);
  };
  it('lê todas, mesmo com linha ilegível na primeira, e guarda o motivo', async () => {
    const process = await run([detail(act(6) + act(5, '') + act(4), true), detail(act(3) + act(2) + act(1), false)]);
    expect(process.movements.map((item) => item.sequence).sort()).toEqual([1, 2, 3, 4, 6]);
    expect(process).toMatchObject({ movementsComplete: false, partialReason: '1 andamento sem data ou texto (sequência 5)' });
  });
  it('página seguinte fora do ar: ficam as já lidas, como parcial', async () => {
    const process = await run([detail(act(9), true), detail(act(8), true), null]);
    expect(process.movements).toHaveLength(2);
    expect(process).toMatchObject({ movementsComplete: false, partialReason: 'a página 3 dos andamentos não abriu' });
  });
});

describe('e-SAJ: cursor da página seguinte', () => {
  const page = (cursor: string) =>
    `<table id="tabelaTodasMovimentacoes"><tr class="containerMovimentacao"><td class="dataMovimentacao">24/05/2026</td><td class="descricaoMovimentacao">Conclusos</td></tr></table><input id="cursorMovimentacoesPaginado" value="${cursor}">`;
  it('com entidades do HTML ou caracteres de base64 é aceito', () => {
    expect(parseEsajMovements(page('abc/def&#x2B;ghi&#61;&#61;'))).toMatchObject({ cursor: 'abc/def+ghi==', brokenCursor: false });
  });
  it('fora do formato não descarta a página: a coleta fica parcial', async () => {
    expect(parseEsajMovements(page('x y'))).toMatchObject({ cursor: null, brokenCursor: true });
    const process = await connectorFor('TJSP')(ESAJ, deps('TJSP', portal((url) => (url.pathname.endsWith('search.do') ? esajDetail : page('x y')))));
    expect(process).toMatchObject({ movementsComplete: false, partialReason: 'a página seguinte dos andamentos não foi reconhecida' });
    expect(process.movements).toHaveLength(1);
  });
});

describe('instabilidade do portal', () => {
  it('distingue manutenção e página em branco do portal que só tem script, aviso ou formulário', () => {
    expect(looksUnavailable('<html><body></body></html>')).toBe(true);
    expect(looksUnavailable('<p>Serviço fora do ar.</p>')).toBe(true);
    expect(looksUnavailable('<html><script type="module" src="/assets/index-1.js"></script><div id="root"></div></html>')).toBe(false);
    expect(looksUnavailable('<p>Sistema PUSH indisponível no fim de semana</p><form action="search.do"></form>')).toBe(false);
  });
  it('erro de processamento do Projudi é falha do tribunal, que se tenta de novo', async () => {
    const session = new CourtSession('https://projudi.tjpr.jus.br', {
      fetch: portal(() => '<a href="/projudi/logon.do?actionType=logout">Sair</a>Erro no processamento da página'),
    });
    expect(await failure(() => projudiAccountDetail(session, PROJUDI))).toMatchObject({ code: 'UNAVAILABLE' });
  });
  it('navegador do Orvya fora do ar não é culpa do tribunal', async () => {
    const browser = createBrowserFetch(new Set(['x.jus.br']), fetch, 'http://127.0.0.1:1');
    expect(await failure(() => browser.fetch(new URL('https://x.jus.br/'), {}))).toMatchObject({
      code: 'UNAVAILABLE',
      message: 'O navegador que consulta este tribunal não respondeu.',
    });
  });
});
