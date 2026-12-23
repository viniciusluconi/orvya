import { createHash } from 'node:crypto';
import { formatCnjNumber } from '../../lib/cnj';
import type { ConnectorDeps } from './connectors';
import { PUBLIC_COURT_DEFS } from './courts';
import { publicCourtDate } from './dates';
import { elementById, htmlText } from './html';
import { CourtSession } from './session';
import { PublicCourtError, unreadableReason, type PublicMovement, type PublicParty, type PublicProcess } from './types';

/**
 * Consulta processual do STJ (`processo.stj.jus.br/processo/pesquisa`, observada em 21/10/2026), pelo
 * número único (NUP), sem CAPTCHA nem conta: o 2Captcha não é usado aqui. Um pedido por consulta:
 *
 * `GET ?tipoPesquisa=tipoPesquisaNumeroUnico&numeroUnico=<20 dígitos>&aplicacao=processos.ea` abre o
 * detalhe do processo quando o número tem um registro no STJ (a ação originária, 3.00.0000, ou o
 * recurso com o número da origem: REsp, AREsp, HC); "Nenhum registro encontrado!" é "não
 * encontrado". Qualquer outra página (uma lista de registros, por exemplo) é `INVALID_RESPONSE`, nunca
 * um falso "não encontrado".
 *
 * Do detalhe (`idDivDetalhes`): a classe (rótulo "PROCESSO"), as partes e os advogados com a OAB, a
 * autuação, o relator e o órgão julgador, os assuntos (o principal com o caminho acima dele); das
 * fases (`idDivFases`), os andamentos, sem o código da fase no CNJ e sem o resumo em linguagem
 * simples. Decisões, petições e pautas não são lidas. A página é ISO-8859-1 (a sessão decodifica).
 */

/** Rótulos dos polos no detalhe; os demais (interessado, assistente) ficam como terceiros. */
const ACTIVE =
  /^(?:RECORRENTE|AGRAVANTE|IMPETRANTE|PACIENTE|EMBARGANTE|REQUERENTE|AUTORA?|SUSCITANTE|RECLAMANTE|EXEQUENTE|IMPUGNANTE|EXCIPIENTE)S?$/;
const PASSIVE =
  /^(?:RECORRID[OA]|AGRAVAD[OA]|IMPETRAD[OA]|EMBARGAD[OA]|REQUERID[OA]|R[ÉE]U?|SUSCITAD[OA]|RECLAMAD[OA]|EXECUTAD[OA]|IMPUGNAD[OA]|EXCEPT[OA])S?$/;
const LAWYER = /^(?:ADVOGAD[OA]S?|PROCURADOR(?:A|ES|AS)?|DEFENSOR(?:A|ES|AS)?)(?:\(ES\)|\(AS\)|\(S\))?$/;

/** `class="…"` que contém a classe (a fase com documento traz também `clssSpanFaseTextoComLink`). */
const hasClass = (name: string) => `class=["'](?:[^"']*\\s)?${name}(?:\\s[^"']*)?["']`;

/** Sem comentários HTML: o portal deixa uma versão antiga de cada link comentada ao lado da atual. */
function withoutComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, ' ');
}

/** Linhas "RÓTULO: texto" do detalhe, na ordem da página. */
function detailRows(html: string): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const pattern =
    /<span\b[^>]*class=["']classSpanDetalhesLabel["'][^>]*>([\s\S]*?)<\/span>\s*<span\b[^>]*class=["']classSpanDetalhesTexto["'][^>]*>([\s\S]*?)<\/div>/gi;
  for (const match of html.matchAll(pattern)) {
    const label = htmlText(match[1]).replace(/:\s*$/, '').trim().toLocaleUpperCase('pt-BR');
    const value = htmlText(match[2]);
    if (label) rows.push({ label, value });
  }
  return rows;
}

/** "CARLOS ALBERTO BECKER - RS078962" → nome e inscrição. */
function lawyerOf(value: string): { name: string; oab: string | null } {
  const match = /^(.*?)\s+-\s+([A-Z]{2}\d{3,8}[A-Z]?)$/.exec(value);
  return match
    ? { name: match[1].slice(0, 300), oab: match[2].slice(0, 40) }
    : { name: value.slice(0, 300), oab: null };
}

function partiesOf(rows: { label: string; value: string }[]): PublicParty[] {
  const parties: PublicParty[] = [];
  for (const { label, value } of rows) {
    if (!value) continue;
    if (LAWYER.test(label)) {
      parties.at(-1)?.lawyers.push(lawyerOf(value));
      continue;
    }
    const pole: PublicParty['pole'] = ACTIVE.test(label)
      ? 'ACTIVE'
      : PASSIVE.test(label)
        ? 'PASSIVE'
        : 'THIRD';
    parties.push({
      name: value.slice(0, 300),
      pole,
      role: label.slice(0, 80),
      kind: null,
      document: null,
      documentPrefix: null,
      lawyers: [],
    });
  }
  return parties;
}

/** Assuntos: o principal (`clsProcessoDetalheAssuntosItemPrincipal`) com os níveis acima, do mais específico. */
function subjectsOf(html: string): PublicProcess['subjects'] {
  const block = elementById(html, 'idProcessoDetalheAssuntos');
  if (!block) return [];
  const items = [
    ...block.matchAll(
      /<span\b[^>]*class=["'](clsProcessoDetalheAssuntosItem(?:Principal)?)["'][^>]*>([\s\S]*?)<\/span>/gi,
    ),
  ]
    .map((match) => ({
      main: match[1].endsWith('Principal'),
      name: htmlText(match[2])
        .replace(/[,.;]\s*$/, '')
        .trim(),
    }))
    .filter((item) => item.name);
  const main = items.findIndex((item) => item.main);
  if (main < 0)
    return items.length
      ? [
          {
            name: items.at(-1)!.name.slice(0, 300),
            path: items
              .slice(0, -1)
              .map((item) => item.name)
              .reverse(),
            main: true,
          },
        ]
      : [];
  return [
    {
      name: items[main].name.slice(0, 300),
      path: items
        .slice(0, main)
        .map((item) => item.name)
        .reverse(),
      main: true,
    },
  ];
}

/** Fases → andamentos, do mais recente para o mais antigo (a página já vem nessa ordem). */
function movementsOf(
  html: string,
  deps: Pick<ConnectorDeps, 'court'>,
): { movements: PublicMovement[]; partialReason: string | null } {
  const fases = elementById(html, 'idDivFases');
  if (fases === null) throw new PublicCourtError('INVALID_RESPONSE');
  const occurrences = new Map<string, number>();
  const movements: PublicMovement[] = [];
  let unreadable = 0;
  for (const line of fases
    .split(new RegExp(`<div\\b[^>]*${hasClass('classDivFaseLinha')}[^>]*>`, 'i'))
    .slice(1)) {
    const day = new RegExp(`${hasClass('classSpanFaseData')}[^>]*>([^<]*)<`, 'i').exec(line)?.[1]?.trim();
    const hour = new RegExp(`${hasClass('classSpanFaseHora')}[^>]*>([^<]*)<`, 'i').exec(line)?.[1]?.trim();
    const textStart = line.search(new RegExp(hasClass('classSpanFaseTexto'), 'i'));
    if (!day || textStart < 0) {
      unreadable++;
      continue;
    }
    const rest = line.slice(line.indexOf('>', textStart) + 1);
    const end = rest.search(new RegExp(`<span\\b[^>]*${hasClass('classSpanLinguagemSimples')}`, 'i'));
    const description = htmlText(
      (end >= 0 ? rest.slice(0, end) : rest).replace(
        new RegExp(
          `<span\\b[^>]*${hasClass('clsFaseCodigoConselhoNacionalJustica')}[^>]*>[\\s\\S]*?<\/span>`,
          'gi',
        ),
        ' ',
      ),
    )
      // "Petição Nº 1096599/2026 - (92)": sem o código, fica o separador solto.
      .replace(/\s+-$/, '');
    const at = publicCourtDate(`${day}${hour ? ` ${hour}` : ''}`, deps.court);
    if (!at || !description) {
      unreadable++;
      continue;
    }
    // A fase não traz id estável na página: chave pela data e o resumo do texto, como no PJe.
    const base = `${at}:${createHash('sha256').update(description).digest('hex').slice(0, 16)}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    movements.push({
      key: `${deps.court}:STJ:${base}${occurrence > 1 ? `:${occurrence}` : ''}`,
      at,
      description: description.slice(0, 10000),
      sequence: null,
      detail: null,
    });
  }
  const partialReason = unreadableReason(movements.length, unreadable);
  // Todo registro tem ao menos a autuação: quadro sem nenhuma fase lida é outro formato.
  if (!movements.length) throw new PublicCourtError('INVALID_RESPONSE');
  return { movements: movements.sort((a, b) => b.at.localeCompare(a.at)), partialReason };
}

/**
 * Página da Consulta processual do STJ → `PublicProcess`. Função pura (testada com fixtures): "Nenhum
 * registro encontrado!" é `NOT_FOUND`; detalhe de outro número ou formato desconhecido,
 * `INVALID_RESPONSE`.
 */
export function parseStjPage(
  page: string,
  digits: string,
  deps: Pick<ConnectorDeps, 'court'>,
): PublicProcess {
  const html = withoutComments(page);
  if (/Nenhum registro encontrado/i.test(html) && !/id=["']idDivDetalhes["']/i.test(html))
    throw new PublicCourtError('NOT_FOUND');
  const details = elementById(html, 'idDivDetalhes');
  if (!details) throw new PublicCourtError('INVALID_RESPONSE');
  const rows = detailRows(details);
  const value = (pattern: RegExp) => rows.find((row) => pattern.test(row.label))?.value || null;
  const unique = (value(/^N[ÚU]MERO [ÚU]NICO$/) ?? '').replace(/\D/g, '');
  if (unique && unique !== digits) throw new PublicCourtError('INVALID_RESPONSE');
  const classe =
    value(/^PROCESSO$/) ??
    htmlText(elementById(html, 'idSpanClasseDescricao') ?? '').replace(/\s+n[ºo°].*$/i, '');
  if (!classe) throw new PublicCourtError('INVALID_RESPONSE');
  const partyBlock = elementById(details, 'idDetalhesPartesAdvogadosProcuradores');
  // Relator: "Min. HUMBERTO MARTINS - TERCEIRA TURMA" → magistrado e órgão julgador.
  const { movements, partialReason } = movementsOf(html, deps);
  const rapporteur = value(/^RELATORA?(?:\(A\))?$/);
  const [judge, division] = rapporteur ? rapporteur.split(/\s+-\s+(?=[^-]+$)/) : [null, null];
  return {
    court: deps.court,
    system: 'STJ',
    number: formatCnjNumber(digits),
    digits,
    filedAt: publicCourtDate(value(/^AUTUA[ÇC][ÃA]O$/), deps.court),
    status: null,
    division: division?.slice(0, 300) ?? null,
    judge: judge?.slice(0, 300) ?? null,
    classe: classe.slice(0, 300),
    classCode: null,
    subjects: subjectsOf(details),
    parties: partyBlock === null ? [] : partiesOf(detailRows(partyBlock)),
    claimAmount: null,
    movements,
    movementsComplete: !partialReason,
    partialReason,
  };
}

/** Uma consulta pelo número na Consulta processual do STJ. */
export async function runStj(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  const base = def.baseUrl.replace(/\/+$/, '');
  const session = new CourtSession(base, { fetch: deps.fetch, signal: deps.signal });
  const url = new URL(`${base}/`);
  url.searchParams.set('tipoPesquisa', 'tipoPesquisaNumeroUnico');
  url.searchParams.set('numeroUnico', digits);
  url.searchParams.set('aplicacao', 'processos.ea');
  const page = await session.get(url, { Referer: def.portalUrl });
  return parseStjPage(page.text, digits, deps);
}
