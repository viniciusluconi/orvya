import { createHash } from 'node:crypto';
import type { PublicCourt } from '@prisma/client';
import { cleanCpfCnpj, isValidCnpj, isValidCpf } from '@orvya/shared';
import { formatCnjNumber } from '../../lib/cnj';
import type { LookupParty } from '../../lib/jusbr';
import { onlyDigits } from '../../lib/text';
import { eprocLines, splitProjudiTitle } from '../../lib/tribunal-event';
import {
  attribute,
  brDateTime,
  decodeEntities,
  brMoney,
  elementById,
  htmlLines,
  htmlText,
  inputTags,
  tableRows,
  textById,
} from './html';
import {
  PublicCourtError,
  unreadableReason,
  type PublicMovement,
  type PublicParty,
  type PublicProcess,
} from './types';

/**
 * Páginas públicas → `PublicProcess`. Contratos observados em 12/10/2026 (fixtures em
 * `tests/fixtures/public-courts/`):
 *
 * eproc (TJPR, TJSC, TJRS — mesma base Infra/TRF4):
 * - formulário `frmProcessoLista` (`txtNumProcesso`, `hdnInfraCaptcha` e o CAPTCHA: imagem em
 *   `lblInfraCaptcha` + `txtInfraCaptcha`, ou `cf-turnstile`/`g-recaptcha` com `data-sitekey`);
 * - recusa do formulário em `txaInfraValidacao` ("Código da imagem (captcha) incorreto.");
 * - sem resultado: `infraLabelTabelaNenhumRegistro`; com resultado, redireciona para
 *   `acao=processo_seleciona_publica` (detalhe, ligado à sessão);
 * - detalhe: `txtNumProcesso`, `txtAutuacao`, `txtSituacao`, `txtOrgaoJulgador`, `txtMagistrado`,
 *   `txtClasse`; tabela de assuntos (código local, descrição "folha, pai, avô…", principal);
 *   `fldPartes` com uma coluna por polo (o cabeçalho é o tipo da parte) e os advogados com a OAB
 *   abaixo de cada parte; CPF/CNPJ mascarados; "Valor da Causa" em `fldInformacoesAdicionais`;
 *   tabela de eventos (número, data/hora, descrição), todos numa página.
 *
 * e-SAJ (TJSP, `cpopg`):
 * - `search.do` pelo número devolve o detalhe direto (`numeroProcesso`) ou a lista
 *   (`show.do?processo.codigo=…`); sem resultado: "Não existem informações disponíveis";
 * - detalhe: `classeProcesso`, `assuntoProcesso`, `foroProcesso`, `varaProcesso`, `juizProcesso`,
 *   `dataHoraDistribuicaoProcesso`, `valorAcaoProcesso`, `labelSituacaoProcesso`, partes em
 *   `tableTodasPartes` (ou `tablePartesPrincipais`);
 * - andamentos sob demanda: `carregarMovimentacoesAjax.do?processo.codigo=` (5 por página, mais
 *   recentes primeiro) e as seguintes com `cursor` (`cursorMovimentacoesPaginado` na primeira,
 *   `trCursorMovimentacoes[data-cursor]` nas demais).
 *
 * Projudi (TJPR, `consulta.tjpr.jus.br/projudi_consulta`):
 * - formulário `buscaProcessoForm` e o reCAPTCHA Enterprise v3 (página real nas fixtures);
 * - sem resultado: "Nenhum registro encontrado" na `resultTable` (página real);
 * - lista e detalhe: formato presumido (o detalhe não pôde ser capturado sem o token), lido por
 *   rótulos e cabeçalhos, com fixture sintética; fora dele, `INVALID_RESPONSE` e o JUS.BR completa.
 */

// ---------- Comuns ----------

const ACTIVE_ROLES =
  /^(AUTOR|AUTORA|REQUERENTE|REQTE|EXEQUENTE|EXEQTE|EXEQUENTES|IMPETRANTE|IMPTTE|EMBARGANTE|EMBARGTE|RECLAMANTE|RECLAMTE|DEMANDANTE|ALIMENTAND[OA]|AGRAVANTE|APELANTE|EXCIPIENTE|DEPRECANTE|NOTIFICANTE|OPOENTE|INVENTARIANTE|ARRESTANTE|DENUNCIANTE|QUERELANTE|PROMOVENTE|POSTULANTE|SUSCITANTE|CREDOR|CREDORA|AUTOR\(A\)|REQUERENTE\(S\))\b/;
const PASSIVE_ROLES =
  /^(REU|RE|REQUERIDO|REQUERIDA|REQDO|REQDA|EXECUTADO|EXECUTADA|EXECTDO|EXECTDA|EXECUTADOS|IMPETRADO|IMPETRADA|IMPTDO|EMBARGADO|EMBARGADA|EMBARGDO|RECLAMADO|RECLAMADA|DEMANDADO|DEMANDADA|ALIMENTANTE|AGRAVADO|APELADO|EXCEPTO|DEPRECADO|NOTIFICADO|OPOSTO|ARRESTADO|DENUNCIADO|QUERELADO|PROMOVIDO|SUSCITADO|DEVEDOR|DEVEDORA|REU\(RE\)|AUTORIDADE COATORA|INVENTARIADO)\b/;

/** Maiúsculas sem acento, para comparar os tipos de parte. */
function roleKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z() ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Polo pelo tipo da parte ("EXEQUENTE", "Reqdo"…); sem reconhecer, `fallback`. */
export function poleOfRole(role: string | null, fallback: LookupParty['pole']): LookupParty['pole'] {
  const key = roleKey(role ?? '');
  if (!key) return fallback;
  if (ACTIVE_ROLES.test(key)) return 'ACTIVE';
  if (PASSIVE_ROLES.test(key)) return 'PASSIVE';
  return fallback;
}

/** Começo visível de um documento mascarado: dígitos e, no CNPJ alfanumérico, letras. */
const visiblePrefix = (masked: string) => (masked.split('*')[0] ?? '').replace(/[^0-9A-Z]/g, '');

/** "Nome   (076.**********)" → nome, tipo e dígitos visíveis do documento mascarado. */
function splitMaskedDocument(text: string): {
  name: string;
  kind: PublicParty['kind'];
  documentPrefix: string | null;
} {
  const match = text.match(/^(.*?)\s*\(([\d.\-/*]{11,20}|[0-9A-Z]{2}\.[0-9A-Z.\-/*]{8,17})\)\s*$/);
  if (!match) return { name: text.trim(), kind: null, documentPrefix: null };
  const masked = match[2];
  const prefix = visiblePrefix(masked);
  // A máscara mantém o tamanho do documento formatado: CPF 14, CNPJ 18.
  const kind = masked.length >= 17 ? 'COMPANY' : masked.length >= 13 ? 'INDIVIDUAL' : null;
  return {
    name: match[1].trim(),
    kind,
    documentPrefix: prefix.length >= 2 ? prefix : null,
  };
}

/**
 * CPF/CNPJ completo mostrado na sessão autenticada ("123.456.789-09" → "12345678909"), só com os
 * dígitos verificadores certos; mascarado ("076.***") ou inválido fica `null`.
 */
export function fullPartyDocument(text: string | null | undefined): string | null {
  if (!text || text.includes('*')) return null;
  // CNPJ alfanumérico: com outro texto na mesma célula, vale o trecho no formato do documento.
  const formatted = text.match(/\b[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}\b/)?.[0];
  const document = cleanCpfCnpj(formatted ?? text);
  if (document.length === 11) return isValidCpf(document) ? document : null;
  if (document.length === 14) return isValidCnpj(document) ? document : null;
  return null;
}

function documentKind(document: string | null): PublicParty['kind'] {
  return document ? (document.length === 14 ? 'COMPANY' : 'INDIVIDUAL') : null;
}

/** "NOME DO ADVOGADO   PR094049" → nome e OAB (UF + número + letra opcional). */
function splitLawyer(line: string): { name: string; oab: string | null } | null {
  const match = line.match(/^(.*?)\s+([A-Z]{2}\s?\d{3,8}[A-Z]?)$/);
  const name = (match ? match[1] : line).replace(/^[-–]\s*/, '').trim();
  if (!name || name.length < 3) return null;
  return { name, oab: match ? match[2].replace(/\s/g, '') : null };
}

function movementKey(court: PublicCourt, system: string, id: string): string {
  return `${court}:${system}:${id}`.slice(0, 300);
}

// ---------- eproc ----------

/** Formato do texto de um CAPTCHA de imagem (dicas do `ImageToTextTask` do 2Captcha). */
export type ImageCaptchaHint = {
  /** Diferencia maiúsculas de minúsculas. */
  case: boolean;
  /** 0: qualquer; 1: só números; 2: só letras; 3: números ou letras; 4: números e letras. */
  numeric: 0 | 1 | 2 | 3 | 4;
  minLength: number;
  maxLength: number;
  comment: string;
};

export type CaptchaChallenge =
  /**
   * Tencent Captcha; `script` é o carregador da página quando não é o padrão do provedor (TJBA e
   * TJRR usam o global, `ca.turing.captcha.qcloud.com/…-global.js`).
   */
  | { kind: 'TENCENT'; appId: string; script?: string }
  /**
   * Imagem; `hint` descreve o texto esperado quando difere do Infra do eproc (o padrão): no PJe-JT,
   * 6 caracteres de letras minúsculas e números.
   */
  | { kind: 'IMAGE'; image: string; mime: string; hint?: ImageCaptchaHint }
  | { kind: 'TURNSTILE'; siteKey: string }
  | { kind: 'RECAPTCHA_V2'; siteKey: string }
  /** reCAPTCHA v3 (invisível, por pontuação), com a ação da página; Enterprise no Projudi. */
  | {
      kind: 'RECAPTCHA_V3';
      siteKey: string;
      action: string | null;
      enterprise: boolean;
    };

/** Sem comentários HTML (o Projudi deixa um `g-recaptcha` antigo comentado na página). */
function withoutComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, ' ');
}

export type EprocForm = {
  /** Ação do formulário (relativa à página). */
  action: string;
  /** Campos do formulário como o navegador enviaria (sem o botão e sem o número). */
  fields: [string, string][];
  /** Nome do campo do número: `txtNumProcesso` ou, no TRF2, um nome sorteado a cada sessão. */
  numberField: string;
  captcha: CaptchaChallenge | null;
};

/**
 * Campo do número do processo: `txtNumProcesso` ou o campo com a máscara do número CNJ
 * (`#######-##.####.#.##.####`). O eproc do TRF2 sorteia os nomes dos campos a cada sessão
 * (`txtNume38f2…`, observado em 16/10/2026); o campo da chave de consulta tem outra máscara.
 */
function eprocNumberField(body: string): string | null {
  if (/name\s*=\s*["']txtNumProcesso["']/i.test(body)) return 'txtNumProcesso';
  for (const tag of inputTags(withoutComments(body))) {
    if (!/#{7}-##\.#{4}\.#\.##\.#{4}/.test(tag)) continue;
    const name = attribute(tag, 'name');
    if (name) return name;
  }
  return null;
}

/** Formulário da consulta pública (`frmProcessoLista`) com o CAPTCHA pedido, se houver. */
export function parseEprocForm(html: string): EprocForm {
  const formMatch = html.match(/<form\b[^>]*id\s*=\s*["']frmProcessoLista["'][^>]*>/i);
  if (!formMatch) throw new PublicCourtError('INVALID_RESPONSE');
  const action = attribute(formMatch[0], 'action') ?? '';
  const start = formMatch.index ?? 0;
  const end = html.indexOf('</form', start);
  const body = html.slice(start, end > start ? end : undefined);
  const numberField = eprocNumberField(body);
  if (!numberField) throw new PublicCourtError('INVALID_RESPONSE');
  return { action, fields: formFields(body), numberField, captcha: parseCaptcha(body) };
}

/**
 * Campos de um formulário como o navegador enviaria: `<input>` (sem botões; caixa e rádio só
 * marcados) e `<select>` habilitados com a opção marcada (ou a primeira).
 */
export function formFields(source: string): [string, string][] {
  const body = withoutComments(source);
  const fields: [string, string][] = [];
  const seen = new Set<string>();
  for (const tag of inputTags(body)) {
    const name = attribute(tag, 'name');
    const type = (attribute(tag, 'type') ?? 'text').toLowerCase();
    if (!name || type === 'button' || type === 'submit' || type === 'image' || type === 'file') continue;
    if ((type === 'checkbox' || type === 'radio') && !/\schecked\b/i.test(tag)) continue;
    // Checkbox com hidden de mesmo nome (chkFonetica): vale o primeiro, o "N" do hidden.
    if (seen.has(name) && type === 'checkbox') continue;
    seen.add(name);
    fields.push([name, attribute(tag, 'value') ?? '']);
  }
  const selects = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  for (let match = selects.exec(body); match; match = selects.exec(body)) {
    const tag = `<select ${match[1]}>`;
    const name = attribute(tag, 'name');
    if (!name || /\sdisabled\b/i.test(tag)) continue;
    const options = match[2].match(/<option\b[^>]*>/gi) ?? [];
    const chosen = options.find((option) => /\sselected\b/i.test(option)) ?? options[0];
    fields.push([name, chosen ? (attribute(chosen, 'value') ?? '') : '']);
  }
  return fields;
}

/** Carregador do Tencent Captcha referido no trecho (`…turing.captcha.qcloud.com/…js`). */
export function tencentScript(source: string): string | null {
  return /https:\/\/[a-z0-9.-]*turing\.captcha\.qcloud\.com\/[\w.-]+\.js/i.exec(source)?.[0] ?? null;
}

/** CAPTCHA pedido no trecho: reCAPTCHA v3 (Projudi), imagem do Infra, Cloudflare Turnstile ou reCAPTCHA v2. */
export function parseCaptcha(source: string): CaptchaChallenge | null {
  const html = withoutComments(source);
  const tencent = html.match(/new\s+TencentCaptcha\(\s*['"](\d+)['"]/);
  if (tencent && !/function executarTencentCaptcha\(\)\s*\{\s*if\s*\(false\)/.test(html))
    return {
      kind: 'TENCENT',
      appId: tencent[1],
      ...(tencentScript(html) ? { script: tencentScript(html)! } : {}),
    };
  const explicitTurnstile = /turnstile\.render\([\s\S]{0,500}?sitekey\s*:\s*['"]([^'"]+)['"]/.exec(html);
  if (explicitTurnstile) return { kind: 'TURNSTILE', siteKey: explicitTurnstile[1] };
  const v3 = html.match(
    /grecaptcha\.(enterprise\.)?execute\(\s*['"]([^'"]+)['"]\s*,\s*\{\s*action\s*:\s*['"]([^'"]+)['"]/,
  );
  if (v3)
    return {
      kind: 'RECAPTCHA_V3',
      siteKey: v3[2],
      action: v3[3],
      enterprise: Boolean(v3[1]),
    };
  const turnstile = html.match(/class\s*=\s*["'][^"']*cf-turnstile[^"']*["'][^>]*/i);
  if (turnstile) {
    const siteKey = attribute(`<div ${turnstile[0]}>`, 'data-sitekey');
    if (siteKey) return { kind: 'TURNSTILE', siteKey };
  }
  const recaptcha = html.match(/class\s*=\s*["'][^"']*g-recaptcha[^"']*["'][^>]*/i);
  if (recaptcha) {
    const siteKey = attribute(`<div ${recaptcha[0]}>`, 'data-sitekey');
    if (siteKey) return { kind: 'RECAPTCHA_V2', siteKey };
  }
  if (/name\s*=\s*["']txtInfraCaptcha["']/i.test(html)) {
    const label = elementById(html, 'lblInfraCaptcha') ?? html;
    const image = label.match(/src\s*=\s*["']data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=\s]+)["']/i);
    if (!image) throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal mudou o CAPTCHA da consulta.');
    return {
      kind: 'IMAGE',
      mime: image[1],
      image: image[2].replace(/\s/g, ''),
    };
  }
  return null;
}

/** Mensagem de recusa do formulário (`txaInfraValidacao`), ou `null`. */
export function eprocValidationMessage(html: string): string | null {
  const match = html.match(/<textarea\b[^>]*id\s*=\s*["']txaInfraValidacao["'][^>]*>([\s\S]*?)<\/textarea>/i);
  const text = match ? htmlText(match[1]) : '';
  return text || null;
}

export type EprocResult =
  | { kind: 'DETAIL' }
  | { kind: 'NOT_FOUND' }
  | { kind: 'CAPTCHA_REJECTED'; message: string }
  | { kind: 'REFUSED'; message: string }
  | { kind: 'LIST'; links: string[] };

/** O que a página devolvida pela busca representa. */
export function classifyEprocResult(html: string, digits: string): EprocResult {
  if (/id\s*=\s*["']txtNumProcesso["'][^>]*>[^<]*\d/.test(html) && /Capa do Processo/i.test(html))
    return { kind: 'DETAIL' };
  const validation = eprocValidationMessage(html);
  if (validation) {
    if (/captcha|c[oó]digo da imagem|confirma[cç][aã]o/i.test(validation))
      return { kind: 'CAPTCHA_REJECTED', message: validation };
    // TRF4 (Consulta Processual Unificada): "O código do processo não corresponde a um processo
    // cadastrado na SJ Paraná" é o número fora da seção, não página desconhecida.
    if (/n[aã]o encontrad|inexistente|sigilo|segredo|n[aã]o corresponde a (?:um )?processo cadastrado/i.test(validation))
      return { kind: 'NOT_FOUND' };
    return { kind: 'REFUSED', message: validation.slice(0, 200) };
  }
  if (/infraLabelTabelaNenhumRegistro/i.test(html)) return { kind: 'NOT_FOUND' };
  const links: string[] = [];
  const pattern = /href\s*=\s*["']([^"']*acao=processo_seleciona_publica[^"']*)["']/gi;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    const href = match[1].replace(/&amp;/g, '&');
    if (href.includes(digits)) links.push(href);
  }
  return { kind: 'LIST', links };
}

/** "Não encontrado" escrito na página (consulta do TRF4 e pesquisa da conta), fora do `txaInfraValidacao`. */
export function eprocSaysNotFound(html: string): boolean {
  return /n[aã]o\s+(?:foi\s+|foram\s+)?(?:encontrad|localizad)|nenhum\s+(?:processo|registro)|processo\s+inexistente|n[aã]o\s+corresponde\s+a\s+(?:um\s+)?processo\s+cadastrado/i.test(
    htmlText(html),
  );
}

function eprocParties(html: string): PublicParty[] {
  const section = elementById(html, 'fldPartes');
  if (section === null) return [];
  const rows = tableRows(section);
  if (rows.length < 2) return [];
  // A primeira linha (`<th>`) traz o tipo da parte de cada coluna.
  const roles = rows[0].cells.map((cell) => htmlText(cell));
  const parties: PublicParty[] = [];
  for (const row of rows.slice(1)) {
    row.cells.forEach((cell, column) => {
      const role = roles[column] || null;
      const fallback = column === 0 ? 'ACTIVE' : column === 1 ? 'PASSIVE' : 'THIRD';
      const pole = poleOfRole(role, fallback);
      if (EPROC_PARTY_NAME.test(cell)) {
        parties.push(...eprocAccountParties(cell, pole, role));
        return;
      }
      let current: PublicParty | null = null;
      for (const line of htmlLines(cell)) {
        const partyLine = line.match(/^[-–]\s+(.+)$/);
        if (partyLine) {
          const { name, kind, documentPrefix } = splitMaskedDocument(partyLine[1]);
          if (!name) continue;
          current = {
            name,
            pole,
            role: role ? role.slice(0, 100) : null,
            kind,
            document: null,
            documentPrefix,
            lawyers: [],
          };
          parties.push(current);
          continue;
        }
        if (!current) continue;
        const lawyer = splitLawyer(line);
        if (lawyer && current.lawyers.length < 50) current.lawyers.push(lawyer);
      }
    });
  }
  return parties;
}

/** Nome da parte na capa da sessão autenticada (`<a class="infraNomeParte" data-parte="AUTOR">`). */
const EPROC_PARTY_NAME = /<(a|span)\b[^>]*class\s*=\s*["'][^"']*\binfraNomeParte\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i;

/**
 * Célula de um polo na capa do eproc com a conta (observado no TJPR em 16/12/2026): cada parte é um
 * `infraNomeParte`, seguido do CPF/CNPJ completo (`<span id="spnCpfParteAutor0">`), do tipo
 * ("- Pessoa Física") e dos advogados, um por linha ("NOME   PR094049 Tipo de Usuário: ADVOGADO").
 */
function eprocAccountParties(cell: string, pole: PublicParty['pole'], role: string | null): PublicParty[] {
  const names = [...cell.matchAll(new RegExp(EPROC_PARTY_NAME.source, 'gi'))];
  return names.flatMap((match, index) => {
    const name = htmlText(match[2]);
    if (!name) return [];
    const rest = cell.slice((match.index ?? 0) + match[0].length, names[index + 1]?.index ?? cell.length);
    const shown = rest.match(/<span\b[^>]*id\s*=\s*["']spnCpfParte[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const shownText = shown ? htmlText(shown[1]) : '';
    const document = fullPartyDocument(shownText);
    const prefix = visiblePrefix(shownText);
    const text = htmlText(rest);
    const lawyers = htmlLines(rest)
      .map((line) => splitLawyer(line.replace(/\s*Tipo de Usu[áa]rio:.*$/i, '').trim()))
      .filter((lawyer): lawyer is { name: string; oab: string } => !!lawyer?.oab)
      .slice(0, 50);
    return [
      {
        name: name.slice(0, 300),
        pole,
        role: role ? role.slice(0, 100) : null,
        kind:
          documentKind(document) ??
          (/Pessoa Jur[ií]dica/i.test(text) ? 'COMPANY' : /Pessoa F[ií]sica/i.test(text) ? 'INDIVIDUAL' : null),
        document,
        documentPrefix: document ?? (prefix.length >= 2 ? prefix : null),
        lawyers,
      },
    ];
  });
}

function eprocSubjects(html: string): PublicProcess['subjects'] {
  const subjects: PublicProcess['subjects'] = [];
  const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) ?? [];
  const table = tables.find(
    (item) => /C[oó]digo/i.test(item) && /Principal/i.test(item) && !/Evento/i.test(item),
  );
  if (!table) return subjects;
  for (const row of tableRows(table)) {
    if (row.cells.length < 2 || /<th\b/i.test(row.cells.join(''))) continue;
    const description = htmlText(row.cells[1]);
    if (!description || /^Descri/i.test(description)) continue;
    const path = description
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (!path.length) continue;
    subjects.push({
      name: path[0],
      path: path.slice(1),
      main: /sim/i.test(htmlText(row.cells[2] ?? '')),
    });
  }
  return subjects.sort((a, b) => Number(b.main) - Number(a.main));
}

/** Tabela de eventos do eproc; a página seguinte pode vir só com as linhas (`trEvento…`), sem o cabeçalho. */
export function eprocEventTable(html: string): string | null {
  const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) ?? [];
  return (
    tables.find((item) => /<th[^>]*>\s*Evento\s*<\/th>/i.test(item)) ??
    (/<tr\b[^>]*\bid=["']?trEvento/i.test(html) ? html : null)
  );
}

/** Tabela de eventos do eproc, do mais recente ao mais antigo, e o motivo da leitura parcial (evento ilegível). */
export function parseEprocEvents(
  html: string,
  court: PublicCourt,
): { movements: PublicMovement[]; partialReason: string | null } {
  const table = eprocEventTable(html);
  // Todo processo tem ao menos a distribuição: capa sem a tabela é outro formato, não histórico vazio.
  if (!table) throw new PublicCourtError('INVALID_RESPONSE', 'O eproc não mostrou a tabela de eventos do processo.');
  const movements: PublicMovement[] = [];
  const unreadable: string[] = [];
  const seen = new Set<string>();
  for (const row of tableRows(table)) {
    if (row.cells.length < 3) continue;
    const sequenceText = htmlText(row.cells[0]);
    if (!/^\d+$/.test(sequenceText)) continue;
    const at = brDateTime(htmlText(row.cells[1]));
    // As linhas do portal (`<br>`) e os rótulos de prazo viram linhas: título e complemento.
    const [description, ...lines] = row.cells[2]
      .split(/<br\s*\/?>|<\/(?:p|div)>/i)
      .map((part) => htmlText(part))
      .filter(Boolean)
      .flatMap(eprocLines);
    if (!at || !description) {
      unreadable.push(sequenceText);
      continue;
    }
    const sequence = Number(sequenceText);
    const key = movementKey(court, 'EPROC', String(sequence));
    if (seen.has(key)) continue;
    seen.add(key);
    movements.push({
      key,
      at,
      description: description.slice(0, 10_000),
      sequence,
      detail: lines.join('\n').slice(0, 8_000) || null,
    });
  }
  const partialReason = unreadableReason(
    movements.length,
    unreadable.length,
    `${unreadable.length === 1 ? 'evento' : 'eventos'} ${unreadable.slice(0, 10).join(', ')}`,
  );
  // Tabela sem nenhum andamento lido: formato novo ou página cortada, não histórico vazio.
  // Antes, a coleta voltava vazia e completa, e o processo ficava sem andamentos.
  if (!movements.length)
    throw new PublicCourtError('INVALID_RESPONSE', 'O eproc mudou o formato da tabela de eventos.');
  return { movements: movements.sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0)), partialReason };
}

/**
 * O histórico do eproc está inteiro quando chega ao evento 1 (a distribuição): processo grande vem com os 100 eventos
 * mais recentes. `movements` do mais recente ao mais antigo; `unreadable`, o motivo de `parseEprocEvents`.
 */
export function eprocCompleteness(
  movements: PublicMovement[],
  unreadable: string | null,
): Pick<PublicProcess, 'movementsComplete' | 'partialReason'> {
  const oldest = movements.at(-1)?.sequence ?? 1;
  const partialReason = unreadable ?? (oldest > 1 ? `os eventos anteriores ao ${oldest} não foram lidos` : null);
  return { movementsComplete: !partialReason, partialReason };
}

/**
 * Endereço dos demais eventos na capa do eproc: o link (ou o endereço do `onclick`) com o rótulo "todos os eventos",
 * "mais eventos", "próxima página"… Tudo sai da própria página; sem ele, `null`.
 */
export function eprocMoreEventsLink(html: string): string | null {
  for (const match of withoutComments(html).matchAll(/<(a|button)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = /^<[^>]*>/.exec(match[0])![0];
    const label = `${htmlText(match[2])} ${attribute(tag, 'title') ?? ''} ${attribute(tag, 'aria-label') ?? ''}`;
    if (
      !/(?:tod[oa]s|demais|mais|outr[oa]s|pr[oó]xim[oa]s?|anterior(?:es)?)\s+(?:\S+\s+){0,2}?(?:eventos?|fases|p[aá]ginas?|movimenta)|eventos\s+anteriores/i.test(
        label,
      )
    )
      continue;
    const href = attribute(tag, 'href');
    const target =
      href && !/^(?:#|javascript:)/i.test(href)
        ? href
        : /['"]([^'"]*controlador\.php\?acao=[^'"]+)['"]/.exec(attribute(tag, 'onclick') ?? href ?? '')?.[1];
    if (target && /controlador\.php\?/i.test(target)) return target;
  }
  return null;
}

/** Detalhe do processo no eproc (`processo_seleciona_publica`). */
export function parseEprocDetail(html: string, court: PublicCourt, digits: string): PublicProcess {
  const number = textById(html, 'txtNumProcesso');
  if (!number) throw new PublicCourtError('INVALID_RESPONSE');
  if (onlyDigits(number) !== digits)
    throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal devolveu outro processo.');
  const extra = elementById(html, 'fldInformacoesAdicionais') ?? '';
  const events = parseEprocEvents(html, court);
  const claim = extra.match(/Valor da Causa:\s*<\/strong>\s*<span[^>]*>([^<]*)</i);
  return {
    court,
    system: 'EPROC',
    number: formatCnjNumber(digits),
    digits,
    filedAt: brDateTime(textById(html, 'txtAutuacao')),
    status: textById(html, 'txtSituacao'),
    division: textById(html, 'txtOrgaoJulgador'),
    judge: textById(html, 'txtMagistrado'),
    classe: textById(html, 'txtClasse'),
    subjects: eprocSubjects(html),
    parties: eprocParties(html),
    claimAmount: claim ? brMoney(claim[1]) : null,
    movements: events.movements,
    ...eprocCompleteness(events.movements, events.partialReason),
  };
}

/**
 * eproc com a conta: o bloco "Informações Adicionais" (com o valor da causa) vem vazio na capa e é
 * carregado por um POST à parte, `carregarInformacoesAdicionais('controlador.php?acao=processo_montar_
 * informacoes_adicionais…&hash=…', { 'id_pessoa_entidade': '…', … })`. Devolve o endereço e os campos.
 */
export function eprocAdditionalInfoRequest(html: string): { url: string; fields: [string, string][] } | null {
  const call = html.match(/carregarInformacoesAdicionais\(\s*'([^']*acao=processo_montar_informacoes_adicionais[^']*)'\s*,\s*\{([\s\S]*?)\}\s*\)/);
  if (!call) return null;
  const fields = [...call[2].matchAll(/'([^']+)'\s*:\s*(?:'([^']*)'|(\w+))/g)].map(
    (field): [string, string] => [field[1], field[2] ?? field[3] ?? ''],
  );
  return { url: decodeEntities(call[1]), fields };
}

/** Valor da causa no bloco "Informações Adicionais" do eproc com a conta ("Valor da Causa:" … "R$ 711,78"). */
export function eprocAdditionalClaim(html: string): number | null {
  const value = html.match(/Valor da Causa:\s*<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>/i);
  const amount = value ? htmlText(value[1]).match(/R\$\s*([\d.]+,\d{2})/) : null;
  return amount ? brMoney(amount[1]) : null;
}

// ---------- e-SAJ ----------

export type EsajResult =
  /** `codeParam`: parâmetro do código em `carregarMovimentacoesAjax.do` (`cdProcesso` no 2º grau). */
  | { kind: 'DETAIL'; processCode: string | null; codeParam?: 'processo.codigo' | 'cdProcesso' }
  | { kind: 'NOT_FOUND' }
  | { kind: 'LIST'; links: string[] }
  | { kind: 'CAPTCHA'; challenge: CaptchaChallenge | null }
  | { kind: 'UNKNOWN' };

/** O que a página devolvida por `search.do` (ou `show.do`) representa. */
export function classifyEsajResult(html: string, digits: string): EsajResult {
  if (/id\s*=\s*["']numeroProcesso["']/i.test(html)) {
    // 2º grau: o código do próprio processo fica no script dos andamentos (o primeiro
    // `processo.codigo` da página pode ser o do processo principal, num incidente).
    const own = html.match(/cdProcessoMovimentacoes\s*=\s*['"]([A-Z0-9]+)['"]/i);
    if (own) return { kind: 'DETAIL', processCode: own[1], codeParam: 'cdProcesso' };
    const code = html.match(/processo\.codigo=([A-Z0-9]+)/i);
    return { kind: 'DETAIL', processCode: code ? code[1] : null };
  }
  const message = elementById(html, 'mensagemRetorno');
  if (message !== null && /N[aã]o existem informa[cç][oõ]es/i.test(htmlText(message)))
    return { kind: 'NOT_FOUND' };
  if (/N[aã]o existem informa[cç][oõ]es dispon[ií]veis/i.test(html)) return { kind: 'NOT_FOUND' };
  const links: string[] = [];
  const pattern = /href\s*=\s*["']([^"']*show\.do\?processo\.codigo=[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (let match = pattern.exec(html); match; match = pattern.exec(html))
    if (onlyDigits(htmlText(match[2])) === digits) links.push(match[1].replace(/&amp;/g, '&'));
  if (links.length) return { kind: 'LIST', links };
  // 2º grau com mais de um processo no número (recurso e incidentes): a escolha por `processoSelecionado`;
  // o primeiro é o principal.
  const selected = [...html.matchAll(/<input\b[^>]*name\s*=\s*["']processoSelecionado["'][^>]*>/gi)]
    .map((match) => attribute(match[0], 'value'))
    .filter((value): value is string => Boolean(value && /^[A-Z0-9]+$/i.test(value)));
  if (selected.length)
    return { kind: 'LIST', links: selected.map((code) => `show.do?processo.codigo=${code}`) };
  // Formulário de volta com o `uuidCaptcha` (TJMS, 15/10/2026): a busca pede o reCAPTCHA v3
  // da página e o identificador de `captchaControleAcesso.do` (`runEsaj`).
  if (
    /captcha/i.test(html) &&
    (/id\s*=\s*["'](?:captcha|recaptcha|divCaptcha)/i.test(html) ||
      /name\s*=\s*["']uuidCaptcha["']/i.test(html))
  )
    return { kind: 'CAPTCHA', challenge: parseCaptcha(html) };
  return { kind: 'UNKNOWN' };
}

/**
 * Nome do advogado com a OAB, quando o portal a mostra junto ("Fulano (OAB 12345/SP)",
 * "Fulano - OAB/SP 12.345A"): a OAB vira "SP12345A"; sem OAB reconhecível, só o nome.
 */
export function lawyerWithOab(value: string): {
  name: string;
  oab: string | null;
} {
  const match =
    /^(.*?)[\s,(–-]*\bOAB\b\s*[:/]?\s*(?:([A-Z]{2})\s*[-/]?\s*)?(\d{1,3}(?:\.?\d{3})*|\d{1,8})\s*([A-Z])?\s*(?:[-/]\s*([A-Z]{2}))?\s*\)?\s*$/i.exec(
      value.trim(),
    );
  if (!match) return { name: value.trim(), oab: null };
  const name = match[1].trim().replace(/[\s,(–-]+$/, '');
  const state = (match[2] ?? match[5] ?? '').toUpperCase();
  const number = match[3].replace(/\D/g, '');
  if (!name || !number) return { name: value.trim(), oab: null };
  return {
    name,
    oab: `${state}${number}${(match[4] ?? '').toUpperCase()}` || null,
  };
}

function esajParties(html: string): PublicParty[] {
  const table = elementById(html, 'tableTodasPartes') ?? elementById(html, 'tablePartesPrincipais');
  if (!table) return [];
  const parties: PublicParty[] = [];
  for (const row of tableRows(table)) {
    if (row.cells.length < 2) continue;
    const role = htmlText(row.cells[0]).replace(/:$/, '') || null;
    // "Nome<br>Advogado:&nbsp;</span> Fulano<br>…": uma linha por `<br>`, com o rótulo junto do nome.
    const lines = row.cells[1]
      .split(/<br\s*\/?>/i)
      .map((line) => htmlText(line))
      .filter(Boolean);
    const name = lines[0];
    if (!name) continue;
    const lawyers: PublicParty['lawyers'] = [];
    for (const line of lines.slice(1)) {
      const match = line.match(/^(Advogad[oa]|Defensor[a]? P[uú]blic[oa]|Procurador[a]?)\s*:\s*(.+)$/i);
      const lawyerName = match?.[2]?.trim();
      // A OAB entra quando o portal a mostra junto do nome ("Fulano (OAB 12345/SP)"; item 2.2).
      if (lawyerName && lawyers.length < 50) lawyers.push(lawyerWithOab(lawyerName));
    }
    parties.push({
      name,
      pole: poleOfRole(role, 'THIRD'),
      role: role ? role.slice(0, 100) : null,
      kind: null,
      document: null,
      documentPrefix: null,
      lawyers,
    });
  }
  return parties;
}

/** Detalhe do processo no e-SAJ (sem os andamentos, que vêm de `parseEsajMovements`). */
export function parseEsajDetail(
  html: string,
  digits: string,
  court: PublicCourt = 'TJSP',
): Omit<PublicProcess, 'movements' | 'movementsComplete'> {
  const number = textById(html, 'numeroProcesso');
  if (!number) throw new PublicCourtError('INVALID_RESPONSE');
  if (onlyDigits(number).slice(0, 20) !== digits)
    throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal devolveu outro processo.');
  const vara = textById(html, 'varaProcesso');
  const foro = textById(html, 'foroProcesso');
  const subject = textById(html, 'assuntoProcesso');
  // 2º grau (`cposg`, 17/10/2026): seção e órgão julgador no lugar de vara e foro, relator no lugar
  // do juiz e `situacaoProcesso` no lugar de `labelSituacaoProcesso`.
  const organ = [textById(html, 'secaoProcesso'), textById(html, 'orgaoJulgadorProcesso')]
    .filter(Boolean)
    .join(' - ');
  return {
    court,
    system: 'ESAJ',
    number: formatCnjNumber(digits),
    digits,
    filedAt: brDateTime(textById(html, 'dataHoraDistribuicaoProcesso')),
    status: textById(html, 'labelSituacaoProcesso') ?? textById(html, 'situacaoProcesso'),
    division: [vara, foro].filter(Boolean).join(' - ') || organ || null,
    judge: textById(html, 'juizProcesso') ?? textById(html, 'relatorProcesso'),
    classe: textById(html, 'classeProcesso'),
    subjects: subject ? [{ name: subject, path: [], main: true }] : [],
    parties: esajParties(html),
    claimAmount: brMoney(textById(html, 'valorAcaoProcesso')),
  };
}

export type EsajMovementPage = {
  movements: Omit<PublicMovement, 'key'>[];
  /** Cursor da página seguinte (`null` na última). */
  cursor: string | null;
  /** Linhas sem data ou texto, deixadas de fora. */
  unreadable: number;
  /** Há outra página, mas o cursor dela não foi reconhecido. */
  brokenCursor: boolean;
};

/**
 * Uma página de `carregarMovimentacoesAjax.do` (a primeira com a tabela, as demais só as linhas). No
 * 2º grau (`cposg`), as linhas são `movimentacaoProcesso` e a página seguinte vem na linha
 * `metaPaginaMovimentacoes` (`data-tem-mais-paginas` e `data-cursor`).
 */
export function parseEsajMovements(html: string): EsajMovementPage {
  const movements: Omit<PublicMovement, 'key'>[] = [];
  let unreadable = 0;
  const rowPattern =
    /<tr\b[^>]*class\s*=\s*["'][^"']*(?:containerMovimentacao|movimentacaoProcesso)[^"']*["'][^>]*>([\s\S]*?)<\/tr>/gi;
  for (let row = rowPattern.exec(html); row; row = rowPattern.exec(html)) {
    const dateCell = row[1].match(/class\s*=\s*["'][^"']*dataMovimentacao[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
    const descriptionCell = row[1].match(
      /class\s*=\s*["'][^"']*descricaoMovimentacao[^"']*["'][^>]*>([\s\S]*?)<\/td>/i,
    );
    const at = brDateTime(htmlText(dateCell?.[1] ?? ''));
    const [titleHtml, ...rest] = (descriptionCell?.[1] ?? '').split(/<br\s*\/?>/i);
    const title = htmlText(titleHtml ?? '');
    const detail = htmlText(rest.join(' ')) || null;
    if (!at || !title) {
      unreadable++;
      continue;
    }
    movements.push({
      at,
      description: title.slice(0, 2_000),
      sequence: null,
      detail: detail?.slice(0, 8_000) ?? null,
    });
  }
  const first = html.match(/id\s*=\s*["']cursorMovimentacoesPaginado["'][^>]*value\s*=\s*["']([^"']+)["']/i);
  const next = html.match(/id\s*=\s*["']trCursorMovimentacoes["'][^>]*data-cursor\s*=\s*["']([^"']+)["']/i);
  const meta = html.match(/<tr\b[^>]*id\s*=\s*["']metaPaginaMovimentacoes["'][^>]*>/i)?.[0];
  const more =
    meta && /data-tem-mais-paginas\s*=\s*["']true["']/i.test(meta)
      ? meta.match(/data-cursor\s*=\s*["']([^"']+)["']/i)?.[1]
      : null;
  const cursor = decodeEntities(first?.[1] ?? next?.[1] ?? more ?? '').trim() || null;
  if (
    movements.length === 0 &&
    unreadable === 0 &&
    (!/nenhum(?:a)? movimenta|sem movimenta|tabelaTodasMovimentacoes|tabelaUltimasMovimentacoes|tabelaMovimentacoesAjax/i.test(
      html,
    ) ||
      // A tabela conhecida com linhas datadas que não foram lidas.
      /<td\b[^>]*>\s*\d{2}\/\d{2}\/\d{4}/i.test(html))
  )
    throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal mudou o formato dos andamentos.');
  // Um cursor fora do formato não descarta a página que o trouxe.
  const brokenCursor = cursor !== null && !/^[\w\-=.+/%:~]{8,600}$/.test(cursor);
  return { movements, cursor: brokenCursor ? null : cursor, unreadable, brokenCursor };
}

/**
 * Chaves dos andamentos do e-SAJ (sem número de evento): data + hash do texto, com a ocorrência
 * quando o mesmo texto se repete no mesmo dia. `movements` na ordem do portal (mais recentes
 * primeiro).
 */
export function keyEsajMovements(
  movements: Omit<PublicMovement, 'key'>[],
  court: PublicCourt = 'TJSP',
): PublicMovement[] {
  const occurrences = new Map<string, number>();
  return movements.map((movement) => {
    const hash = createHash('sha256')
      .update(`${movement.description}\u0000${movement.detail ?? ''}`)
      .digest('hex')
      .slice(0, 16);
    const base = `${movement.at.slice(0, 16)}:${hash}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    return {
      ...movement,
      key: movementKey(court, 'ESAJ', occurrence > 1 ? `${base}:${occurrence}` : base),
    };
  });
}

// ---------- Projudi (TJPR) ----------

export type ProjudiForm = {
  action: string;
  fields: [string, string][];
  captcha: CaptchaChallenge | null;
};

/**
 * Destino que o `onSubmit` da página põe no formulário antes de enviar: `consultaPublica.do?_tj=…`
 * (parâmetro cifrado da sessão). O `action` estático (`?actionType=pesquisar`) não pesquisa nem
 * confere o token: só redesenha a página com a tabela vazia ("Nenhum registro encontrado").
 */
function projudiSubmitAction(html: string): string | null {
  const start = html.search(/function\s+onSubmit\s*\(/);
  if (start < 0) return null;
  // A primeira atribuição ao `action` dentro da função (que tem `if` e chaves antes dela).
  const action = html.slice(start, start + 3_000).match(/\.action\s*=\s*['"]([^'"]+)['"]/);
  return action ? decodeEntities(action[1]) : null;
}

/**
 * Formulário da consulta pública (`buscaProcessoForm`, `consultaPublica.do?actionType=iniciar`):
 * busca pelo número único (`opcaoConsultaPublica=1`, `flagNumeroUnico=true`, `numeroProcesso`) e o
 * reCAPTCHA Enterprise v3 (`grecaptcha.enterprise.execute(chave, { action })`), cujo token segue em
 * `g-recaptcha-response`. Observado em 12/10/2026 (Projudi v25.0.28).
 */
export function parseProjudiForm(html: string): ProjudiForm {
  const formMatch = html.match(/<form\b[^>]*id\s*=\s*["']buscaProcessoForm["'][^>]*>/i);
  if (!formMatch || !/name\s*=\s*["']numeroProcesso["']/i.test(html))
    throw new PublicCourtError('INVALID_RESPONSE');
  const start = formMatch.index ?? 0;
  const end = html.indexOf('</form', start);
  const body = html.slice(start, end > start ? end : undefined);
  const captcha = parseCaptcha(html);
  if (!captcha && /name\s*=\s*["']temCaptcha["'][^>]*value\s*=\s*["']true["']/i.test(body))
    throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal mudou o CAPTCHA da consulta.');
  return {
    action: projudiSubmitAction(html) ?? attribute(formMatch[0], 'action') ?? '',
    fields: formFields(body),
    captcha,
  };
}

/**
 * Busca de processos da sessão autenticada do advogado (`buscaProcessosQualquerInstanciaForm`,
 * `processo/buscaProcessosQualquerInstancia.do?actionType=iniciar`, enviado a `…?actionType=pesquisar`):
 * com a conta, a consulta pública responde "Acesso negado". Pelo número único
 * (`flagNumeroProcessoUnico=true`, `numeroProcesso`) a busca vale para todos os processos
 * (`filtroAdvogado=qualquerAdvogado`) e devolve a mesma `resultTable` da consulta pública, com o
 * link `processo.do?_tj=…`. Observado em 13/10/2026, sem CAPTCHA.
 */
export function parseProjudiAccountForm(html: string): ProjudiForm {
  const formMatch = html.match(/<form\b[^>]*id\s*=\s*["']buscaProcessosQualquerInstanciaForm["'][^>]*>/i);
  if (!formMatch || !/name\s*=\s*["']numeroProcesso["']/i.test(html))
    throw new PublicCourtError('INVALID_RESPONSE');
  const start = formMatch.index ?? 0;
  const end = html.indexOf('</form', start);
  const body = html.slice(start, end > start ? end : undefined);
  return {
    action: attribute(formMatch[0], 'action') ?? '',
    fields: formFields(body),
    captcha: parseCaptcha(body),
  };
}

/** Página da sessão autenticada do Projudi: o cabeçalho com "Sair" (`logon.do?actionType=logout`). */
export function projudiLoggedIn(html: string): boolean {
  return /logon\.do\?actionType=logout/i.test(html);
}

/** Falha do próprio Projudi na página ("Erro no processamento da página", "Erro geral", exceção do JSP). */
export function projudiPageFailed(html: string): boolean {
  return /JspException|Erro no processamento da p[aá]gina|Erro geral/i.test(html);
}

export type ProjudiResult =
  | { kind: 'DETAIL' }
  | { kind: 'NOT_FOUND' }
  /** A linha do número sem link, com "Segredo de Justiça" no lugar das partes e da classe. */
  | { kind: 'SEALED' }
  | { kind: 'CAPTCHA_REJECTED' }
  /** Outra recusa do formulário ("Alguns erros foram encontrados: …"). */
  | { kind: 'REFUSED'; message: string }
  | { kind: 'LIST'; links: string[] }
  /** Página que não é nenhuma das anteriores: nunca "não encontrado". */
  | { kind: 'UNKNOWN' };

/** Endereço do item da lista: o `href` ou, com `href="#"`, o endereço no `onclick`. */
function linkTarget(tag: string): string | null {
  const href = attribute(tag, 'href');
  if (href && href !== '#' && !/^javascript:/i.test(href)) return href;
  const onclick = attribute(tag, 'onclick') ?? href ?? '';
  const match = onclick.match(/['"]((?:\/projudi_consulta)?\/?[a-z]+\/[A-Za-z]+\.do[^'"]*)['"]/);
  return match ? match[1] : null;
}

/**
 * O que a página devolvida pela busca representa. "Nenhum registro encontrado" na tabela de
 * resultados é "não encontrado" — sem distinguir o token do reCAPTCHA recusado em silêncio, que a
 * página não informa (o JUS.BR completa).
 */
export function classifyProjudiResult(source: string, digits: string): ProjudiResult {
  const html = withoutComments(source).replace(/<script[\s\S]*?<\/script>/gi, ' ');
  const number = formatCnjNumber(digits);
  const resultTable = html.match(
    /<table\b[^>]*class\s*=\s*["'][^"']*resultTable[^"']*["'][^>]*>([\s\S]*?)<\/table>/i,
  );
  // Recusas do formulário: `<div id="errorMessages">…<ul id="ulMensErros"><li>…</li></ul>` (o
  // elemento inteiro, com as `<div>` vazias de moldura dentro).
  const message = htmlText(elementById(html, 'ulMensErros') ?? elementById(html, 'errorMessages') ?? '');
  if (/captcha|rob[oô]/i.test(message)) return { kind: 'CAPTCHA_REJECTED' };
  // Busca da conta pelo número que o Projudi não tem: em vez de "nenhum registro", pede um filtro
  // ("É obrigatório a seleção de um juízo ou cpf/cnpj para consulta"; "…de um Orgão Julgador…" na
  // instância superior). Conferido em 13/10/2026 pelo autocompletar do próprio Projudi.
  if (/obrigat[oó]ri[oa] a sele[cç][aã]o de um/i.test(message)) return { kind: 'NOT_FOUND' };
  if (message && !/n[aã]o (foi )?encontrad|nenhum registro/i.test(message))
    return {
      kind: 'REFUSED',
      message: message.replace(/^Alguns erros foram encontrados:\s*/i, '').slice(0, 200),
    };
  if (resultTable) {
    const links: string[] = [];
    for (const row of tableRows(resultTable[1])) {
      if (!onlyDigits(htmlText(row.cells.join(' '))).includes(digits)) continue;
      for (const tag of row.cells.join(' ').match(/<a\b[^>]*>/gi) ?? []) {
        const target = linkTarget(tag);
        if (target && !links.includes(target)) links.push(target);
      }
    }
    if (links.length) return { kind: 'LIST', links };
    // Processo em segredo de justiça (busca da conta): o número sem link (o `href="#"` só copia o
    // número) e "Segredo de Justiça" nas demais colunas, dentro de tabelas aninhadas; por isso a
    // linha vai do seu `<tr id="linha…">` até a próxima.
    const rows = html
      .slice(resultTable.index)
      .split(/(?=<tr\b[^>]*\bid\s*=\s*["']linha)/i)
      .slice(1);
    if (
      rows.some(
        (row) => onlyDigits(htmlText(row)).includes(digits) && /Segredo de Justi[cç]a/i.test(htmlText(row)),
      )
    )
      return { kind: 'SEALED' };
    if (/Nenhum registro encontrado/i.test(resultTable[1])) return { kind: 'NOT_FOUND' };
  }
  if (htmlText(html).includes(number) && /Movimenta[cç][oõ]es|Classe Processual/i.test(html))
    return { kind: 'DETAIL' };
  // A mensagem que sobrou até aqui é a de "não encontrado".
  if (message || /Nenhum registro encontrado/i.test(htmlText(html))) return { kind: 'NOT_FOUND' };
  return { kind: 'UNKNOWN' };
}

/** Rótulo → valor das linhas "Rótulo: | valor" das tabelas do detalhe (sem acentos, maiúsculas). */
function labelValues(html: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const row of tableRows(html)) {
    for (let index = 0; index < row.cells.length - 1; index++) {
      const label = htmlText(row.cells[index]);
      if (!/:$/.test(label) || label.length > 60) continue;
      const value = htmlText(row.cells[index + 1]);
      const key = roleKey(label.replace(/:$/, ''));
      if (key && value && !values.has(key)) values.set(key, value);
    }
  }
  return values;
}

function pick(values: Map<string, string>, keys: string[]): string | null {
  for (const key of keys) {
    const value = values.get(key);
    if (value) return value;
  }
  return null;
}

/** "11541 - Execução de Título Extrajudicial" → código e nome; sem código, só o nome. */
function codeAndName(value: string | null): { code: number | null; name: string } | null {
  if (!value) return null;
  const match = value.match(/^(\d{1,6})\s*[-–]\s*(.+)$/);
  return match ? { code: Number(match[1]), name: match[2].trim() } : { code: null, name: value.trim() };
}

const PROJUDI_HEADER_WORDS =
  /^(NOME|PARTE|PARTES|ADVOGADO|ADVOGADOS|ADVOGADO S|CPF|CNPJ|CPF CNPJ|TIPO|SITUACAO|POLO ATIVO|POLO PASSIVO|OAB)$/;

/** Partes por polo: os trechos depois de "Polo Ativo", "Polo Passivo" e "Terceiros" (ou "Outros"). */
function projudiParties(html: string): PublicParty[] {
  const markers = [...html.matchAll(/Polo\s+(Ativo|Passivo)|(Terceiros?|Outros Interessados)/gi)];
  const parties: PublicParty[] = [];
  markers.forEach((marker, index) => {
    const pole: PublicParty['pole'] = /ativo/i.test(marker[0])
      ? 'ACTIVE'
      : /passivo/i.test(marker[0])
        ? 'PASSIVE'
        : 'THIRD';
    const chunk = html.slice(
      (marker.index ?? 0) + marker[0].length,
      markers[index + 1]?.index ?? html.length,
    );
    for (const row of tableRows(chunk.split(/Movimenta[cç][oõ]es/i)[0])) {
      const cells = row.cells.map((cell) => htmlText(cell)).filter(Boolean);
      if (!cells.length) continue;
      const first = cells[0].replace(/\s*\((?:\d|\*|\.|-|\/)+\)\s*$/, '').trim();
      if (
        !first ||
        PROJUDI_HEADER_WORDS.test(roleKey(first)) ||
        /^\d/.test(first) ||
        first.split(' ').length < 2
      )
        continue;
      if (parties.some((party) => party.name === first && party.pole === pole)) continue;
      const masked = cells.join(' ').match(/(\d{2,3}[.\d]*\*[*.\-/\d]*|\b[0-9A-Z]{2}\.[0-9A-Z.]*\*[*.\-/0-9A-Z]*)/);
      const lawyers = cells
        .slice(1)
        .flatMap((cell) => cell.split(/\s{2,}|;|\n/))
        .map((text) =>
          text.match(
            /^(.+?)\s*(?:-|\(|OAB:?)\s*(?:OAB[:\s]*)?([A-Z]{2}\s?\d{3,8}[A-Z]?|\d{3,8}[A-Z]?\s?\/?\s?[A-Z]{2})\)?$/,
          ),
        )
        .flatMap((match) => (match ? [{ name: match[1].trim(), oab: match[2].replace(/[\s/]/g, '') }] : []))
        .slice(0, 50);
      parties.push({
        name: first.slice(0, 300),
        pole,
        role: null,
        kind: masked ? (masked[1].length >= 17 ? 'COMPANY' : 'INDIVIDUAL') : null,
        document: null,
        documentPrefix: masked ? visiblePrefix(masked[1]) || null : null,
        lawyers,
      });
    }
  });
  return parties.slice(0, 200);
}

/** Tabela de movimentações: cabeçalho com "Data" e "Evento"/"Movimentação"/"Descrição". */
function projudiMovements(html: string): { movements: PublicMovement[]; partialReason: string | null } {
  const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) ?? [];
  for (const table of tables) {
    const rows = tableRows(table);
    const headerIndex = rows.findIndex((row) => {
      const text = roleKey(htmlText(row.cells.join(' | ')));
      return /\bDATA\b/.test(text) && /EVENTO|MOVIMENTA|DESCRI/.test(text);
    });
    if (headerIndex < 0) continue;
    const headers = rows[headerIndex].cells.map((cell) => roleKey(htmlText(cell)));
    const column = (pattern: RegExp) => headers.findIndex((header) => pattern.test(header));
    const dateColumn = column(/^DATA/);
    const titleColumn = column(/EVENTO|MOVIMENTA|DESCRI/);
    const sequenceColumn = column(/^(SEQ|N|NO|NUM|#)\b/);
    const byColumn = column(/MOVIMENTADO POR|USUARIO|RESPONSAVEL/);
    if (dateColumn < 0 || titleColumn < 0) continue;
    const collected: (Omit<PublicMovement, 'key'> & { hashText: string })[] = [];
    const unreadable: string[] = [];
    for (const row of rows.slice(headerIndex + 1)) {
      const at = brDateTime(htmlText(row.cells[dateColumn] ?? ''), {
        seconds: true,
      });
      const parts = (row.cells[titleColumn] ?? '')
        .split(/<br\s*\/?>/i)
        .map((part) => htmlText(part))
        .filter(Boolean);
      const sequenceText = sequenceColumn >= 0 ? htmlText(row.cells[sequenceColumn] ?? '') : '';
      if (!at || !parts.length) {
        // Linha numerada é andamento; as demais são de apoio (menu e lista de arquivos).
        if (/^\d{1,9}$/.test(sequenceText)) unreadable.push(sequenceText);
        continue;
      }
      const sequence = /^\d{1,9}$/.test(sequenceText) ? Number(sequenceText) : null;
      const movedBy = byColumn >= 0 ? htmlText(row.cells[byColumn] ?? '') : '';
      const by = movedBy ? `Movimentado por: ${movedBy}` : '';
      // Título em maiúsculas e complemento na mesma linha: o complemento abre o detalhe, uma
      // linha por `<br>` (`splitProjudiTitle`).
      const { title, rest } = splitProjudiTitle(parts[0]);
      collected.push({
        at,
        description: title.slice(0, 2_000),
        detail: [rest, ...parts.slice(1), by].filter(Boolean).join('\n').slice(0, 8_000) || null,
        sequence,
        movedBy: movedBy.slice(0, 1000) || null,
        // Chave sem "Seq.": o hash continua sobre o texto no formato anterior (título e
        // complemento juntos), para não duplicar os andamentos já gravados.
        hashText: `${parts[0].slice(0, 2_000)}\u0000${[parts.slice(1).join(' '), by].filter(Boolean).join('\n').slice(0, 8_000)}`,
      });
    }
    if (!collected.length) continue;
    const partialReason = unreadableReason(
      collected.length,
      unreadable.length,
      `${unreadable.length === 1 ? 'sequência' : 'sequências'} ${unreadable.slice(0, 10).join(', ')}`,
    );
    const occurrences = new Map<string, number>();
    const movements = collected.map(({ hashText, ...movement }) => {
      let id: string;
      if (movement.sequence !== null) id = String(movement.sequence);
      else {
        const hash = createHash('sha256').update(hashText).digest('hex').slice(0, 16);
        const base = `${movement.at.slice(0, 16)}:${hash}`;
        const occurrence = (occurrences.get(base) ?? 0) + 1;
        occurrences.set(base, occurrence);
        id = occurrence > 1 ? `${base}:${occurrence}` : base;
      }
      return { ...movement, key: movementKey('TJPR', 'PROJUDI', id) };
    });
    return { movements, partialReason };
  }
  return { movements: [], partialReason: null };
}

/**
 * Detalhe público do processo no Projudi, lido pelos rótulos ("Classe Processual:", "Assunto
 * Principal:", "Juízo:", "Comarca:", "Valor da Causa:", "Distribuição:"…), pelas partes depois de
 * "Polo Ativo"/"Polo Passivo" e pela tabela de movimentações (cabeçalho com data e evento). Sem
 * movimentações reconhecidas, a página não é tratada como lida (`INVALID_RESPONSE`): a
 * consulta passa ao JUS.BR em vez de cadastrar dados incompletos.
 */
export function parseProjudiDetail(source: string, digits: string): PublicProcess {
  const html = withoutComments(source).replace(/<script[\s\S]*?<\/script>/gi, ' ');
  const number = formatCnjNumber(digits);
  if (!htmlText(html).includes(number))
    throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal devolveu outro processo.');
  const values = labelValues(html);
  const classe = codeAndName(pick(values, ['CLASSE PROCESSUAL', 'CLASSE']));
  const subject = codeAndName(pick(values, ['ASSUNTO PRINCIPAL', 'ASSUNTO']));
  const { movements, partialReason } = projudiMovements(html);
  // Todo processo tem ao menos a distribuição: sem andamentos, a tabela mudou ou a página veio cortada.
  if (!movements.length)
    throw new PublicCourtError('INVALID_RESPONSE', 'Página do processo do Projudi sem andamentos reconhecidos.');
  return {
    court: 'TJPR_PROJUDI',
    system: 'PROJUDI',
    number,
    digits,
    ...projudiInfo(values),
    classe: classe?.name ?? null,
    classCode: classe?.code ?? null,
    subjects: subject ? [{ name: subject.name, path: [], main: true, code: subject.code }] : [],
    parties: projudiParties(html),
    movements: movements.sort((a, b) =>
      b.at > a.at ? 1 : b.at < a.at ? -1 : (b.sequence ?? 0) - (a.sequence ?? 0),
    ),
    // Seta "Próxima página" dos andamentos (`projudiMovementPages`): há mais do que esta página mostra.
    movementsComplete: !partialReason && !/arrowNextOn/.test(html),
    partialReason,
  };
}

/** Distribuição, situação, juízo (com a comarca), juiz e valor da causa pelos rótulos do detalhe. */
function projudiInfo(
  values: Map<string, string>,
): Pick<PublicProcess, 'filedAt' | 'status' | 'division' | 'judge' | 'claimAmount'> {
  const division = pick(values, ['JUIZO', 'VARA', 'ORGAO JULGADOR', 'UNIDADE JUDICIARIA']);
  const comarca = pick(values, ['COMARCA', 'FORO']);
  return {
    filedAt: brDateTime(
      pick(values, [
        'DISTRIBUICAO',
        'DATA DA DISTRIBUICAO',
        'DATA DE DISTRIBUICAO',
        'AUTUACAO',
        'DATA DE AUTUACAO',
      ]),
    ),
    status: pick(values, ['SITUACAO', 'STATUS']),
    division:
      [division, comarca && division && !roleKey(division).includes(roleKey(comarca)) ? comarca : null]
        .filter(Boolean)
        .join(' - ') || comarca,
    judge: pick(values, ['JUIZ', 'JUIZ A', 'MAGISTRADO', 'MAGISTRADA']),
    claimAmount: brMoney(pick(values, ['VALOR DA CAUSA', 'VALOR DA ACAO'])),
  };
}

const PROJUDI_ACCOUNT_POLES: Record<string, PublicParty['pole']> = {
  promoventes: 'ACTIVE',
  promovidas: 'PASSIVE',
  terceiras: 'THIRD',
};

/**
 * Aba "Partes e Outros" da sessão da conta (`tabPartes`): cada polo começa pelos ocultos
 * `promoventesPageSize` (ativo), `promovidasPageSize` (passivo) ou `terceirasPageSize` (terceiros),
 * seguidos do papel em `<h4>` ("Exequente", "Executado", "Terceiros") e da `resultTable`; advogados
 * em `<li>OAB 12345N-PR - NOME</li>`. As colunas vão pelo cabeçalho: "Nome | Observação | Advogados"
 * (13/10/2026, sem o documento) ou "(ícone) | Nome | RG | CPF/CNPJ | Observação | Advogados"
 * (16/12/2026, com o CPF/CNPJ completo; a linha seguinte, de uma célula, é o endereço).
 */
export function projudiAccountParties(source: string): PublicParty[] {
  const html = withoutComments(source).replace(/<script[\s\S]*?<\/script>/gi, ' ');
  const sections =
    /name\s*=\s*["'](promoventes|promovidas|terceiras)PageSize["'][\s\S]*?<h4\b[^>]*>([\s\S]*?)<\/h4>\s*<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  const parties: PublicParty[] = [];
  for (const section of html.matchAll(sections)) {
    const pole = PROJUDI_ACCOUNT_POLES[section[1].toLowerCase()];
    const heading = htmlText(section[2]);
    const role =
      heading && !(pole === 'THIRD' && /^terceir/i.test(heading)) ? heading.toUpperCase().slice(0, 80) : null;
    const rows = tableRows(section[3]);
    const header = rows.find((row) => row.cells.some((cell) => roleKey(htmlText(cell)) === 'NOME'));
    const headings = header ? header.cells.map((cell) => roleKey(htmlText(cell))) : [];
    const column = (pattern: RegExp, fallback: number) => {
      const found = headings.findIndex((heading) => pattern.test(heading));
      return found >= 0 || !header ? (found >= 0 ? found : fallback) : -1;
    };
    const nameColumn = column(/^NOME$/, 0);
    const documentColumn = column(/^CPF/, -1);
    const lawyersColumn = column(/^ADVOGADO/, 2);
    for (const row of rows) {
      if (row === header || row.cells.length < 3 || nameColumn < 0 || !row.cells[nameColumn]) continue;
      // Sem a observação em negrito e itálico ("(Revel…)") junto do nome.
      const name = htmlText(row.cells[nameColumn].replace(/<b>\s*<i>[\s\S]*?<\/i>\s*<\/b>/gi, ' '));
      if (!name || PROJUDI_HEADER_WORDS.test(roleKey(name))) continue;
      const document = documentColumn >= 0 ? fullPartyDocument(htmlText(row.cells[documentColumn] ?? '')) : null;
      const lawyersCell = (lawyersColumn >= 0 ? row.cells[lawyersColumn] : null) ?? '';
      const items = lawyersCell.match(/<li\b[^>]*>[\s\S]*?(?=<li\b|<\/ul>|$)/gi) ?? [lawyersCell];
      const lawyers = items
        .map((item) => htmlText(item).match(/OAB\s*:?\s*(\d{3,8}[A-Z]?)\s*[-/]\s*([A-Z]{2})\s*-\s*(.+)$/i))
        .flatMap((match) =>
          match
            ? [
                {
                  name: match[3].trim().slice(0, 300),
                  oab: `${match[2]}${match[1]}`.toUpperCase(),
                },
              ]
            : [],
        )
        .slice(0, 50);
      if (parties.some((party) => party.name === name && party.pole === pole)) continue;
      parties.push({
        name: name.slice(0, 300),
        pole,
        role,
        kind: documentKind(document),
        document,
        documentPrefix: document,
        lawyers,
      });
    }
  }
  return parties.slice(0, 200);
}

/**
 * Processo na sessão da conta: andamentos, classe e assunto da página do processo (`processo.do`,
 * aberta na aba "Movimentações"); distribuição, situação, juízo, comarca, juiz e valor da aba
 * "Informações Gerais" (`tabDadosProcesso`); partes da aba "Partes e Outros" (`tabPartes`). Aba que
 * não abriu (`null`) mantém o que a página do processo tiver.
 */
export function parseProjudiAccountDetail(
  main: string,
  tabs: { info: string | null; parties: string | null },
  digits: string,
): PublicProcess {
  const process = parseProjudiDetail(main, digits);
  if (tabs.info) {
    const info = projudiInfo(
      labelValues(withoutComments(tabs.info).replace(/<script[\s\S]*?<\/script>/gi, ' ')),
    );
    for (const key of Object.keys(info) as (keyof typeof info)[])
      if (info[key] !== null) Object.assign(process, { [key]: info[key] });
  }
  if (tabs.parties) {
    const parties = projudiAccountParties(tabs.parties);
    if (parties.length) process.parties = parties;
  }
  return process;
}

/**
 * Página do Projudi sem sessão autenticada: a escolha de acesso ("Advogados, Partes…" →
 * `autenticacao.do`) ou o formulário de login do SSO. O `home.do` mostra a escolha de acesso mesmo
 * com a sessão aberta: para conferir a sessão, `projudiLoggedIn` numa página interna.
 */
export function projudiLoggedOut(html: string): boolean {
  return (
    /id\s*=\s*["']kc-form-login["']/i.test(html) ||
    (/class\s*=\s*["']externo["']/i.test(html) && /autenticacao\.do\?_tj=/i.test(html))
  );
}
