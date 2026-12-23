import { createHash } from 'node:crypto';
import { formatCnjNumber } from '../../lib/cnj';
import { attribute, brDateTime, brMoney, elementById, htmlText, tableRows } from './html';
import {
  formFields,
  parseCaptcha,
  tencentScript,
  type CaptchaChallenge,
  type ImageCaptchaHint,
} from './parsers';
import { CourtSession, type PageResponse } from './session';
import { PublicCourtError, unreadableReason, type PublicMovement, type PublicParty, type PublicProcess } from './types';
import { PUBLIC_COURT_DEFS } from './courts';
import { solveChallenge, type ConnectorDeps } from './connectors';
import type { CaptchaSolution } from './captcha';

/** CAPTCHA de imagem do PJe 1.x (Seam) das seções do TRF5, observado em 17/10/2026: 6 dígitos. */
export const PJE_SEAM_CAPTCHA_HINT: ImageCaptchaHint = {
  case: false,
  numeric: 1,
  minLength: 6,
  maxLength: 6,
  comment: 'Digite os 6 números da imagem',
};

/**
 * PJe 1.x do Seam (seções da Justiça Federal da 5ª Região, `pje.jf*.jus.br/pjeconsulta`, perfis
 * alternativos do TRF5): formulário `consultaPublicaForm` (RichFaces/A4J), número em
 * `…:Processo:ProcessoDecoration:Processo`, imagem do CAPTCHA ligada à sessão
 * (`seam/resource/captcha`) com a resposta em `…:verifyCaptcha`, resolvida pelo solver
 * (`ImageToTextTask`, 6 dígitos), e a pesquisa por `A4J.AJAX.Submit` (`AJAXREQUEST`). O resultado é
 * lido como o do PJe 2.x (`pjeOutcome`).
 */
export async function runPjeSeam(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  const session = new CourtSession(def.baseUrl, { signal: deps.signal, fetch: deps.fetch });
  const page = await session.get(def.portalUrl);
  const formTag = /<form\b[^>]*\bid=["']consultaPublicaForm["'][^>]*>/i.exec(page.text);
  const body = elementById(page.text, 'consultaPublicaForm');
  if (!formTag || !body)
    throw new PublicCourtError('INVALID_RESPONSE', 'A consulta do PJe mudou de formato.');
  const fields = formFields(body);
  const numberField = fields.find(([name]) => /:Processo:ProcessoDecoration:Processo$/.test(name))?.[0];
  const captchaField = fields.find(([name]) => /:verifyCaptcha$/.test(name))?.[0];
  if (!numberField) throw new PublicCourtError('INVALID_RESPONSE', 'A consulta do PJe mudou de formato.');
  if (!fields.some(([name]) => name === 'javax.faces.ViewState')) {
    const state = /name=["']javax\.faces\.ViewState["'][^>]*value=["']([^"']+)["']/i.exec(page.text)?.[1];
    if (!state) throw new PublicCourtError('INVALID_RESPONSE');
    fields.push(['javax.faces.ViewState', state]);
  }
  const send = fields.filter(
    ([name]) => name !== numberField && name !== captchaField && !/:(?:pesq|limpa)$/.test(name),
  );
  send.push([numberField, formatCnjNumber(digits)]);
  let solution: CaptchaSolution | null = null;
  if (captchaField) {
    const img = /<img\b[^>]*id=["'][^"']*captchaImg["'][^>]*>/i.exec(body)?.[0];
    const src = img ? attribute(img, 'src') : null;
    if (!src) throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal mudou o CAPTCHA da consulta.');
    const image = await session.image(new URL(src.replace(/&amp;/g, '&'), page.url), { Referer: page.url });
    const mime = image.contentType?.split(';')[0].trim() ?? '';
    if (!/^image\//i.test(mime))
      throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal mudou o CAPTCHA da consulta.');
    solution = await solveChallenge(
      deps,
      { kind: 'IMAGE', image: image.text, mime, hint: PJE_SEAM_CAPTCHA_HINT },
      page.url,
    );
    send.push([captchaField, solution.value]);
  }
  send.push(['AJAXREQUEST', '_viewRoot'], ['consultaPublicaForm:pesq', 'consultaPublicaForm:pesq']);
  const result = await session.post(new URL(attribute(formTag[0], 'action') ?? page.url, page.url), send, {
    Referer: page.url,
  });
  return pjeOutcome(session, result, digits, deps, solution);
}

export function parsePjeForm(html: string) {
  const form = /<form\b[^>]*\bid=["']fPP["'][^>]*>/i.exec(html);
  const body = elementById(html, 'fPP');
  if (!form || !body) throw new PublicCourtError('INVALID_RESPONSE');
  const fields = formFields(body);
  const numberField = fields.find(([name]) => /numProcesso-inputNumeroProcesso$/.test(name))?.[0];
  if (!numberField || !fields.some(([name]) => name === 'javax.faces.ViewState'))
    throw new PublicCourtError('INVALID_RESPONSE');
  const ajaxFunction = /executarPesquisa\s*=\s*function\(\)\{([\s\S]*?)<\/script>/i.exec(body)?.[1];
  const actionField = ajaxFunction
    ? /['"]parameters['"]\s*:\s*\{\s*['"]([^'"]+)['"]/.exec(ajaxFunction)?.[1]
    : 'fPP:searchProcessos';
  if (!actionField?.startsWith('fPP:')) throw new PublicCourtError('INVALID_RESPONSE');
  // O carregador do Tencent fica antes do formulário.
  const captcha = parseCaptcha(body);
  const script = captcha?.kind === 'TENCENT' ? tencentScript(html) : null;
  return {
    action: attribute(form[0], 'action') ?? '',
    fields,
    numberField,
    actionField,
    captcha: captcha && script ? { ...captcha, script } : captcha,
    unsupportedCaptcha: unsupportedPjeCaptcha(html, captcha),
  };
}

/**
 * CAPTCHA ligado que o Orvya não resolve. O PJe 2.x da Justiça Federal (TRF1, TRF5 e TRF6,
 * 16/10/2026) traz `executarReCaptcha() { if (false) { hcaptcha.execute(); … } }`: desligado, a
 * pesquisa segue sem token. Com `if (true)`, o hCaptcha (sem tipo no 2Captcha) ou um reCAPTCHA sem
 * widget reconhecido: sem o token, a lista vazia viraria um falso "não encontrado".
 */
function unsupportedPjeCaptcha(body: string, captcha: CaptchaChallenge | null): string | null {
  const gate =
    /function\s+executarReCaptcha\s*\(\s*\)\s*\{\s*if\s*\(\s*(true|false)\s*\)\s*\{\s*(hcaptcha|grecaptcha)\.execute/.exec(
      body,
    );
  if (gate?.[1] === 'true' && (gate[2] === 'hcaptcha' || !captcha))
    return gate[2] === 'hcaptcha' ? 'hCaptcha' : 'reCAPTCHA';
  if (/class\s*=\s*["'][^"']*\bh-captcha\b/i.test(body)) return 'hCaptcha';
  return null;
}

/**
 * Rótulo → valor do detalhe da consulta pública do PJe 1º grau (`div.propertyView`, com
 * `div.name > label` e `div.value`; observado no TJMG em 13/10/2026), sem acentos de entidade.
 */
function propertyValues(html: string): Map<string, string> {
  const values = new Map<string, string>();
  const pattern =
    /<div\b[^>]*class=["']name["'][^>]*>\s*<label\b[^>]*>([\s\S]*?)<\/label>\s*<\/div>\s*<div\b[^>]*class=["']value\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
  for (const match of html.matchAll(pattern)) {
    const label = htmlText(match[1]).replace(/:$/, '').trim().toLocaleLowerCase('pt-BR');
    const value = htmlText(match[2]);
    if (label && value && !values.has(label)) values.set(label, value);
  }
  return values;
}

function labelValue(html: string, label: string, properties = propertyValues(html)): string | null {
  const property = properties.get(label.toLocaleLowerCase('pt-BR'));
  if (property) return property;
  for (const match of html.matchAll(/<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi)) {
    if (
      htmlText(match[1]).replace(/:$/, '').trim().toLocaleLowerCase('pt-BR') ===
      label.toLocaleLowerCase('pt-BR')
    )
      return htmlText(match[2]) || null;
  }
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const dt = new RegExp(
    `<dt\\b[^>]*>\\s*${escaped}\\s*:?[\\s\\S]*?<\\/dt>\\s*<dd\\b[^>]*>([\\s\\S]*?)<\\/dd>`,
    'i',
  ).exec(html);
  if (dt) return htmlText(dt[1]) || null;
  const value = new RegExp(
    `<(?:label|strong|span)\\b[^>]*>\\s*${escaped}\\s*:?\\s*<\\/(?:label|strong|span)>\\s*(?:<[^>]+>)*([^<]+)`,
    'i',
  ).exec(html);
  return value ? htmlText(value[1]) || null : null;
}

/**
 * Valor depois de um título em negrito (`<b>Órgão Julgador</b><br />19ª Vara Federal…`): o PJe 2.x
 * da Justiça Federal (TRF1 e TRF6, 16/10/2026) mostra o órgão julgador assim, sem o `label` do
 * `propertyView`.
 */
function boldValue(html: string, title: string): string | null {
  for (const match of html.matchAll(/<b>([\s\S]{1,80}?)<\/b>\s*(?:<br\s*\/?>\s*)?([^<]+)/gi)) {
    if (htmlText(match[1]).toLocaleLowerCase('pt-BR') !== title.toLocaleLowerCase('pt-BR')) continue;
    const value = htmlText(match[2]);
    if (value) return value.slice(0, 300);
  }
  return null;
}

/** "[CÍVEL] CARTA PRECATÓRIA CÍVEL (261)" → nome e código do CNJ. */
function pjeClass(value: string): { name: string; code: number | null } {
  const match = /^(?:\[[^\]]*\]\s*)?(.*?)\s*(?:\((\d+)\)?)?$/.exec(value.trim());
  return { name: match?.[1] || value, code: match?.[2] ? Number(match[2]) : null };
}

/** "RAMO (8826) - Nível (11781) - Assunto (11783)" → o assunto, com os níveis acima (do mais específico). */
function pjeSubject(value: string): PublicProcess['subjects'][number] {
  const levels = value
    .split(/\s+-\s+/)
    .map(pjeClass)
    .filter((level) => level.name);
  const main = levels.at(-1) ?? { name: value, code: null };
  return {
    name: main.name,
    path: levels
      .slice(0, -1)
      .map((level) => level.name)
      .reverse(),
    main: true,
    code: main.code,
  };
}

const PJE_LAWYER = /ADVOGAD|DEFENSOR|PROCURADOR/i;

/**
 * Polo do detalhe: cada linha "NOME - CPF: 084.***.***-** (AUTOR)" (`span.text-bold`); advogado,
 * defensor ou procurador ("NOME - OAB PR94049 - CPF: … (ADVOGADO)") é do participante anterior.
 */
function pjeParties(html: string, marker: string, pole: PublicParty['pole']): PublicParty[] {
  const body = new RegExp(`\\bid=["']([^"']*${marker}[^"']*:tb)["']`, 'i').exec(html)?.[1];
  const id = body ?? new RegExp(`\\bid=["']([^"']*${marker}[^"']*)["']`, 'i').exec(html)?.[1];
  if (!id) return [];
  const parties: PublicParty[] = [];
  for (const { cells } of tableRows(elementById(html, id) ?? '')) {
    const bold = /<span\b[^>]*class=["'][^"']*text-bold[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(
      cells[0] ?? '',
    )?.[1];
    const text = htmlText(bold ?? cells[0] ?? '');
    if (!text || /^Nome|^Parte$|^Participante$/i.test(text)) continue;
    const match =
      /^(.*?)(?:\s+-\s+OAB\s*:?\s*([A-Z]{2}\s*\d+[A-Z]?))?(?:\s+-\s+(CPF|CNPJ):\s*([\dA-Z.*/-]+))?\s*\(([^()]+)\)\s*$/.exec(
        text,
      );
    const name = (match?.[1] ?? text).trim().slice(0, 1000);
    const role = match?.[5]?.trim() ?? null;
    const previous = parties.at(-1);
    if (role && PJE_LAWYER.test(role) && previous) {
      previous.lawyers.push({ name, oab: match?.[2]?.replace(/\s+/g, '') ?? null });
      continue;
    }
    parties.push({
      name,
      pole,
      role,
      kind: match?.[3] === 'CPF' ? 'INDIVIDUAL' : match?.[3] === 'CNPJ' ? 'COMPANY' : null,
      document: null,
      documentPrefix: match?.[4] ? match[4].split('*')[0].replace(/[^0-9A-Z]/g, '') || null : null,
      lawyers: [],
    });
  }
  return parties;
}

/**
 * Somente detalhe do CNJ solicitado, campos públicos e movimentos com data reconhecida. Layout real
 * (TJMG, 13/10/2026): andamentos em `…:processoEvento:tb`, um por linha como "30/04/2026 10:30:31 -
 * Arquivado Definitivamente", e o total em "N resultados encontrados" logo depois da tabela; a
 * coleta é completa quando todos os andamentos do total estão na página.
 */
export function parsePjeDetail(
  html: string,
  digits: string,
  deps: Pick<ConnectorDeps, 'court'>,
): PublicProcess {
  // Página de erro do próprio PJe ao abrir o detalhe (TRF3, 19/10/2026: exceção do banco do
  // tribunal num processo antigo): falha do tribunal, não mudança de formato.
  if (/action=["'][^"']*\/errorUnexpected\.seam["']|Erro inesperado, por favor tente novamente/i.test(html))
    throw new PublicCourtError('UNAVAILABLE', 'O tribunal teve um erro interno ao abrir o processo.');
  if (!htmlText(html).includes(formatCnjNumber(digits))) throw new PublicCourtError('INVALID_RESPONSE');
  const properties = propertyValues(html);
  const label = (name: string) => labelValue(html, name, properties);
  const classValue = label('Classe judicial') ?? label('Classe');
  if (!classValue) throw new PublicCourtError('INVALID_RESPONSE');
  const classe = pjeClass(classValue);
  const parties = [
    ...pjeParties(html, 'poloAtivo', 'ACTIVE'),
    ...pjeParties(html, 'poloPassivo', 'PASSIVE'),
    ...pjeParties(html, 'outrosParticipantes', 'THIRD'),
  ];
  const rows: PjeEventRow[] = [];
  const unreadable = { count: 0 };
  const eventsId = pjeEventsId(html);
  let complete: boolean;
  if (eventsId) {
    rows.push(...pjeEventRows(html, eventsId, unreadable));
    const total = pjeEventTotal(html, eventsId);
    complete = total !== null && total === rows.length;
  } else {
    for (const { cells } of tableRows(html)) {
      const dateIndex = cells.findIndex((cell) => /^\s*\d{2}\/\d{2}\/\d{4}/.test(htmlText(cell)));
      if (dateIndex < 0) continue;
      const at = brDateTime(htmlText(cells[dateIndex]));
      const description = htmlText(cells[dateIndex + 1] ?? '');
      if (!at || !description) {
        unreadable.count++;
        continue;
      }
      rows.push({ at, description });
    }
    // Um paginador não reconhecido exige fallback, nunca é tratado como histórico completo.
    const paginated = /rich-datascr|dataTable.*(?:next|proxim)|pr[oó]xima p[aá]gina/i.test(html);
    complete =
      !paginated &&
      /movimenta|eventos/i.test(html) &&
      (rows.length > 0 || /nenhum movimento|sem movimentos/i.test(html));
  }
  const partialReason = unreadableReason(rows.length, unreadable.count);
  const subject = label('Assunto') ?? label('Assuntos');
  return {
    court: deps.court,
    system: 'PJE',
    number: formatCnjNumber(digits),
    digits,
    filedAt: brDateTime(label('Data da distribuição') ?? label('Data de autuação')),
    status: label('Situação'),
    division: label('Órgão julgador') ?? boldValue(html, 'Órgão Julgador'),
    judge: label('Juiz'),
    classe: classe.name,
    classCode: classe.code,
    subjects: subject ? [pjeSubject(subject)] : [],
    parties,
    claimAmount: brMoney(label('Valor da causa')),
    movements: keyPjeMovements(rows, deps.court),
    movementsComplete: complete && !partialReason,
    partialReason,
  };
}

type PjeEventRow = { at: string; description: string };

/** Tabela dos andamentos do detalhe (`…:processoEvento:tb`). */
function pjeEventsId(html: string): string | null {
  return /\bid=["']([^"']*:processoEvento:tb)["']/i.exec(html)?.[1] ?? null;
}

/** Linhas "30/04/2026 10:30:31 - Arquivado Definitivamente" da tabela dos andamentos. */
function pjeEventRows(html: string, eventsId: string, unreadable: { count: number }): PjeEventRow[] {
  const rows: PjeEventRow[] = [];
  for (const { cells } of tableRows(elementById(html, eventsId) ?? '')) {
    const text = htmlText(cells[0] ?? '');
    if (!text) continue;
    const match = /^(\d{2}\/\d{2}\/\d{4}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)\s*-\s*([\s\S]+)$/.exec(text);
    const at = match ? brDateTime(match[1]) : null;
    if (!match || !at) {
      unreadable.count++;
      continue;
    }
    rows.push({ at, description: match[2].trim() });
  }
  return rows;
}

/** Total "N resultados encontrados" logo depois da tabela dos andamentos. */
function pjeEventTotal(html: string, eventsId: string): number | null {
  const after = html.slice(html.indexOf(eventsId));
  const total = /(\d+)\s+resultados?\s+encontrados?/i.exec(
    htmlText(after.slice(0, after.search(/<\/table>/i) + 400)),
  )?.[1];
  return total === undefined ? null : Number(total);
}

/**
 * Chaves estáveis (data e resumo do texto, com a ordem de ocorrência para repetições) e ordem do
 * mais recente para o mais antigo. As ocorrências contam na ordem de leitura das páginas, a mesma
 * em toda coleta.
 */
function keyPjeMovements(rows: PjeEventRow[], court: PublicProcess['court']): PublicMovement[] {
  const occurrences = new Map<string, number>();
  const movements = rows.map(({ at, description }): PublicMovement => {
    const base = `${at}:${createHash('sha256').update(description).digest('hex').slice(0, 16)}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    return {
      key: `${court}:PJE:${base}${occurrence > 1 ? `:${occurrence}` : ''}`,
      at,
      description: description.slice(0, 10000),
      sequence: null,
      detail: null,
    };
  });
  return movements.sort((a, b) => b.at.localeCompare(a.at));
}

export type PjeEventPager = {
  /** Destino do POST do A4J (relativo ao host). */
  actionUrl: string;
  /** Campos do formulário do paginador, com a página atual no campo do slider. */
  fields: [string, string][];
  /** Campo do slider (o número da página). */
  pageField: string;
  /** Parâmetros do A4J: `AJAXREQUEST` (região redesenhada) e o identificador do evento. */
  ajax: [string, string][];
  pages: number;
};

/**
 * Paginador dos andamentos do PJe 2.x (TRF1, 16/10/2026): depois de "N resultados encontrados", um
 * slider do RichFaces (`new Richfaces.Slider("…:j_id569", {'maxValue':'3', 'onchange':
 * 'A4J.AJAX.Submit(\'…:j_id568\',event,{…'actionUrl':'…','containerId':'…','parameters':{'…:j_id570':…}})'})`)
 * num formulário próprio. Os `j_id…` variam por instalação: tudo sai da página. `null` sem paginador
 * reconhecido (a coleta fica marcada como incompleta e o JUS.BR completa).
 */
export function parsePjeEventPager(html: string): PjeEventPager | null {
  const eventsId = pjeEventsId(html);
  if (!eventsId) return null;
  const after = html.slice(html.indexOf(eventsId));
  // O slider precisa vir antes de outra tabela de dados: o paginador é o dos andamentos.
  const next = after.slice(eventsId.length).search(/\bid=["'][^"']*:tb["']/i);
  const scope = next >= 0 ? after.slice(0, eventsId.length + next) : after;
  const slider = /new\s+Richfaces\.Slider\(\s*["']([^"']+)["']\s*,\s*\{([\s\S]*?)\}\s*\)\s*<\/script>/.exec(
    scope,
  );
  if (!slider) return null;
  const options = slider[2].replace(/\\'/g, "'");
  const pages = Number(/'maxValue'\s*:\s*'(\d+)'/.exec(options)?.[1] ?? NaN);
  const submit = /A4J\.AJAX\.Submit\(\s*'([^']+)'\s*,\s*event\s*,\s*\{([\s\S]*)\}\s*\)/.exec(options);
  if (!Number.isSafeInteger(pages) || pages < 1 || !submit) return null;
  const actionUrl = /'actionUrl'\s*:\s*'([^']+)'/.exec(submit[2])?.[1];
  const container = /'containerId'\s*:\s*'([^']+)'/.exec(submit[2])?.[1];
  const parameter = /'parameters'\s*:\s*\{\s*'([^']+)'\s*:\s*'([^']+)'/.exec(submit[2]);
  const formId = submit[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const form = new RegExp(`<form\\b[^>]*\\bid=["']${formId}["'][^>]*>([\\s\\S]*?)<\\/form>`, 'i').exec(
    html,
  )?.[1];
  const input = new RegExp(
    `<input\\b[^>]*\\bid=["']${slider[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}Input["'][^>]*>`,
    'i',
  ).exec(form ?? '')?.[0];
  const pageField = input ? attribute(input, 'name') : null;
  if (!actionUrl || !container || !parameter || !form || !pageField) return null;
  return {
    actionUrl,
    fields: formFields(form),
    pageField,
    ajax: [
      ['AJAXREQUEST', container],
      [parameter[1], parameter[2]],
    ],
    pages,
  };
}

/** `javax.faces.ViewState` devolvido pelo A4J, quando muda entre as páginas. */
function viewStateOf(html: string): string | null {
  const tag = /<input\b[^>]*name=["']javax\.faces\.ViewState["'][^>]*>/i.exec(html)?.[0];
  return tag ? attribute(tag, 'value') : null;
}

/**
 * Demais páginas dos andamentos, como o slider do navegador pede (mesma sessão): até o total, até o
 * teto `maxMovementPages` do conector ou até um andamento já gravado (`knownKeys`, monitoramento).
 * Completo só quando a contagem confere ou a leitura chegou ao que já estava gravado.
 */
async function pjeEventPages(
  session: CourtSession,
  detail: PageResponse,
  process: PublicProcess,
  deps: ConnectorDeps,
): Promise<PublicProcess> {
  const eventsId = pjeEventsId(detail.text);
  const pager = eventsId ? parsePjeEventPager(detail.text) : null;
  const total = eventsId ? pjeEventTotal(detail.text, eventsId) : null;
  if (!eventsId || !pager || total === null) return process;
  const unreadable = { count: 0 };
  const rows = pjeEventRows(detail.text, eventsId, unreadable);
  let fields = pager.fields;
  let reachedKnown = false;
  const lastPage = Math.min(pager.pages, deps.config.maxMovementPages);
  for (let page = 2; page <= lastPage && rows.length + unreadable.count < total; page++) {
    const body = fields.filter(([name]) => name !== pager.pageField);
    body.push([pager.pageField, String(page)], ...pager.ajax);
    const response = await session.post(new URL(pager.actionUrl, detail.url), body, {
      Referer: detail.url,
      Accept: 'text/xml, text/html, */*',
    });
    if (!response.text.includes(eventsId)) break;
    const pageRows = pjeEventRows(response.text, eventsId, unreadable);
    if (!pageRows.length) break;
    rows.push(...pageRows);
    const state = viewStateOf(response.text);
    if (state)
      fields = fields.map(([name, value]): [string, string] => [
        name,
        name === 'javax.faces.ViewState' ? state : value,
      ]);
    if (deps.knownKeys?.size) {
      const known = keyPjeMovements(rows, deps.court).find((movement) => deps.knownKeys?.has(movement.key));
      if (known && rows.at(-1)!.at < known.at) {
        reachedKnown = true;
        break;
      }
    }
  }
  return {
    ...process,
    movements: keyPjeMovements(rows, deps.court),
    movementsComplete: !unreadable.count && (rows.length === total || reachedKnown),
    partialReason: unreadableReason(rows.length, unreadable.count),
  };
}

export async function runPje(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  const session = new CourtSession(def.baseUrl, { signal: deps.signal, fetch: deps.fetch });
  const page = await session.get(def.portalUrl);
  const form = parsePjeForm(page.text);
  if (form.unsupportedCaptcha) {
    deps.trace.captcha = 'SKIPPED';
    throw new PublicCourtError(
      'CAPTCHA_REQUIRED',
      `O tribunal passou a pedir ${form.unsupportedCaptcha}, que o Orvya não resolve.`,
    );
  }
  const fields = form.fields.filter(([name]) => name !== form.numberField && !/captcha/i.test(name));
  fields.push(
    [form.numberField, formatCnjNumber(digits)],
    ['AJAXREQUEST', '_viewRoot'],
    ['fPP', 'fPP'],
    [form.actionField, form.actionField],
  );
  let solution = null;
  if (form.captcha) {
    solution = await solveChallenge(deps, form.captcha, page.url);
    if (form.captcha.kind === 'TENCENT')
      fields.push(
        ['fPP:tencentCaptchaTicket', solution.value],
        ['fPP:tencentCaptchaRandStr', solution.fields?.randstr ?? ''],
      );
    else fields.push(['g-recaptcha-response', solution.value]);
    if (solution.userAgent) session.userAgent = solution.userAgent;
  }
  const result = await session.post(new URL(form.action || page.url, page.url), fields, {
    Referer: page.url,
    'Ajax-Request': 'true',
  });
  return pjeOutcome(session, result, digits, deps, solution);
}

/**
 * Resultado da pesquisa do PJe (2.x e 1.x): CAPTCHA recusado, lista vazia ("não encontrado"), a
 * linha do número (abre o detalhe) ou outros processos (busca não aplicada).
 */
async function pjeOutcome(
  session: CourtSession,
  result: PageResponse,
  digits: string,
  deps: ConnectorDeps,
  solution: CaptchaSolution | null,
): Promise<PublicProcess> {
  if (
    solution &&
    /captcha\s+(?:est[aá]\s+)?(?:inv[aá]lid|incorret)|(?:inv[aá]lid|incorret)[^.!?]{0,30}captcha|caracteres[^.!?]{0,40}(?:n[aã]o conferem|inv[aá]lid|incorret)/i.test(
      htmlText(result.text),
    )
  ) {
    if (solution) await deps.solver?.rejected(solution);
    deps.trace.captcha = 'FAILED';
    throw new PublicCourtError('CAPTCHA_FAILED');
  }
  // PJe 2.x: `fPP:processosTable:tb`; o 1.x do Seam usa o prefixo do próprio formulário.
  const resultsId = /id=["']([^"']*processosTable:tb)["']/.exec(result.text)?.[1] ?? 'fPP:processosTable:tb';
  const resultsBody = elementById(result.text, resultsId);
  if (resultsBody !== null && !resultsBody.trim()) {
    if (solution) deps.trace.captcha = 'SOLVED';
    throw new PublicCourtError('NOT_FOUND');
  }
  // Cada linha da lista traz o número ("ProceComCiv 0011153-19.2026.8.17.3090 - Assunto", TJPE). Lista
  // sem o número pedido (TJBA com o ticket do Tencent recusado devolve processos sem número, 13/10/2026)
  // não é resultado da busca: nunca abre o detalhe de outro processo.
  const rows = resultsBody
    ? tableRows(resultsBody).filter((row) => /DetalheProcessoConsultaPublica/.test(row.cells.join(' ')))
    : [];
  const row = rows.find((row) => htmlText(row.cells.join(' ')).includes(formatCnjNumber(digits)));
  if (rows.length && !row) {
    if (solution) {
      await deps.solver?.rejected(solution).catch(() => undefined);
      deps.trace.captcha = 'FAILED';
      throw new PublicCourtError(
        'CAPTCHA_FAILED',
        'O tribunal não aplicou a busca: o CAPTCHA não foi aceito.',
      );
    }
    throw new PublicCourtError('INVALID_RESPONSE', 'A consulta do tribunal devolveu outros processos.');
  }
  if (solution) deps.trace.captcha = 'SOLVED';
  if (
    !row &&
    /nenhum (?:registro|resultado|processo)|n[aã]o (?:foram encontrados|encontrado)|\b0 resultados encontrados/i.test(
      htmlText(result.text),
    )
  )
    throw new PublicCourtError('NOT_FOUND');
  // "Ver Detalhes": `onclick="openPopUp('Consulta pública','/pje/ConsultaPublica/DetalheProcessoConsultaPublica/listView.seam?ca=…')"`
  // (o endereço é o segundo argumento; TJMG, 13/10/2026), `window.open('…')` ou o próprio `href`.
  const url = /['"]((?:https:\/\/[^'"\s]+)?\/[^'"\s]*DetalheProcessoConsultaPublica\/[^'"\s]*)['"]/.exec(
    row ? row.cells.join(' ') : result.text,
  )?.[1];
  let detail = result;
  if (url)
    detail = await session.get(new URL(url.replace(/&amp;/g, '&'), result.url), { Referer: result.url });
  const process = parsePjeDetail(detail.text, digits, deps);
  return process.movementsComplete ? process : pjeEventPages(session, detail, process, deps);
}
