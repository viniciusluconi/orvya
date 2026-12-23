import { createHash } from 'node:crypto';
import { formatCnjNumber } from '../../lib/cnj';
import { attribute, brDateTime, brMoney, elementById, htmlLines, htmlText, tableRows } from './html';
import { formFields, lawyerWithOab, parseCaptcha, tencentScript } from './parsers';

/** Magistrado na resposta JSON, quando informado ("magistrado", "juiz", com nome ou objeto). */
function judgeOf(value: Record<string, unknown>): string | null {
  for (const key of ['magistrado', 'juiz', 'nomeMagistrado', 'nomeJuiz']) {
    const item = value[key];
    const name =
      typeof item === 'string'
        ? item.trim()
        : item && typeof item === 'object' && !Array.isArray(item)
          ? String((item as Record<string, unknown>).nome ?? '').trim()
          : '';
    if (name) return name.slice(0, 300);
  }
  return null;
}
import { CourtSession } from './session';
import { PUBLIC_SEALED_MESSAGE, PublicCourtError, unreadableReason, type PublicMovement, type PublicParty, type PublicProcess } from './types';
import { PUBLIC_COURT_DEFS } from './courts';
import { solveChallenge, type ConnectorDeps } from './connectors';
import type { PageResponse } from './session';
import { publicCourtDate } from './dates';

type Json = Record<string, unknown>;
const record = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
export function parseRegionalProcess(
  value: unknown,
  deps: Pick<ConnectorDeps, 'court'>,
  digits: string,
): PublicProcess {
  if (!record(value)) throw new PublicCourtError('INVALID_RESPONSE');
  if (value.segredo === true || value.segredoJustica === true || value.sigiloso === true)
    throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
  const number = text(value.numeroUnico ?? value.numeroProcesso);
  if (!number || number.replace(/\D/g, '') !== digits) throw new PublicCourtError('INVALID_RESPONSE');
  const parties: PublicParty[] = [];
  const polos = Array.isArray(value.partes) ? value.partes : [];
  for (const [key, pole] of [
    ['polosAtivos', 'ACTIVE'],
    ['polosPassivos', 'PASSIVE'],
  ] as const) {
    const entries = Array.isArray(value[key])
      ? value[key]
      : polos.filter((item) => record(item) && item.ativo === (pole === 'ACTIVE'));
    for (const item of entries) {
      if (!record(item) || item.sigilosa === true) continue;
      const name = text(item.descricao ?? item.nome);
      if (!name) continue;
      parties.push({
        name: name.slice(0, 1000),
        pole,
        role: null,
        kind: null,
        document: null,
        documentPrefix: null,
        lawyers: Array.isArray(item.advogados)
          ? item.advogados.flatMap((lawyer) => {
              const name = text(record(lawyer) ? lawyer.nome : lawyer);
              return name ? [{ name, oab: record(lawyer) ? text(lawyer.oab) : null }] : [];
            })
          : [],
      });
    }
  }
  const subject = text(value.assunto);
  return {
    court: deps.court,
    system: deps.court === 'TJMT' ? 'PJE' : 'PROJUDI',
    number: formatCnjNumber(digits),
    digits,
    filedAt: publicCourtDate(value.dataDistribuicao, deps.court),
    status: text(value.situacao),
    division: text(value.vara ?? value.orgaoJulgador),
    // Magistrado quando a API o informa (item 2.2); o contrato observado em 13/10/2026 não o trazia.
    judge: judgeOf(value),
    classe: text(value.classe),
    subjects: subject ? [{ name: subject, path: [], main: true }] : [],
    parties,
    claimAmount:
      typeof value.valorCausa === 'number' && value.valorCausa >= 0
        ? value.valorCausa
        : brMoney(text(value.valorCausa)),
    movements: [],
    movementsComplete: false,
  };
}

export function parseRegionalMovements(
  value: unknown,
  court: ConnectorDeps['court'],
): { movements: PublicMovement[]; total: number; partialReason: string | null } {
  if (!record(value) || !Array.isArray(value.data) || !Number.isSafeInteger(value.totalElements))
    throw new PublicCourtError('INVALID_RESPONSE');
  const occurrences = new Map<string, number>();
  let unreadable = 0;
  const movements = value.data.flatMap((item): PublicMovement[] => {
    if (!record(item)) throw new PublicCourtError('INVALID_RESPONSE');
    if (item.visibilidadeexterna === false || item.sigiloso === true) return [];
    const description = text(item.descricao);
    const at = publicCourtDate(item.data ?? item.dataMovimentacao, court) ?? brDateTime(description);
    if (!description || !at) {
      unreadable++;
      return [];
    }
    const sequence =
      typeof item.sequencial === 'number' && Number.isSafeInteger(item.sequencial) ? item.sequencial : null;
    const base =
      sequence === null
        ? `${at}:${createHash('sha256').update(description).digest('hex').slice(0, 16)}`
        : String(sequence);
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    return [
      {
        key: `${court}:PROJUDI:${base}${occurrence > 1 ? `:${occurrence}` : ''}`,
        at,
        description,
        sequence,
        detail: null,
      },
    ];
  });
  return {
    movements,
    total: Number(value.totalElements),
    partialReason: unreadableReason(movements.length, unreadable),
  };
}

async function json(
  session: CourtSession,
  url: string | URL,
  headers: Record<string, string> = {},
  options: { notFoundOn404?: boolean } = {},
): Promise<unknown> {
  const response = await session.get(url, { Accept: 'application/json', ...headers }, options);
  try {
    return JSON.parse(response.text) as unknown;
  } catch {
    throw new PublicCourtError('INVALID_RESPONSE');
  }
}

/**
 * Consulta Projudi/RR atual: Tencent observado no bundle oficial; token somente nesta sessão. O
 * "2º Grau" (recursos dos juizados) é o recurso `/recursos` da mesma API, com o mesmo token (rota
 * `/consulta/:numero/2` do frontend, 17/10/2026).
 */
async function runRoraima(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const resource = deps.definition?.grade === 'G2' ? 'recursos' : 'processos';
  const session = new CourtSession('https://consultaprojudi.tjrr.jus.br', {
    fetch: deps.fetch,
    signal: deps.signal,
  });
  const page = await session.get('https://consultaprojudi.tjrr.jus.br/');
  const asset = /<script\b[^>]*src=["']([^"']*\/assets\/index-[^"']+\.js)["']/.exec(page.text)?.[1];
  if (!asset) throw new PublicCourtError('INVALID_RESPONSE');
  const bundle = await session.get(new URL(asset, page.url));
  const appId = /VITE_CAPTCHA_SITEKEY:["'](\d+)["']/.exec(bundle.text)?.[1];
  if (!appId || !bundle.text.includes('TencentCaptcha')) throw new PublicCourtError('INVALID_RESPONSE');
  // Carregador global do Tencent (`TJNCaptcha-global.js`), também no bundle.
  const loader = tencentScript(bundle.text);
  const solution = await solveChallenge(
    deps,
    { kind: 'TENCENT', appId, ...(loader ? { script: loader } : {}) },
    page.url,
  );
  deps.trace.captcha = 'SOLVED';
  const headers = { Authorization: `${solution.fields?.randstr ?? ''}:${solution.value}` };
  // Número inexistente: 404 com `{"errors":["Item não encontrado"]}` (observado em 13/10/2026).
  const raw = await json(session, `/consilium-api/${resource}/${digits}`, headers, { notFoundOn404: true });
  const process = parseRegionalProcess(raw, deps, digits);
  const seen = new Set<string>();
  let complete = false;
  for (let index = 0; index < deps.config.maxMovementPages; index++) {
    const rawPage = await json(
      session,
      `/consilium-api/${resource}/${digits}/movimentacoes?page=${index}&size=100`,
      headers,
    );
    const parsed = parseRegionalMovements(rawPage, deps.court);
    process.partialReason ??= parsed.partialReason;
    for (const movement of parsed.movements) {
      if (!seen.has(movement.key)) {
        seen.add(movement.key);
        process.movements.push(movement);
      }
    }
    if ((index + 1) * 100 >= parsed.total) {
      complete = true;
      break;
    }
    if (!record(rawPage) || !Array.isArray(rawPage.data) || rawPage.data.length === 0)
      throw new PublicCourtError('INVALID_RESPONSE');
  }
  return { ...process, movementsComplete: complete && !process.partialReason };
}

/** Portais HTML: somente campos e URLs observados; mudanças de formulário interrompem a coleta. */
export function parseRegionalHtml(
  html: string,
  digits: string,
  deps: Pick<ConnectorDeps, 'court'>,
): PublicProcess {
  if (!htmlText(html).includes(formatCnjNumber(digits))) throw new PublicCourtError('INVALID_RESPONSE');
  const values = new Map<string, string>();
  for (const { cells } of tableRows(html)) {
    if (cells.length === 2)
      values.set(htmlText(cells[0]).replace(/:$/, '').trim().toLowerCase(), htmlText(cells[1]));
  }
  const get = (...labels: string[]) => labels.map((label) => values.get(label)).find(Boolean) ?? null;
  const classe = get('classe', 'classe processual', 'classe judicial');
  if (!classe) throw new PublicCourtError('INVALID_RESPONSE');
  const parties: PublicParty[] = [];
  for (const { cells } of tableRows(html)) {
    const role = htmlText(cells[0] ?? '')
      .replace(/:$/, '')
      .trim();
    if (
      !/^(?:autor|autora|réu|ré|requerente|requerido|requerida|polo ativo|polo passivo|terceiro|interessado)$/i.test(
        role,
      )
    )
      continue;
    for (const line of htmlLines(cells[1] ?? '')) {
      // Linha de advogado: fica com a parte anterior desta célula (item 2.2), com a OAB quando houver.
      if (/advogad|\bOAB\b/i.test(line)) {
        const last = parties.at(-1);
        const lawyer = lawyerWithOab(line.replace(/^\s*advogad[oa]s?\s*:?\s*/i, ''));
        if (last && lawyer.name && last.lawyers.length < 50) last.lawyers.push(lawyer);
        continue;
      }
      const name = line.replace(/\s*[-–]?\s*(?:CPF|CNPJ)\s*:.*$/i, '').trim();
      if (!name) continue;
      parties.push({
        name: name.slice(0, 1000),
        pole: /autor|requerente|ativo/i.test(role)
          ? 'ACTIVE'
          : /réu|ré|requerid|passivo/i.test(role)
            ? 'PASSIVE'
            : 'THIRD',
        role,
        document: null,
        documentPrefix: null,
        kind: null,
        lawyers: [],
      });
    }
  }
  const movements: PublicMovement[] = [];
  let unreadable = 0;
  const occurrences = new Map<string, number>();
  for (const { cells } of tableRows(html)) {
    const index = cells.findIndex((cell) => /^\d{2}\/\d{2}\/\d{4}/.test(htmlText(cell)));
    if (index < 0) continue;
    const at = brDateTime(htmlText(cells[index]));
    const description = htmlText(cells[index + 1] ?? '');
    if (!at || !description) {
      unreadable++;
      continue;
    }
    const base = `${at}:${createHash('sha256').update(description).digest('hex').slice(0, 16)}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    movements.push({
      key: `${deps.court}:${deps.court === 'TJSE' ? 'TJSE' : 'PROJUDI'}:${base}:${occurrence}`,
      at,
      description,
      sequence: null,
      detail: null,
    });
  }
  const partialReason = unreadableReason(movements.length, unreadable);
  const subject = get('assunto', 'assunto principal');
  return {
    court: deps.court,
    system: deps.court === 'TJSE' ? 'TJSE' : 'PROJUDI',
    number: formatCnjNumber(digits),
    digits,
    filedAt: brDateTime(get('data de distribuição', 'distribuição')),
    status: get('situação'),
    judge: get('juiz'),
    division: get('vara', 'serventia', 'órgão julgador'),
    classe,
    subjects: subject ? [{ name: subject, path: [], main: true }] : [],
    parties,
    claimAmount: brMoney(get('valor da causa')),
    movements,
    partialReason,
    movementsComplete:
      !partialReason &&
      movements.length > 0 &&
      !/p[aá]gina\s+\d+\s+de\s+[2-9]|pr[oó]xima p[aá]gina|paginador/i.test(htmlText(html)),
  };
}

/** "94 - PROCESSO CÍVEL E DO TRABALHO -> … -> Despejo" → o código e o último nível. */
function tjgoCodePath(value: string | null): { code: number | null; name: string } | null {
  if (!value) return null;
  const match = /^(\d+)\s*-\s*(.+)$/.exec(value);
  const name = (match?.[2] ?? value)
    .split(/\s*->\s*/)
    .filter(Boolean)
    .at(-1)
    ?.trim();
  return name ? { code: match ? Number(match[1]) : null, name } : null;
}

/**
 * Detalhe do Projudi do TJGO (`BuscaProcesso`, observado em 13/10/2026): número em
 * `#span_proc_numero`; partes nos `<fieldset>` "Polo Ativo | Autor" e "Polo Passivo | Réu"
 * (`span.nomes`); "Outras Informações" em pares `<div> Rótulo </div><span>valor</span>` (classe e
 * assunto como "código - ramo -> … -> folha"); andamentos em `tbody#tabListaProcesso`, uma linha
 * `filtro-entrada` por evento (Nº, tipo em `.filtro_tipo_movimentacao` com o complemento abaixo,
 * data e hora). A página traz todos os eventos: a lista é completa quando chega ao evento 1.
 */
export function parseTjgoDetail(
  html: string,
  digits: string,
  deps: Pick<ConnectorDeps, 'court'>,
): PublicProcess {
  const number = formatCnjNumber(digits);
  if (htmlText(elementById(html, 'span_proc_numero') ?? '') !== number)
    throw new PublicCourtError('INVALID_RESPONSE');
  const values = new Map<string, string>();
  for (const match of html.matchAll(/<div\b[^>]*>([^<]{1,60})<\/div>\s*<span\b[^>]*>([\s\S]*?)<\/span>/gi)) {
    const label = htmlText(match[1]).toLocaleLowerCase('pt-BR');
    if (label && !values.has(label)) values.set(label, htmlText(match[2]));
  }
  const get = (label: string) => values.get(label) || null;
  const classe = tjgoCodePath(get('classe'));
  if (!classe) throw new PublicCourtError('INVALID_RESPONSE');
  const subject = tjgoCodePath(get('assunto(s)'));
  const parties: PublicParty[] = [];
  for (const match of html.matchAll(
    /<legend\b[^>]*>\s*Polo (Ativo|Passivo)\s*(?:\|\s*([^<]*?))?\s*<\/legend>([\s\S]*?)(?=<legend\b|<a\b[^>]*ProcessoParte|$)/gi,
  )) {
    for (const name of match[3].matchAll(
      /<span\b[^>]*class=["'][^"']*\bnomes\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi,
    )) {
      const text = htmlText(name[1]);
      if (text)
        parties.push({
          name: text.slice(0, 1000),
          pole: /ativo/i.test(match[1]) ? 'ACTIVE' : 'PASSIVE',
          role: match[2]?.trim().toUpperCase().slice(0, 80) || null,
          kind: null,
          document: null,
          documentPrefix: null,
          lawyers: [],
        });
    }
    // Advogados do polo (item 2.2): linhas com OAB dentro do mesmo bloco, na última parte lida.
    const last = parties.at(-1);
    if (last)
      for (const line of htmlLines(match[3]))
        if (/\bOAB\b/i.test(line) && last.lawyers.length < 50) {
          const lawyer = lawyerWithOab(line.replace(/^\s*advogad[oa]s?\s*:?\s*/i, ''));
          if (lawyer.oab && lawyer.name) last.lawyers.push(lawyer);
        }
  }
  const movements: PublicMovement[] = [];
  let unreadable = 0;
  for (const { attrs, cells } of tableRows(elementById(html, 'tabListaProcesso') ?? '')) {
    if (!/filtro-entrada/.test(attrs)) continue;
    const sequence = Number(htmlText(cells[0] ?? ''));
    const kind = /<span\b[^>]*filtro_tipo_movimentacao[^>]*>([\s\S]*?)<\/span>([\s\S]*)$/i.exec(
      cells[1] ?? '',
    );
    const description = htmlText(kind?.[1] ?? cells[1] ?? '');
    const at = brDateTime(htmlText(cells[2] ?? ''));
    if (!Number.isSafeInteger(sequence) || sequence <= 0 || !description || !at) {
      unreadable++;
      continue;
    }
    movements.push({
      key: `${deps.court}:PROJUDI:${sequence}`,
      at,
      description: description.slice(0, 2000),
      sequence,
      detail: htmlText(kind?.[2] ?? '').slice(0, 2000) || null,
    });
  }
  const partialReason = unreadableReason(movements.length, unreadable);
  return {
    court: deps.court,
    system: 'PROJUDI',
    number,
    digits,
    filedAt: brDateTime(get('dt. distribuição')),
    status: get('status'),
    division: get('serventia'),
    judge: get('juiz') ?? get('juiz responsável') ?? get('magistrado'),
    classe: classe.name,
    classCode: classe.code,
    subjects: subject ? [{ name: subject.name, path: [], main: true, code: subject.code }] : [],
    parties,
    claimAmount: brMoney(get('valor da causa')),
    movements: movements.sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0)),
    movementsComplete: !partialReason && movements.some((movement) => movement.sequence === 1),
    partialReason,
  };
}

/** Aviso do TJGO na variável `mensagemErro` do `<script>` da página (fora do texto visível). */
function tjgoMessage(html: string): string {
  return /\bmensagemErro\s*=\s*'([^']*)'/.exec(html)?.[1] ?? '';
}

/**
 * Botão de busca do formulário: `<input type="submit|button|image">` ou `<button>`, pelo `value`,
 * `title`, nome ou texto interno — o `p:commandButton` do PrimeFaces não tem `value` e põe o rótulo
 * num `<span>` (`<button name="form:j_idt20"><span class="ui-button-text">Consultar</span></button>`).
 */
function searchButton(body: string): string | null {
  for (const match of body.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>|<input\b[^>]*>/gi)) {
    const tag = /^<[^>]*>/.exec(match[0])?.[0] ?? '';
    if (/^<input/i.test(tag) && !/^(?:submit|button|image)$/i.test(attribute(tag, 'type') ?? '')) continue;
    const label = [
      attribute(tag, 'value'),
      attribute(tag, 'title'),
      attribute(tag, 'name'),
      htmlText(match[1] ?? ''),
    ].join(' ');
    if (/consultar|pesquisar|buscar|localizar/i.test(label)) return tag;
  }
  return null;
}

/** Opção do `PrimeFaces.ab({s:"…",f:"…",p:"…",u:"…"})` do botão (`null`: ausente). */
function primeFacesOption(onclick: string, key: string): string | null {
  const config = /PrimeFaces\.ab\(\{([\s\S]*?)\}\)/.exec(onclick)?.[1];
  return config ? (new RegExp(`(?:^|,)\\s*${key}:\\s*["']([^"']*)["']`).exec(config)?.[1] ?? null) : null;
}

/** JSF/HTML público: descobre campos e botão na resposta, sem executar JavaScript do portal. */
async function submitPublicNumber(
  session: CourtSession,
  page: PageResponse,
  digits: string,
): Promise<PageResponse> {
  for (const match of page.text.matchAll(/<form\b[^>]*>/gi)) {
    const id = attribute(match[0], 'id');
    const body = id ? elementById(page.text, id) : null;
    if (!body || /type=["']password["']/i.test(body)) continue;
    const fields = formFields(body);
    const number = fields.find(([name]) =>
      /(?:numeroProcesso|numeroUnico|ProcessoNumero|numProcesso|numeroCNJ|cnj)(?:$|:)/i.test(name),
    )?.[0];
    if (!number) continue;
    const send = fields.filter(([name]) => name !== number);
    send.push([number, formatCnjNumber(digits)]);
    const button = searchButton(body);
    if (!button)
      throw new PublicCourtError('INVALID_RESPONSE', 'O portal mudou o botão da consulta pelo número.');
    const name = attribute(button, 'name') ?? attribute(button, 'id');
    if (!name)
      throw new PublicCourtError('INVALID_RESPONSE', 'O portal mudou o botão da consulta pelo número.');
    send.push([name, attribute(button, 'value') ?? name]);
    // Botão ajax do PrimeFaces: o que o `PrimeFaces.ab` mandaria, com os alvos do `u` (sem eles a
    // resposta parcial só renova o ViewState) ou, sem `u`, a página inteira.
    const onclick = attribute(button, 'onclick') ?? '';
    const source = primeFacesOption(onclick, 's');
    if (source)
      send.push(
        ['javax.faces.partial.ajax', 'true'],
        ['javax.faces.source', source],
        ['javax.faces.partial.execute', primeFacesOption(onclick, 'p') ?? '@all'],
        ['javax.faces.partial.render', primeFacesOption(onclick, 'u') ?? '@all'],
      );
    return session.post(new URL(attribute(match[0], 'action') ?? page.url, page.url), send, {
      Referer: page.url,
      ...(source ? { 'Faces-Request': 'partial/ajax' } : {}),
    });
  }
  throw new PublicCourtError('INVALID_RESPONSE', 'O portal mudou o formulário da consulta pelo número.');
}

/**
 * HTML da resposta do JSF: a página comum como veio; a resposta parcial do ajax (`<partial-response>`)
 * segue o `<redirect>` ou junta o conteúdo dos `<update>` (CDATA). `<error>` do JSF é recusa do pedido.
 */
async function facesHtml(session: CourtSession, response: PageResponse): Promise<string> {
  if (!/<partial-response\b/i.test(response.text)) return response.text;
  const redirectTag = /<redirect\b[^>]*>/i.exec(response.text)?.[0];
  const redirect = redirectTag ? attribute(redirectTag, 'url') : null;
  if (redirect) return (await session.get(new URL(redirect, response.url), { Referer: response.url })).text;
  if (/<error\b/i.test(response.text))
    throw new PublicCourtError('INVALID_RESPONSE', 'O portal recusou a consulta pelo número.');
  // "]]>" dentro do conteúdo vem partido em dois CDATA ("]]]]><![CDATA[>").
  const xml = response.text.replace(/\]\]><!\[CDATA\[/g, '');
  return [...xml.matchAll(/<update\b[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/update>/gi)]
    .map((update) => update[1])
    .join('\n');
}

const TJSE_NOT_FOUND =
  /nenhum (?:registro|processo|resultado)|processo n[aã]o (?:foi )?encontrado|n[aã]o foram encontrados processos/i;

/**
 * Resultado da consulta do TJSE: o detalhe direto ou, numa lista, o link (`href` comum) com o número
 * do processo, seguido uma vez. A mensagem de "não encontrado" só vale quando o detalhe não foi lido
 * (um detalhe com uma tabela vazia, "Nenhum registro", continua sendo o processo).
 */
async function tjseResult(
  session: CourtSession,
  html: string,
  url: string,
  digits: string,
  deps: ConnectorDeps,
): Promise<PublicProcess> {
  try {
    return parseRegionalHtml(html, digits, deps);
  } catch (error) {
    if (!(error instanceof PublicCourtError) || error.code !== 'INVALID_RESPONSE') throw error;
    const number = formatCnjNumber(digits);
    const link = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].find(
      (anchor) =>
        htmlText(anchor[1]).includes(number) &&
        /^[^#]/.test(attribute(anchor[0], 'href') ?? '#') &&
        !/^javascript:/i.test(attribute(anchor[0], 'href') ?? ''),
    );
    if (link)
      return parseRegionalHtml(
        (await session.get(new URL(attribute(link[0], 'href')!, url), { Referer: url })).text,
        digits,
        deps,
      );
    if (TJSE_NOT_FOUND.test(htmlText(html))) throw new PublicCourtError('NOT_FOUND');
    throw error;
  }
}

export async function runRegionalPortal(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  if (deps.court === 'TJRR') return runRoraima(digits, deps);
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  const session = new CourtSession(def.baseUrl, { fetch: deps.fetch, signal: deps.signal });
  let page = await session.get(def.portalUrl);
  const iframe = [...page.text.matchAll(/<iframe\b[^>]*src=["']([^"']+)["']/gi)]
    .map((match) => match[1])
    .find((url) => {
      try {
        return new URL(url, page.url).origin === 'https://interface-consultaprocessual.tjse.jus.br';
      } catch {
        return false;
      }
    });
  if (iframe) {
    const url = new URL(iframe, page.url);
    // Endpoint público explicitamente ligado pelo portal oficial de Sergipe.
    if (deps.court !== 'TJSE' || url.origin !== 'https://interface-consultaprocessual.tjse.jus.br')
      throw new PublicCourtError('INVALID_RESPONSE');
    const external = new CourtSession(url.origin, { fetch: deps.fetch, signal: deps.signal });
    page = await external.get(url);
    const captcha = parseCaptcha(page.text);
    if (captcha) {
      const solution = await solveChallenge(deps, captcha, page.url);
      if (solution.userAgent) external.userAgent = solution.userAgent;
      const captchaForm = /<form\b[^>]*id=["']formCaptcha["'][^>]*>/i.exec(page.text);
      const formBody = elementById(page.text, 'formCaptcha');
      const source = /PrimeFaces\.ab\(\{s:["']([^"']+)["'],f:["']formCaptcha["']/.exec(page.text)?.[1];
      if (!captchaForm || !formBody || !source) throw new PublicCourtError('INVALID_RESPONSE');
      const fields = formFields(formBody).filter(([name]) => name !== 'turnstile-hidden');
      // Como o `PrimeFaces.ab` do `remoteCommand` "redireciona": o id do componente também vai como
      // parâmetro (sem ele a ação não dispara e a resposta só renova o ViewState, sem o <redirect>).
      fields.push(
        ['turnstile-hidden', solution.value],
        ['javax.faces.partial.ajax', 'true'],
        ['javax.faces.source', source],
        ['javax.faces.partial.execute', '@all'],
        [source, source],
      );
      const result = await external.post(
        new URL(attribute(captchaForm[0], 'action') ?? page.url, page.url),
        fields,
        { Referer: page.url, 'Faces-Request': 'partial/ajax' },
      );
      const redirectTag = /<redirect\b[^>]*>/i.exec(result.text)?.[0];
      const redirect = redirectTag ? attribute(redirectTag, 'url') : null;
      if (!redirect) {
        await deps.solver?.rejected(solution);
        deps.trace.captcha = 'FAILED';
        throw new PublicCourtError('CAPTCHA_FAILED');
      }
      deps.trace.captcha = 'SOLVED';
      page = await external.get(new URL(redirect, result.url));
    }
    const result = await submitPublicNumber(external, page, digits);
    return tjseResult(external, await facesHtml(external, result), result.url, digits, deps);
  }
  const form = /<form\b[^>]*(?:id|name)=["']([^"']+)["'][^>]*>/i.exec(page.text);
  const formId = form ? (attribute(form[0], 'id') ?? attribute(form[0], 'name')) : null;
  const body = formId ? elementById(page.text, formId) : null;
  if (!form || !body) throw new PublicCourtError('INVALID_RESPONSE');
  const originalFields = formFields(body);
  const numberName = originalFields.find(([name]) =>
    /^(?:ProcessoNumero|numeroProcesso|numeroUnico)$/i.test(name),
  )?.[0];
  if (!numberName) throw new PublicCourtError('INVALID_RESPONSE');
  const fields = originalFields.filter(
    ([name]) => name !== numberName && !['PaginaAtual', 'g-recaptcha-response'].includes(name),
  );
  fields.push([numberName, formatCnjNumber(digits)]);
  if (deps.court === 'TJGO') fields.push(['PaginaAtual', '2'], ['imgSubmeter', 'Buscar']);
  const captcha = parseCaptcha(page.text);
  const solution = captcha ? await solveChallenge(deps, captcha, page.url) : null;
  if (solution) {
    fields.push(['g-recaptcha-response', solution.value]);
    if (solution.userAgent) session.userAgent = solution.userAgent;
  }
  const result = await session.post(new URL(attribute(form[0], 'action') ?? page.url, page.url), fields, {
    Referer: page.url,
  });
  const notice = deps.court === 'TJGO' ? tjgoMessage(result.text) : '';
  // Token recusado pelo anti-robô do TJGO: "O sistema de proteção identificou um comportamento incomum…".
  if (solution && /sistema de prote[cç][aã]o/i.test(notice)) {
    await deps.solver?.rejected(solution).catch(() => undefined);
    deps.trace.captcha = 'FAILED';
    throw new PublicCourtError('CAPTCHA_FAILED', 'O tribunal recusou o código do CAPTCHA.');
  }
  if (solution) {
    deps.trace.captcha = 'SOLVED';
    void deps.solver?.accepted(solution).catch(() => undefined);
  }
  const row = tableRows(result.text).find((row) =>
    htmlText(row.cells.join(' ')).includes(formatCnjNumber(digits)),
  );
  // Um detalhe com uma tabela vazia ("Nenhum registro") continua sendo o processo.
  if (
    !row &&
    elementById(result.text, 'span_proc_numero') === null &&
    /nenhum (?:registro|processo)|processo n[aã]o encontrado/i.test(`${htmlText(result.text)} ${notice}`)
  )
    throw new PublicCourtError('NOT_FOUND');
  const link = row?.cells
    .flatMap((cell) => [...cell.matchAll(/<a\b[^>]*>/gi)].map((match) => attribute(match[0], 'href')))
    .find((link) => link && !/^(?:#|javascript:)/i.test(link) && /processo|consulta/i.test(link));
  const detail = link ? await session.get(new URL(link, result.url), { Referer: result.url }) : result;
  return deps.court === 'TJGO'
    ? parseTjgoDetail(detail.text, digits, deps)
    : parseRegionalHtml(detail.text, digits, deps);
}
