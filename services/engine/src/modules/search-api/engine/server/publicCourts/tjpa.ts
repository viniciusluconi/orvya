import { formatCnjNumber } from '../../lib/cnj';
import { CourtSession } from './session';
import {
  PUBLIC_SEALED_MESSAGE,
  PublicCourtError,
  unreadableReason,
  type PublicMovement,
  type PublicParty,
  type PublicProcess,
} from './types';
import { PUBLIC_COURT_DEFS, type PublicGrade } from './courts';
import type { ConnectorDeps } from './connectors';
import { publicCourtDate } from './dates';
import { decodeEntities } from './html';
import { poleOfRole } from './parsers';

/**
 * TJPA (8.14), levantamento de 17/10/2026 a partir do servidor da produção:
 * - a consulta unificada nova (`consulta-processual-unificada-prd.tjpa.jus.br`, a SPA que a página
 *   do tribunal abre num iframe) responde "Bloqueio da Política de WAF – ACESSO BLOQUEADO" ao IP do
 *   servidor;
 * - a consulta antiga (`consultas.tjpa.jus.br/consultaunificada`, Struts) ainda mostra o SimpleCaptcha
 *   de 5 caracteres, mas o `resultado.action` recusa qualquer código da imagem com "hCaptha inválido!"
 *   (lido em `msg.action`): o servidor passou a conferir um hCaptcha que a página não traz;
 * - a consulta pública do PJe do TJPA (`pje.tjpa.jus.br/pje` e `/pje-2g`) redireciona à consulta
 *   unificada.
 *
 * O leitor usa o Web Service público de consulta processual do TJPA, divulgado na própria consulta
 * unificada ("Web Service", `cadastroWs.action`): SOAP 1.1 em
 * `consultas.tjpa.jus.br/WSConsultaProcessualTJ/ConsultaProcessualService`, sem conta e sem CAPTCHA,
 * operação `dadosProcessoCNJ` (número CNJ com a máscara e `tipoConsulta`). Ele traz os processos dos
 * sistemas SAP do tribunal (SAP 1º grau, Juizados, Justiça Militar, SAP 2º grau e turmas recursais),
 * que a consulta antiga também mostrava. Os processos do PJe (a maior parte do acervo e todos os
 * novos) não estão nele: a resposta é a falha "Index: 0, Size: 0", lida como "não encontrado", e a
 * busca passa ao JUS.BR (`service.ts`). Respostas observadas:
 * - processo da instância: `return` com a capa, `partes` (nome, papel e `representantes`, sem CPF/CNPJ),
 *   `documentos`, `movimentos` (`cddocumento` + `nrseqmovimento`, `detpmovimento`, `cdtpmovimento`,
 *   o documento lançado em `cddocumentofilho` e a remessa em `tramitacaoMovimento`) e
 *   `status/resultado` "SUCESSO";
 * - processo de outra instância: "Processo não pertence à instância pesquisada." (o 1º grau tenta
 *   também os Juizados e a Justiça Militar, que no CNJ são do 1º grau);
 * - número fora do SAP: "Não foi possível processar a informação: Index: 0, Size: 0".
 * Número em mais de uma instância pode voltar como `documentoLista` (segundo a página do Web Service;
 * não observado): o documento mais recente é aberto por `dadosProcessoListaDocumento`.
 */

const NAMESPACE = 'http://servicews.processo.consulta.portal.tjpa.jus.br/';

type TipoConsulta =
  'PRIMEIRO_GRAU' | 'JUIZADOS_ESPECIAIS' | 'JUSTICA_MILITAR' | 'SEGUNDO_GRAU' | 'TURMAS_RECURSAIS';
/** Tipos de consulta de cada instância, na ordem de tentativa. */
const CONSULTAS: Record<PublicGrade, TipoConsulta[]> = {
  G1: ['PRIMEIRO_GRAU', 'JUIZADOS_ESPECIAIS', 'JUSTICA_MILITAR'],
  G2: ['SEGUNDO_GRAU'],
  TR: ['TURMAS_RECURSAIS'],
  SUP: [],
};

/** Envelope SOAP da operação (elementos dos parâmetros sem namespace, como no WSDL). */
export function tjpaEnvelope(operation: string, fields: [string, string][]): string {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const body = fields.map(([name, value]) => `<${name}>${escape(value)}</${name}>`).join('');
  return (
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="${NAMESPACE}">` +
    `<soapenv:Header/><soapenv:Body><ser:${operation}>${body}</ser:${operation}></soapenv:Body></soapenv:Envelope>`
  );
}

/** Blocos `<tag>…</tag>` (os do Web Service não se aninham com o mesmo nome). */
function blocks(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((match) => match[1]);
}

/** Texto do primeiro `<tag>` direto do bloco, sem espaços nas pontas (o SAP completa com espaços). */
function field(xml: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml);
  const value = match ? decodeEntities(match[1]).replace(/\s+/g, ' ').trim() : '';
  return value || null;
}

/** Bloco sem os filhos indicados (o `nome` da parte não pode ser o do representante). */
function without(xml: string, ...tags: string[]): string {
  return tags.reduce((rest, tag) => rest.replace(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`, 'g'), ''), xml);
}

// Papéis da área criminal e do recurso que a tabela comum não cobre (o "AUTOR DO FATO" é o
// investigado, não o autor da ação).
const PASSIVE_CRIMINAL =
  /^(AUTOR DO FATO|INDICIADO|ACUSADO|DENUNCIADO|REU PRESO|SENTENCIADO|APENADO|RECORRIDO|RECORRIDA)\b/;
const ACTIVE_APPEAL = /^(RECORRENTE|ASSISTENTE DE ACUSACAO)\b/;

function tjpaPole(role: string | null): PublicParty['pole'] {
  const key = (role ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
  if (PASSIVE_CRIMINAL.test(key)) return 'PASSIVE';
  if (ACTIVE_APPEAL.test(key)) return 'ACTIVE';
  return poleOfRole(role, 'THIRD');
}

export type TjpaAnswer =
  | { kind: 'PROCESS'; process: PublicProcess }
  /** O número existe noutra instância do SAP. */
  | { kind: 'OTHER_INSTANCE' }
  /** O número não está no SAP (processo do PJe ou inexistente). */
  | { kind: 'ABSENT' }
  /** Número em mais de uma instância: o documento a abrir. */
  | { kind: 'DOCUMENT'; document: string };

/** Resposta de `dadosProcessoCNJ` ou de `dadosProcessoListaDocumento`. */
export function parseTjpaResponse(xml: string, digits: string): TjpaAnswer {
  const response =
    /<(?:\w+:)?(?:dadosProcessoCNJ|dadosProcessoListaDocumento)Response\b[^>]*>([\s\S]*?)<\/(?:\w+:)?(?:dadosProcessoCNJ|dadosProcessoListaDocumento)Response>/.exec(
      xml,
    )?.[1];
  const value = response ? blocks(response, 'return')[0] : undefined;
  if (value === undefined)
    throw new PublicCourtError('INVALID_RESPONSE', 'O Web Service do TJPA mudou de formato.');
  const status = blocks(value, 'status').at(-1) ?? '';
  const result = field(status, 'resultado');
  const message = field(status, 'mensagem') ?? '';
  if (result === 'FALHA') {
    if (/Index:\s*0,\s*Size:\s*0/i.test(message)) return { kind: 'ABSENT' };
    if (/n[aã]o pertence [aà] inst[aâ]ncia/i.test(message)) return { kind: 'OTHER_INSTANCE' };
    if (/segredo/i.test(message)) throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
    throw new PublicCourtError('INVALID_RESPONSE', 'O Web Service do TJPA não processou a consulta.');
  }
  if (result !== 'SUCESSO')
    throw new PublicCourtError('INVALID_RESPONSE', 'O Web Service do TJPA mudou de formato.');
  const head = without(
    value,
    'partes',
    'documentos',
    'movimentos',
    'movimentos2g',
    'audiencias',
    'custas',
    'assuntos',
    'documentoLista',
    'processoTJPALista',
    'status',
  );
  if (!field(head, 'classe')) {
    // Número em mais de uma instância: o documento mais recente (o código começa pelo ano).
    const documents = blocks(value, 'documentoLista')
      .map((item) => field(item, 'cdDocumento'))
      .filter((item): item is string => !!item && /^\d+$/.test(item));
    const document = documents.sort((a, b) => b.length - a.length || (a < b ? 1 : a > b ? -1 : 0))[0];
    if (document) return { kind: 'DOCUMENT', document };
    throw new PublicCourtError('INVALID_RESPONSE', 'O Web Service do TJPA mudou de formato.');
  }
  if ((field(head, 'numeroCNJ') ?? '').replace(/\D/g, '') !== digits)
    throw new PublicCourtError('INVALID_RESPONSE');
  if (field(head, 'segredoJustica') === 'S') throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);

  const parties: PublicParty[] = blocks(value, 'partes').flatMap((item) => {
    const own = without(item, 'representantes');
    const name = field(own, 'nome');
    if (!name) return [];
    const role = field(blocks(own, 'tpparticipacao')[0] ?? '', 'detpparticipacao');
    const lawyers = blocks(item, 'representantes').flatMap((representative) => {
      const lawyer = field(without(representative, 'tpparticipacao'), 'nome');
      return lawyer ? [{ name: lawyer, oab: null }] : [];
    });
    return [{ name, pole: tjpaPole(role), kind: null, role, document: null, documentPrefix: null, lawyers }];
  });

  // Documento lançado pelo andamento ("ACÓRDÃO: Não-Provimento"), pelo código.
  const documents = new Map<string, string>();
  for (const item of blocks(value, 'documentos')) {
    const code = field(item, 'cddocumento');
    const label = [field(item, 'tipo'), field(item, 'declasse')].filter(Boolean).join(': ');
    if (code && label) documents.set(code, label);
  }
  const occurrences = new Map<string, number>();
  let unreadable = 0;
  const movements: PublicMovement[] = blocks(value, 'movimentos').flatMap((item) => {
    const own = without(item, 'subMovimentoList', 'tramitacaoMovimento');
    const at = publicCourtDate(field(own, 'dataMovimento'), 'TJPA');
    const description = field(own, 'detpmovimento');
    if (!at || !description) {
      unreadable++;
      return [];
    }
    const transfer = blocks(item, 'tramitacaoMovimento')[0];
    const route = transfer ? [field(transfer, 'origem'), field(transfer, 'destino')] : [];
    const child = field(own, 'cddocumentofilho');
    const detail =
      [child ? documents.get(child) : null, route[0] && route[1] ? `${route[0]} → ${route[1]}` : null]
        .filter(Boolean)
        .join('; ') || null;
    const sequence = field(own, 'nrseqmovimento');
    // A sequência é de cada documento do processo (a ação penal recomeça a do inquérito): a chave
    // leva os dois.
    const base = `${field(own, 'cddocumento') ?? '0'}:${sequence ?? at}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    return [
      {
        key: `TJPA:PJE:${base}${occurrence > 1 ? `:${occurrence}` : ''}`.slice(0, 300),
        at,
        description,
        detail,
        sequence: null,
      },
    ];
  });
  const partialReason = unreadableReason(movements.length, unreadable);
  if (!movements.length && blocks(value, 'movimentos2g').length)
    throw new PublicCourtError('INVALID_RESPONSE', 'Os andamentos do TJPA vieram num formato não reconhecido.');
  movements.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const subjects = blocks(value, 'assuntos').flatMap((item) => {
    const name = field(item, 'deassunto');
    const code = Number(field(item, 'cdassunto'));
    return name
      ? [
          {
            name,
            path: [],
            main: field(item, 'flprincipal') === 'S',
            code: Number.isSafeInteger(code) && code > 0 ? code : null,
          },
        ]
      : [];
  });
  if (subjects.length && !subjects.some((item) => item.main)) subjects[0].main = true;
  subjects.sort((a, b) => Number(b.main) - Number(a.main));

  const claim = Number(field(head, 'valorCausa'));
  return {
    kind: 'PROCESS',
    process: {
      court: 'TJPA',
      system: 'PJE',
      number: formatCnjNumber(digits),
      digits,
      filedAt: publicCourtDate(field(head, 'dataDistribuicao') ?? field(head, 'dataAutuacao'), 'TJPA'),
      status: field(head, 'situacao'),
      // 1º grau: a vara; 2º grau e turmas: o gabinete do relator.
      division: field(head, 'vara') ?? field(head, 'gabinete'),
      judge: field(head, 'nomeMagistrado'),
      classe: field(head, 'classe'),
      classCode: null,
      subjects,
      parties,
      // O SAP grava 0 quando a causa não tem valor informado.
      claimAmount: Number.isFinite(claim) && claim > 0 ? claim : null,
      movements,
      movementsComplete: !partialReason,
      partialReason,
    },
  };
}

/**
 * Consulta do número no Web Service, nos tipos da instância do perfil (1º grau: o comum, os Juizados
 * e a Justiça Militar). Número fora do SAP ou só noutra instância: "não encontrado" (o JUS.BR completa).
 */
export async function runTjpa(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS.TJPA;
  const session = new CourtSession(def.baseUrl, { fetch: deps.fetch, signal: deps.signal });
  const number = formatCnjNumber(digits);
  for (const tipo of CONSULTAS[def.grade ?? 'G1']) {
    let page = await session.postXml(
      def.baseUrl,
      tjpaEnvelope('dadosProcessoCNJ', [
        ['numeroProcessoCNJ', number],
        ['tipoConsulta', tipo],
      ]),
      { SOAPAction: '""' },
    );
    let answer = parseTjpaResponse(page.text, digits);
    if (answer.kind === 'DOCUMENT') {
      page = await session.postXml(
        def.baseUrl,
        tjpaEnvelope('dadosProcessoListaDocumento', [
          ['numeroProcesso', number],
          ['numeroDocumento', answer.document],
          ['tipoConsulta', tipo],
        ]),
        { SOAPAction: '""' },
      );
      answer = parseTjpaResponse(page.text, digits);
      if (answer.kind === 'DOCUMENT') throw new PublicCourtError('INVALID_RESPONSE');
    }
    if (answer.kind === 'PROCESS') return answer.process;
    if (answer.kind === 'ABSENT') break;
  }
  throw new PublicCourtError('NOT_FOUND');
}
