import { createHash } from 'node:crypto';
import { formatCnjNumber } from '../../lib/cnj';
import {
  captchaTokenAccepted,
  captchaTokenRefused,
  storeCaptchaToken,
  takeCaptchaToken,
} from './captchaTokens';
import { solveChallenge, type ConnectorDeps } from './connectors';
import { PUBLIC_COURT_DEFS, type PublicCourtDef } from './courts';
import { publicCourtDate } from './dates';
import type { ImageCaptchaHint } from './parsers';
import { CourtSession, type PageResponse } from './session';
import {
  PUBLIC_SEALED_MESSAGE,
  PublicCourtError,
  unreadableReason,
  type PublicMovement,
  type PublicParty,
  type PublicProcess,
} from './types';

/**
 * Consulta pública do PJe-JT (TRT1 a TRT24), no 1º
 * grau e, desde 17/10/2026, no 2º grau (`X-Grau-Instancia: 2`, perfil `appellate` do regional) e,
 * desde 21/10/2026, no TST (`pje.tst.jus.br`, `X-Grau-Instancia: 3`, o mesmo contrato e CAPTCHA),
 * a mesma versão nacional em todos os regionais, pela API JSON que o frontend oficial usa
 * (`https://pje.trtN.jus.br/pje-consulta-api/api`), numa sessão nova por consulta:
 *
 * 1. `GET /processos/dadosbasicos/<CNJ>`, sem CAPTCHA: 204 sem corpo é "não encontrado" e
 *    `segredoJustica` é processo sigiloso, os dois sem gastar CAPTCHA (filtro gratuito);
 * 2. `GET /captcha?idProcesso=<id>`: imagem JPEG de 6 caracteres minúsculos e números, resolvida
 *    pelo solver (`ImageToTextTask`, com as salvaguardas do CAPTCHA pago; sem solver,
 *    `CAPTCHA_REQUIRED` e o JUS.BR completa);
 * 3. `GET /processos/<id>?tokenDesafio=…&resposta=…`: o detalhe. Um novo desafio (ou 4xx) é a
 *    resposta recusada: o provedor é avisado e a coleta termina em `CAPTCHA_FAILED`, sem segundo
 *    desafio (uma resolução paga por coleta).
 *
 * Reaproveitamento (decisão D2, 16/10/2026; `captchaTokens.ts`): o `captchaToken` que a API devolve
 * depois de um desafio aceito fica em memória e, com `captchaTokenReuse` ligado, a consulta seguinte
 * do regional tenta primeiro `GET /processos/<id>?tokenCaptcha=…`, sem custo. Se a API pedir o
 * desafio de novo, o token é descartado (sem aviso ao provedor) e o desafio devolvido segue para o
 * passo 2 na mesma coleta.
 *
 * Proteções de infraestrutura (AWS WAF, Anubis, firewall) viram `BLOCKED` na sessão; a tentativa de
 * solução dos regionais bloqueados é a fase 6 do plano (decisão D5), fora deste leitor. Só JSON é
 * lido: HTML no lugar da API é `BLOCKED` ou `INVALID_RESPONSE`.
 * Consulta só pelo número (Res. CNJ 121/2010, art. 4º, §1º). Documento, endereço e login das partes
 * nunca saem deste arquivo; fica no máximo o começo visível do documento (`documentPrefix`). Peças
 * (itens com documento) não entram como andamentos nem são baixadas.
 */

type Json = Record<string, unknown>;
const record = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim() : null;
const digitsOf = (value: unknown) => String(value ?? '').replace(/\D/g, '');

/** Formato do CAPTCHA do PJe-JT observado em 15/10/2026 (TRT20: JPEG 300×90, 6 caracteres). */
export const PJE_JT_CAPTCHA_HINT: ImageCaptchaHint = {
  case: false,
  numeric: 0,
  minLength: 6,
  maxLength: 6,
  comment: 'Digite as 6 letras minúsculas e números da imagem',
};

/**
 * Siglas das classes do PJe-JT (regionais e TST) → nome da tabela do CNJ, para a TPU pelo nome
 * (`lookup.ts`); sigla desconhecida segue como veio.
 */
const CLASS_NAMES: Record<string, string> = {
  ATORD: 'Ação Trabalhista - Rito Ordinário',
  ATSUM: 'Ação Trabalhista - Rito Sumaríssimo',
  ATALC: 'Ação Trabalhista - Rito Sumário (Alçada)',
  ACUM: 'Ação de Cumprimento',
  CUMSEN: 'Cumprimento de Sentença',
  EXTIEX: 'Execução de Título Extrajudicial',
  HTE: 'Homologação da Transação Extrajudicial',
  CONPAG: 'Consignação em Pagamento',
  TUTANTANT: 'Tutela Antecipada Antecedente',
  TUTCAUANT: 'Tutela Cautelar Antecedente',
  PRODANTPROV: 'Produção Antecipada da Prova',
  RTORD: 'Reclamação Trabalhista',
  // TST (21/10/2026).
  AIRR: 'Agravo de Instrumento em Recurso de Revista',
  RR: 'Recurso de Revista',
  RRAG: 'Recurso de Revista com Agravo',
};

function classOf(value: unknown): { name: string | null; code: number | null } {
  if (record(value)) {
    const name = text(value.descricao ?? value.nome ?? value.sigla);
    const code = typeof value.codigo === 'number' && Number.isSafeInteger(value.codigo) ? value.codigo : null;
    return { name: name ? (CLASS_NAMES[name.toUpperCase()] ?? name) : null, code };
  }
  const sigla = text(value);
  return {
    name: sigla ? (CLASS_NAMES[sigla.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '')] ?? sigla) : null,
    code: null,
  };
}

/** Começo visível do CPF/CNPJ (no máximo 3 caracteres), nunca o documento. */
function documentPrefix(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const visible = /^(?:[\dA-Z]{2}\.[\dA-Z]*|[\d.]+)/.exec(raw)?.[0].replace(/\./g, '') ?? '';
  return visible ? visible.slice(0, 3) : null;
}

function oabOf(lawyer: Json): string | null {
  const direct = text(lawyer.oab ?? lawyer.numeroOab ?? lawyer.inscricaoOab);
  if (direct) return direct.slice(0, 40);
  const list = Array.isArray(lawyer.oabs) ? lawyer.oabs : [];
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) return item.trim().slice(0, 40);
    if (record(item)) {
      const number = text(item.numero ?? item.inscricao);
      const uf = text(item.uf ?? item.estado);
      if (number) return `${uf ?? ''}${number}`.slice(0, 40);
    }
  }
  return null;
}

function partiesOf(list: unknown, pole: PublicParty['pole']): PublicParty[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new PublicCourtError('INVALID_RESPONSE');
  return list.flatMap((item): PublicParty[] => {
    if (!record(item)) throw new PublicCourtError('INVALID_RESPONSE');
    // Parte sigilosa (ou sem nome público): omitida.
    if (item.sigilosa === true || item.sigilo === true || item.segredoJustica === true) return [];
    const name = text(item.nome ?? item.nomeParte);
    if (!name) return [];
    const type = text(item.tipoDocumento)?.toUpperCase() ?? '';
    const representatives = Array.isArray(item.representantes) ? item.representantes : [];
    return [
      {
        name: name.slice(0, 300),
        pole,
        role:
          text(item.tipo ?? item.polo ?? item.papel)
            ?.toUpperCase()
            .slice(0, 80) ?? null,
        kind: type === 'CPF' ? 'INDIVIDUAL' : type === 'CPJ' || type === 'CNPJ' ? 'COMPANY' : null,
        document: null,
        documentPrefix: documentPrefix(item.documento),
        lawyers: representatives.flatMap((lawyer) => {
          if (!record(lawyer) || lawyer.sigilosa === true) return [];
          const kind = text(lawyer.tipo)?.toUpperCase() ?? 'ADVOGADO';
          const lawyerName = text(lawyer.nome);
          return lawyerName && /ADVOGAD|PROCURADOR|DEFENSOR/.test(kind)
            ? [{ name: lawyerName.slice(0, 300), oab: oabOf(lawyer) }]
            : [];
        }),
      },
    ];
  });
}

function judgeOf(value: Json): string | null {
  for (const key of ['magistrado', 'juiz', 'pessoaRelator', 'nomeMagistrado']) {
    const item = value[key];
    const name = record(item) ? text(item.nome) : text(item);
    if (name) return name.slice(0, 300);
  }
  return null;
}

function amountOf(value: unknown): number | null {
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value.replace(/\./g, '').replace(',', '.'))
        : NaN;
  return Number.isFinite(number) && number >= 0 ? number : null;
}

/** Recusa da API do detalhe pela mensagem (`mensagemErro`): sigilo, CAPTCHA ou outro motivo. */
function apiMessage(value: Json): 'SEALED' | 'CAPTCHA' | 'OTHER' | null {
  const message = text(value.mensagemErro ?? value.mensagem ?? value.erro);
  if (!message || text(value.numero)) return null;
  if (/segredo|sigil/i.test(message)) return 'SEALED';
  if (/captcha|desafio|resposta|token/i.test(message)) return 'CAPTCHA';
  return 'OTHER';
}

/** Novo desafio no lugar do detalhe: a resposta do CAPTCHA foi recusada. */
function isChallenge(value: unknown): boolean {
  return record(value) && typeof value.imagem === 'string' && typeof value.tokenDesafio === 'string';
}

/**
 * Detalhe da consulta pública do PJe-JT → `PublicProcess`. Função pura (testada com fixtures):
 * número diferente do pedido ou formato desconhecido é `INVALID_RESPONSE`; processo sigiloso,
 * `NOT_FOUND` com a mensagem do sigilo.
 */
export function parsePjeJtDetail(
  value: unknown,
  digits: string,
  deps: Pick<ConnectorDeps, 'court'>,
): PublicProcess {
  const detail = Array.isArray(value)
    ? value.find((item) => record(item) && digitsOf(item.numero) === digits)
    : value;
  if (!record(detail)) throw new PublicCourtError('INVALID_RESPONSE');
  const refusal = apiMessage(detail);
  if (refusal === 'SEALED' || detail.segredoJustica === true)
    throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
  if (refusal) throw new PublicCourtError('INVALID_RESPONSE');
  if (digitsOf(detail.numero) !== digits) throw new PublicCourtError('INVALID_RESPONSE');
  const classe = classOf(detail.classe);
  if (!classe.name) throw new PublicCourtError('INVALID_RESPONSE');
  const parties = [
    ...partiesOf(detail.poloAtivo, 'ACTIVE'),
    ...partiesOf(detail.poloPassivo, 'PASSIVE'),
    ...partiesOf(detail.outrosParticipantes ?? detail.terceiros, 'THIRD'),
  ];
  const items = detail.itensProcesso ?? detail.movimentos;
  if (!Array.isArray(items)) throw new PublicCourtError('INVALID_RESPONSE');
  const occurrences = new Map<string, number>();
  const movements: PublicMovement[] = [];
  let unreadable = 0;
  for (const item of items) {
    if (!record(item)) throw new PublicCourtError('INVALID_RESPONSE');
    // Peças (itens com documento) ficam fora; itens não públicos ou sigilosos, omitidos.
    if (
      item.documento === true ||
      item.publico === false ||
      item.documentoSigiloso === true ||
      item.sigiloso === true
    )
      continue;
    const at = publicCourtDate(item.data ?? item.dataHora, deps.court);
    const description = text(item.titulo ?? item.descricao);
    if (!at || !description) {
      unreadable++;
      continue;
    }
    // O movimento não traz id estável: chave pela data e o resumo do título, como no PJe dos TJs.
    const base = `${at}:${createHash('sha256').update(description).digest('hex').slice(0, 16)}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    movements.push({
      key: `${deps.court}:PJE:${base}${occurrence > 1 ? `:${occurrence}` : ''}`,
      at,
      description: description.slice(0, 10000),
      sequence: null,
      detail: null,
    });
  }
  movements.sort((a, b) => b.at.localeCompare(a.at));
  const partialReason = unreadableReason(movements.length, unreadable);
  const subjects = Array.isArray(detail.assuntos)
    ? detail.assuntos
        .flatMap((item) => {
          if (!record(item)) return [];
          const name = text(item.descricao ?? item.nome);
          return name
            ? [
                {
                  name: name.slice(0, 300),
                  path: [],
                  main: item.principal === true,
                  code:
                    typeof item.codigo === 'number' && Number.isSafeInteger(item.codigo) ? item.codigo : null,
                },
              ]
            : [];
        })
        .sort((a, b) => Number(b.main) - Number(a.main))
    : [];
  return {
    court: deps.court,
    system: 'PJE',
    number: formatCnjNumber(digits),
    digits,
    filedAt: publicCourtDate(detail.distribuidoEm ?? detail.autuadoEm ?? detail.dataDistribuicao, deps.court),
    status: text(detail.situacao ?? detail.status),
    division: record(detail.orgaoJulgador)
      ? text(detail.orgaoJulgador.descricao ?? detail.orgaoJulgador.nome)
      : text(detail.orgaoJulgador),
    judge: judgeOf(detail),
    classe: classe.name.slice(0, 300),
    classCode: classe.code,
    subjects,
    parties,
    claimAmount: amountOf(detail.valorDaCausa ?? detail.valorCausa),
    movements,
    movementsComplete: !partialReason && detail.hasNext !== true && detail.truncado !== true,
    partialReason,
  };
}

/** JSON da API; HTML (página de desafio não reconhecida ou erro do portal) não é lido. */
function json(page: PageResponse): unknown {
  if (!page.text.trim()) return null;
  if (page.contentType && !/json/i.test(page.contentType)) throw new PublicCourtError('INVALID_RESPONSE');
  try {
    return JSON.parse(page.text) as unknown;
  } catch {
    throw new PublicCourtError('INVALID_RESPONSE');
  }
}

/** JSON do detalhe; um 4xx com corpo que não é JSON vira `null` (a resposta recusada). */
function detailJson(page: PageResponse): unknown {
  try {
    return json(page);
  } catch (error) {
    if (page.status < 400) throw error;
    return null;
  }
}

/**
 * Instância pelo cabeçalho `X-Grau-Instancia`, como o frontend oficial: 1 no 1º grau, 2 no perfil de
 * 2º grau dos regionais e 3 no TST (o PJe do TST, na mesma API, 21/10/2026).
 */
export function pjeJtInstance(grade: PublicCourtDef['grade']): '1' | '2' | '3' {
  return grade === 'SUP' ? '3' : grade === 'G2' ? '2' : '1';
}

/** Uma consulta pelo número na API pública do PJe-JT (regional ou TST). */
export async function runPjeJt(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  const api = def.baseUrl.replace(/\/+$/, '');
  const number = formatCnjNumber(digits);
  const session = new CourtSession(api, { fetch: deps.fetch, signal: deps.signal });
  // A mesma API e o mesmo número nas instâncias; o detalhe e o CAPTCHA seguem a instância.
  const instance = pjeJtInstance(def.grade);
  const headers = {
    Accept: 'application/json, text/plain, */*',
    'X-Grau-Instancia': instance,
    Referer: `${def.portalUrl.replace(/\/+$/, '')}/detalhe-processo/${number}/${instance}`,
  };

  // 1. Dados básicos (sem CAPTCHA): inexistente e sigiloso terminam aqui, sem custo.
  const basic = await session.get(`${api}/processos/dadosbasicos/${number}`, headers, {
    notFoundOn404: true,
  });
  if (basic.status === 204) throw new PublicCourtError('NOT_FOUND');
  const list = json(basic);
  // "Não encontrado" é o 204 (ou a lista vazia); corpo em branco com 200 é falha da API.
  if (list === null) throw new PublicCourtError('INVALID_RESPONSE');
  const items = Array.isArray(list) ? list : [list];
  const item = items.find((entry): entry is Json => record(entry) && digitsOf(entry.numero) === digits);
  if (!item) {
    if (items.length === 0) throw new PublicCourtError('NOT_FOUND');
    throw new PublicCourtError('INVALID_RESPONSE');
  }
  if (item.segredoJustica === true) throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
  const id =
    typeof item.id === 'number' || (typeof item.id === 'string' && /^\d+$/.test(item.id))
      ? String(item.id)
      : null;
  if (!id) throw new PublicCourtError('INVALID_RESPONSE');

  // 2a. Token reaproveitado (D2): o detalhe sem desafio; recusado, a API devolve o próprio desafio.
  let offered: unknown = null;
  const reusable =
    deps.config.captchaAuto && deps.config.captchaTokenReuse
      ? takeCaptchaToken(deps.court, deps.config.captchaTokenMaxUses)
      : null;
  if (reusable) {
    const reuseUrl = new URL(`${api}/processos/${id}`);
    reuseUrl.searchParams.set('tokenCaptcha', reusable);
    const page = await session.get(reuseUrl, headers, { clientErrors: true });
    const detail = detailJson(page);
    const message = record(detail) ? apiMessage(detail) : null;
    if (
      record(detail) &&
      !isChallenge(detail) &&
      (page.status < 400 ? message !== 'CAPTCHA' : message === 'SEALED')
    ) {
      captchaTokenAccepted(deps.court);
      storeCaptchaToken(deps.court, page.headers?.get('captchatoken'));
      deps.trace.captcha = 'REUSED';
      return parsePjeJtDetail(detail, digits, deps);
    }
    captchaTokenRefused(deps.court, reusable);
    if (isChallenge(detail)) offered = detail;
  }

  // 2b. Desafio de imagem, resolvido pelo solver (sem solver: CAPTCHA_REQUIRED e fallback).
  let challenge = offered;
  if (!challenge) {
    const captchaUrl = new URL(`${api}/captcha`);
    captchaUrl.searchParams.set('idProcesso', id);
    challenge = json(await session.get(captchaUrl, headers));
  }
  if (
    !record(challenge) ||
    typeof challenge.imagem !== 'string' ||
    typeof challenge.tokenDesafio !== 'string'
  )
    throw new PublicCourtError('INVALID_RESPONSE');
  const image = challenge.imagem.replace(/^data:image\/[a-z]+;base64,/i, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(image)) throw new PublicCourtError('INVALID_RESPONSE');
  const solution = await solveChallenge(
    deps,
    { kind: 'IMAGE', image, mime: 'image/jpeg', hint: PJE_JT_CAPTCHA_HINT },
    `${def.portalUrl}`,
  );

  // 3. Detalhe com a resposta; um novo desafio, 4xx ou a mensagem do CAPTCHA é a resposta recusada.
  const detailUrl = new URL(`${api}/processos/${id}`);
  detailUrl.searchParams.set('tokenDesafio', challenge.tokenDesafio);
  detailUrl.searchParams.set('resposta', solution.value);
  const page = await session.get(detailUrl, headers, { clientErrors: true });
  const detail = detailJson(page);
  const refused =
    page.status >= 400
      ? !(record(detail) && apiMessage(detail) === 'SEALED')
      : isChallenge(detail) || (record(detail) && apiMessage(detail) === 'CAPTCHA');
  if (refused) {
    await deps.solver?.rejected(solution).catch(() => undefined);
    deps.trace.captcha = 'FAILED';
    throw new PublicCourtError('CAPTCHA_FAILED', 'O tribunal recusou a resposta do CAPTCHA.');
  }
  deps.trace.captcha = 'SOLVED';
  void deps.solver?.accepted(solution).catch(() => undefined);
  if (deps.config.captchaTokenReuse) storeCaptchaToken(deps.court, page.headers?.get('captchatoken'));
  return parsePjeJtDetail(detail, digits, deps);
}
