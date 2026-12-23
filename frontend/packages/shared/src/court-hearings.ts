/** Informações identificadas no título e no complemento de um andamento do tribunal. */
export interface CourtHearingDetection {
  event: 'SCHEDULED' | 'RESCHEDULED' | 'CANCELED';
  title: string;
  date: string | null;
  time: string | null;
  previousDate: string | null;
  previousTime?: string | null;
  modality: 'PRESENCIAL' | 'VIRTUAL' | 'HIBRIDO' | null;
  location: string | null;
  meetingUrl: string | null;
  /**
   * Regra que escolheu a data (`EVENTO/CONTEXTO`, ex.: `SCHEDULED/AGENDADA_PARA`). Agrupa os votos de
   * feedback dos usuários (HearingFeedback, no backend).
   */
  rule: string;
  /** Confiança da extração local (0 a 1), antes do ajuste pelo histórico de feedback. */
  confidence: number;
}

export interface MovementHearingSuggestion extends CourtHearingDetection {
  movementId: string;
  /** Texto do andamento que originou a sugestão, para as observações da atividade. */
  excerpt?: string | null;
  action: 'CREATE' | 'RESCHEDULE' | 'CANCEL';
  activities: { id: string; title: string; startAt: string | null; canApply: boolean }[];
  canApply: boolean;
  /** Voto do usuário atual para esta sugestão (`null` sem voto). */
  feedback?: HearingSuggestionVote | null;
}

export const HEARING_SUGGESTION_VOTES = ['UP', 'DOWN'] as const;
export type HearingSuggestionVote = (typeof HEARING_SUGGESTION_VOTES)[number];

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Mantém as quebras entre título e descrição e decodifica entidades usadas pelos tribunais. */
export function courtMovementText(html: string): string {
  const entities: Record<string, string> = {
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    aacute: 'á',
    agrave: 'à',
    acirc: 'â',
    atilde: 'ã',
    auml: 'ä',
    eacute: 'é',
    egrave: 'è',
    ecirc: 'ê',
    euml: 'ë',
    iacute: 'í',
    icirc: 'î',
    iuml: 'ï',
    oacute: 'ó',
    ograve: 'ò',
    ocirc: 'ô',
    otilde: 'õ',
    ouml: 'ö',
    uacute: 'ú',
    uuml: 'ü',
    ccedil: 'ç',
    ordf: 'ª',
    ordm: 'º',
    deg: '°',
  };
  return html
    .replace(/<br\s*\/?>|<\/(?:p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, entity: string) => {
      if (!entity.startsWith('#')) return entities[entity.toLowerCase()] ?? whole;
      const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/[\t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

const MONTHS = [
  'janeiro',
  'fevereiro',
  'marco',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

function civilDate(day: string, month: string, year: string): string | null {
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const date = new Date(`${iso}T12:00:00Z`);
  return Number(year) >= 2000 &&
    Number(year) <= 2199 &&
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === iso
    ? iso
    : null;
}

/** Contexto que antecede a data e indica que ela é a data agendada da audiência (pontuação maior vence). */
const DATE_CONTEXTS: { rule: string; score: number; pattern: RegExp }[] = [
  // "agendada para", "designada para o dia", "(Agendada para: 03 de junho…)", "designo … para"
  {
    rule: 'AGENDADA_PARA',
    score: 30,
    pattern:
      /(?:(?:agendad|designad|marcad|redesignad|remarcad|reagendad|transferid|adiad)[ao]s?\s*(?:para|p\/)|\b(?:designo|redesigno|remarco|agendo|designa-se|redesigna-se|agende-se|fica designada|fica redesignada)\b[^\d\n]{0,80}\b(?:para|em|no dia|o dia))\s*:?\s*(?:o\s+)?(?:dia\s+)?$/,
  },
  // "AUDIÊNCIA\nAGENDADA\n18/12/2026" e "Audiência designada: 18/12/2026" (nunca "designada(" seguido do registro)
  {
    rule: 'AGENDADA_TITULO',
    score: 20,
    pattern: /(?:agendad|designad|redesignad|remarcad|reagendad)[ao]s?\s*(?::|-|\n)\s*$/,
  },
  {
    rule: 'ROTULO_DATA',
    score: 20,
    pattern:
      /(?:nova data|\bdata(?: d[ae] (?:audiencia|realizacao|sessao))?|data e hora|data\/hora|dia da audiencia)\s*(?::|-)\s*$/,
  },
  {
    rule: 'PARA',
    score: 15,
    pattern: /(?:\bpara\b|nova data|realizacao|realizar(?:-se-a)?|sera realizada)[^\d\n]{0,35}$/,
  },
  { rule: 'DIA', score: 10, pattern: /\b(?:no|do|o|ao|para o)?\s*dia\s*:?\s*$/ },
  { rule: 'EM', score: 5, pattern: /\bem\s*$/ },
];
/** Datas de atos do processo (registro, publicação, intimação, prazo) e não da audiência. */
const NOT_HEARING_DATE =
  /(?:(?:publicacao|disponibilizacao|assinatura|expedicao|intimacao|leitura|ciencia|juntada|registro|protocolo|envio|decurso|prazo|evento|movimentacao|cumprimento)\b[^\d\n]{0,35}|(?:expedid|juntad|publicad|disponibilizad|certificad|registrad|assinad|protocolad|enviad|lavrad|recebid|cumprid|lid|confirmad|decorrid|intimad|cientificad|realizad|ocorrid|encerrad|inserid|cadastrad)[ao]s?\s+em\s*|\bate\b[^\d\n]{0,20})$/;
/** "Ciência da audiência agendada para 18/12/2026": o texto diz que a data é a da audiência, não a da ciência. */
const HEARING_SCHEDULED_FOR =
  /\baudiencia\b[^.;\n\d]{0,80}\b(?:agendad|designad|marcad|redesignad|remarcad|reagendad|transferid|adiad)as?\s*(?:para|p\/)\s*:?\s*(?:o\s+)?(?:dia\s+)?$/;
/** Data para a qual a audiência mudou: na redesignação, vale mais que a data que o texto só relembra. */
const RESCHEDULED_FOR =
  /\b(?:(?:redesignad|remarcad|reagendad|transferid|adiad)[ao]s?\s*(?:para|p\/)|(?:redesigno|redesigna-se|remarco)\b[^\d\n]{0,80}\b(?:para|em|no dia|o dia))\s*:?\s*(?:o\s+)?(?:dia\s+)?$/;

/** Minutos depois do "h"; em "14 horas e 15 horas" o 15 é outra hora. */
const HOURS = String.raw`h(?:oras)?(?:\s*(?:e\s+(?!\d{2}\s*h))?(\d{2})(?:\s*min(?:utos)?)?)?`;
/** Fim de um intervalo: "… às 15h", "… a 14:30", "… e 15h". */
const RANGE_END = String.raw`\s*(?:as|a|ate(?:\s+as)?|e(?:\s+as)?|-|–)\s*\d{1,2}\s*(?::\s*\d{2}|h)`;
/** Intervalo inteiro ("14h às 15h", "14 às 15h"): o horário da audiência é o do início. */
const RANGE = String.raw`\d{1,2}\s*(?::\s*\d{2}|h(?:oras)?(?:\s*(?:e\s+)?\d{2}(?:\s*min(?:utos)?)?)?)?(?:\s*h(?:oras)?)?${RANGE_END}`;
/** Horário que sucede a data ("às 16:30", ", 14h", " 9 horas"); horários com segundos são carimbos de registro. */
const TIME_AFTER = new RegExp(
  String.raw`^\s*(?:[,\-–]\s*)?(?:(?:(?:as|das|a partir das|horario|hora|hs?)\s*:?\s*)?\d{1,2}\s*(?::\s*\d{2}|h)(?!\s*:\s*\d)|(?:(?:as|das|de|entre(?:\s+as)?)\s+)?${RANGE})`,
);
const ANCHORED_TIME = new RegExp(
  String.raw`^\s*(?:[,\-–]\s*)?(?:(?:as|a partir das|horario|hora|hs?)\s*:?\s*)?(\d{1,2})\s*(?::\s*(\d{2})(?::\d{2})?(?:\s*(?:h|horas))?|${HOURS}|(?=${RANGE_END}))\b`,
);
const LOOSE_TIME = new RegExp(
  String.raw`(?:(?:\bas|\bdas|\bhorario(?:\s+(?:de|das))?|\bhora|a partir das)\s*:?\s*|\b(?:de|entre(?:\s+as)?)\s+(?=${RANGE}))(\d{1,2})\s*(?::\s*(\d{2})(?:\s*(?:h|horas))?|${HOURS}|(?=${RANGE_END}))\b(?!\s*:\s*\d)`,
);
const STAMP_AFTER = /^\s*\)?\s*\d{1,2}:\d{2}:\d{2}/;
/** Trecho que só repete outro evento do processo: "Referente ao evento (seq. 50) …", "Referente à Mov. …". */
const REFERENCE = /referente (?:ao|a|a\s+o)\s+(?:evento|mov(?:imentacao|imento)?\.?|seq)[^\n]*/g;
/** Frase que nega o ato, até o fim ou até outro ato ("Deixo de designar audiência de conciliação"), e a hipótese ("sob pena de cancelamento"). */
const NEGATED =
  /\b(?:nao|nao sera|nao foi|deixo de)\s+(?:realizar|designar|redesignar|cancelar|agendar|designada|redesignada|cancelada|agendada)\b(?:(?!\b(?:mas|porem|fica|designo|redesigno|remarco|agendo|cancelo|designa-se|redesigna-se|agende-se|cancela-se)\b)(?:\bart\.|\.(?=\d)|[^.;\n]))*|\b(?:sob pena|em caso|na hipotese) de (?:cancelamento|redesignacao)\b/g;

const RESCHEDULED =
  'redesignad[ao]s?|redesignacao|redesigno|redesigna-se|remarcad[ao]s?|remarcacao|remarco|reagendad[ao]s?|adiad[ao]s?';
const CANCELED =
  'cancelad[ao]s?|cancelamento|cancelo|cancela-se|desmarcad[ao]s?|tornada sem efeito|torno sem efeito';
const SCHEDULED =
  'designad[ao]s?|designacao|designo|designa-se|agendad[ao]s?|agendamento|agendar|agende-se|marcad[ao]s?|sera realizada|realizar-se-a';
/** "Cancelada a audiência redesignada para…": o particípio só descreve a audiência cancelada. */
const CANCELED_RESCHEDULED = new RegExp(
  String.raw`\b((?:${CANCELED}) +a +audiencia(?: +(?:e +julgamento|(?!e\b)[a-z]+)){0,8}? +)(?:redesignad|remarcad|reagendad|adiad)(as?)\b`,
  'g',
);
/** "Cancelada a de conciliação": a audiência cancelada sem repetir o nome. */
const CANCELED_OTHER = String.raw`\b(?:${CANCELED}) +a +(?:de|do|da|anterior)\b`;
/**
 * Ato que marca outra audiência no andamento que cancela uma: a ordem expressa ("designo", "nova audiência"), o
 * particípio antes do nome ("designada audiência") e, com menos certeza, depois dele ("audiência designada para").
 */
const NEW_HEARING =
  /\b(designo|designa-se|designe-se|designando(?:-se)?|agendo|agende-se|(?:nova|outra) (?:audiencia|data))\b|\b((?:designad|agendad|marcad)as? +(?:a +|nova +|outra +)?audiencia)\b|\baudiencia\b(?:(?!audiencia)[^.;\n\d]){0,80}\b(?:designad|agendad|marcad)as? +(?:para|p\/)/g;
/** Audiência que o andamento mantém ao cancelar outra. */
const KEPT_BEFORE = /\b(?:mantida|mantenho) +a +(?:audiencia|de)\b(?:(?!cancel)[^.;\n]){0,100}$/;
const KEPT_AFTER = /^[^.;,\n]{0,60}\b(?:fica|foi|esta|permanece) +mantida\b/;

type DateCandidate = {
  date: string;
  index: number;
  end: number;
  score: number;
  rule: string;
  strong: boolean;
  /** Nova data de uma redesignação ("redesignada para"). */
  moved: boolean;
  kept: boolean;
};

const near = (n: string, signal: string) =>
  new RegExp(`audiencia[^.;]{0,180}\\b(?:${signal})\\b|\\b(?:${signal})\\b[^.;]{0,180}audiencia`).test(n);

function detectEvent(text: string): CourtHearingDetection['event'] | null {
  if (!/\baudiencia\b/.test(text)) return null;
  const n = text.replace(CANCELED_RESCHEDULED, '$1designad$2');
  return near(n, RESCHEDULED)
    ? 'RESCHEDULED'
    : near(n, CANCELED)
      ? 'CANCELED'
      : near(n, SCHEDULED)
        ? 'SCHEDULED'
        : null;
}

/** Sem contexto de agendamento (score < 10) a data é descartada: melhor sugerir sem data do que com a data errada. */
const bestDate = (dates: DateCandidate[]): DateCandidate | undefined =>
  dates
    .filter((date) => date.score >= 10)
    .sort((a, b) => Number(b.moved) - Number(a.moved) || b.score - a.score || a.index - b.index)[0];

const HEARING_KINDS = [/conciliac/, /instruc/, /\buna\b/];
const hearingKinds = (n: string) => HEARING_KINDS.filter((kind) => kind.test(n));

/**
 * Audiência que o andamento marca além da que cancela. `text` é o trecho da nova e `rest`, o da cancelada; sem data
 * ("designo nova audiência em data oportuna"), só `rest` volta e o andamento continua um cancelamento.
 */
function findNewHearing(n: string, dates: DateCandidate[]) {
  const cancels = [...n.matchAll(new RegExp(`\\b(?:${CANCELED})\\b`, 'g'))].map((match) => match.index);
  let undated: string | null = null;
  for (const act of n.matchAll(NEW_HEARING)) {
    const start = act.index;
    // O trecho da nova termina na frase do cancelamento seguinte.
    const next = cancels.find((index) => index > start) ?? n.length;
    const phrases = next < n.length ? [...n.slice(start, next).matchAll(/[.;\n](?!\d)/g)] : [];
    const end = phrases.length ? start + phrases[phrases.length - 1].index : next;
    const text = n.slice(start, end);
    const rest = `${n.slice(0, start)} ${n.slice(end)}`;
    const chosen = bestDate(dates.filter((date) => date.index >= start && date.index < end && !date.kept));
    if (!chosen) {
      if (act[1]) undated ??= rest;
      continue;
    }
    // A data da cancelada é a que o texto liga à audiência; "cancelada em" e "no dia" datam o próprio ato.
    const previous = dates
      .filter((date) => {
        const before = n.slice(Math.max(0, date.index - 120), date.index);
        return (
          (date.index < start || date.index >= end) &&
          !date.kept &&
          date.score > -30 &&
          (date.strong || !/\b(?:em|no dia)\s*$/.test(before)) &&
          (date.score >= 10 || new RegExp(`(?:audiencia|${CANCELED_OTHER})[^.;\\n]*$`).test(before))
        );
      })
      .sort((a, b) => b.score - a.score || a.index - b.index)[0];
    const kinds = hearingKinds(text);
    const oldKinds = hearingKinds(rest);
    const other = kinds.length > 0 && oldKinds.length > 0 && !kinds.some((kind) => oldKinds.includes(kind));
    // Sem ordem expressa, "designada" pode ser só a história da audiência cancelada.
    const certain = act[1] || (act[2] && cancels.some((index) => index < start));
    if (!certain && !other && !(previous && previous.date !== chosen.date)) continue;
    // De outro tipo, a nova não é a cancelada em outra data: alterar aquela na agenda deixaria o título errado.
    const replaces = !other && new RegExp(`\\baudiencia\\b|${CANCELED_OTHER}`).test(rest);
    return { chosen, previous: replaces ? previous : undefined, replaces, start, end, text, rest };
  }
  return undated === null ? null : { chosen: undefined, rest: undated };
}

function readTime(value: string, anchored = false): string | null {
  const match = value.match(anchored ? ANCHORED_TIME : LOOSE_TIME);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? match[3] ?? 0);
  return hour < 24 && minute < 60
    ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    : null;
}

/**
 * Extração local: não completa datas/horários ausentes nem envia o conteúdo a serviços externos.
 * Uma data só vira data da audiência quando o texto a apresenta como agendamento ("agendada para",
 * "Data:", "às 14h"…); datas de registro, publicação, prazo e de eventos referidos são descartadas.
 */
export function detectCourtHearing(contentHtml: string): CourtHearingDetection | null {
  const text = courtMovementText(contentHtml);
  // A frase que nega o ato não diz nada sobre a pauta, mas não anula outro ato do mesmo andamento.
  const n = normalize(text.split(/\n\s*Movimentado por:/i)[0]).replace(NEGATED, (part) =>
    ' '.repeat(part.length),
  );
  if (!/\baudiencia\b/.test(n)) return null;
  // Pedidos e hipóteses não confirmam uma alteração da pauta.
  if (
    /\b(?:requer|requeiro|solicita|solicito|pedido de)\b[^.\n]{0,100}(?:cancel|redesign|agend|design)/.test(
      n,
    ) &&
    !/(?:fica|foi|restou)\s+(?:a\s+audiencia\s+)?(?:cancelada|redesignada|designada|agendada)|\b(?:designo|redesigno|cancelo)\b/.test(
      n,
    )
  )
    return null;
  const references = [...n.matchAll(REFERENCE)].map(
    (match) => [match.index, match.index + match[0].length] as const,
  );
  const inReference = (index: number) => references.some(([start, end]) => index >= start && index < end);
  // O ato precisa estar no próprio andamento; um evento só referido ("Referente ao evento … DESIGNADA(data do
  // registro)") é a repetição de outro andamento e só conta quando traz explicitamente a data agendada.
  const ownEvent = detectEvent(n.replace(REFERENCE, ' '));
  const mainEvent = ownEvent ?? detectEvent(n);
  if (!mainEvent) return null;

  const dates: DateCandidate[] = [];
  const datePattern =
    /\b(\d{1,2})(?:\s*\.?\s*[º°]|o)?[/.\-](\d{1,2})[/.\-](\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})(?:\s*\.?\s*[º°]|o)?\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(\d{4})\b/g;
  for (const match of n.matchAll(datePattern)) {
    const date = match[1]
      ? civilDate(match[1], match[2], match[3])
      : match[4]
        ? civilDate(match[6], match[5], match[4])
        : civilDate(match[7], String(MONTHS.indexOf(match[8]) + 1), match[9]);
    if (!date) continue;
    const end = match.index + match[0].length;
    const before = n.slice(Math.max(0, match.index - 120), match.index);
    const after = n.slice(end, end + 40);
    const context = DATE_CONTEXTS.find((item) => item.pattern.test(before));
    let score = context?.score ?? 0;
    const strong = !!context && context.score >= 20;
    const timed = TIME_AFTER.test(after);
    if (timed) score += 10;
    // "DESIGNADA(03/11/2026 14:19:24)": data e hora com segundos registram quando o ato entrou no sistema.
    if (STAMP_AFTER.test(after) && !strong) score -= 40;
    if (/(?:anterior|original|inicial|antes)[^\d]{0,35}$/.test(before)) score -= 20;
    if (NOT_HEARING_DATE.test(before) && !HEARING_SCHEDULED_FOR.test(before)) score -= 30;
    if (inReference(match.index)) score -= 20;
    dates.push({
      date,
      index: match.index,
      end,
      score,
      strong,
      rule: context?.rule ?? (timed ? 'HORARIO' : 'SEM_CONTEXTO'),
      moved: mainEvent === 'RESCHEDULED' && RESCHEDULED_FOR.test(before),
      kept: KEPT_BEFORE.test(before) || KEPT_AFTER.test(n.slice(end, end + 90)),
    });
  }
  const ownText = n.replace(REFERENCE, (part) => ' '.repeat(part.length));
  const renewed =
    ownEvent && near(ownText, CANCELED)
      ? findNewHearing(
          ownText,
          dates.filter((date) => !inReference(date.index)),
        )
      : null;
  const event = !renewed?.chosen ? mainEvent : renewed.replaces ? 'RESCHEDULED' : 'SCHEDULED';
  const chosen =
    renewed?.chosen ?? bestDate(event === 'CANCELED' ? dates.filter((date) => !date.kept) : dates);
  if (!ownEvent && !chosen?.strong) return null;
  // Tipo e modalidade são os da audiência sugerida, não os da outra citada no andamento.
  const own = renewed?.chosen ? renewed.text : renewed && event === 'CANCELED' ? renewed.rest : n;
  const nextDate = dates.find((date) => chosen && date.index > chosen.index);
  // O horário segue a data escolhida; sem data, só vale um horário apresentado como tal ("às 14h", "horário: 14:00").
  // Sem data, o horário que acompanha uma data descartada (registro, expedição) também é descartado.
  const timeText = chosen
    ? n.slice(chosen.end, Math.min(nextDate?.index ?? n.length, renewed?.end ?? n.length, chosen.end + 140))
    : dates
        .reduce(
          (value, date) =>
            value.slice(0, date.index) +
            ' '.repeat(Math.min(value.length, date.end + 40) - date.index) +
            value.slice(date.end + 40),
          n,
        )
        .replace(REFERENCE, ' ');
  const time = chosen ? (readTime(timeText, true) ?? readTime(timeText)) : readTime(timeText);
  const previous = renewed?.chosen
    ? renewed.previous
    : event === 'RESCHEDULED' && chosen
      ? dates.filter((date) => date.index < chosen.index && date.score > -30).at(-1)
      : undefined;
  const previousText =
    previous && chosen
      ? n.slice(
          previous.end,
          previous.index < chosen.index
            ? renewed?.chosen
              ? Math.min(renewed.start, previous.end + 140)
              : chosen.index
            : previous.end + 140,
        )
      : '';
  const field = (label: string, max: number) =>
    text
      .match(new RegExp(`(?:^|[\\n.;])\\s*(?:${label})\\s*[:\\-]\\s*([^\\n;]+)`, 'i'))?.[1]
      .trim()
      .slice(0, max) ?? null;
  const kinds = renewed?.chosen && !hearingKinds(own).length ? renewed.rest : own;
  const title = /conciliac/.test(kinds)
    ? 'Audiência de conciliação'
    : /instruc/.test(kinds)
      ? 'Audiência de instrução e julgamento'
      : /\buna\b/.test(kinds)
        ? 'Audiência una'
        : 'Audiência';
  const meetingUrl =
    text
      .match(/https?:\/\/[^\s<>"']+/i)?.[0]
      .replace(/[.,;)]+$/, '')
      .slice(0, 2000) ?? null;
  const modality = /hibrid/.test(own)
    ? 'HIBRIDO'
    : /videoconfer|telepresencial|\bvirtual\b|\bremota\b|\bonline\b/.test(own)
      ? 'VIRTUAL'
      : /presencial/.test(own)
        ? 'PRESENCIAL'
        : null;
  const context = !chosen ? 'SEM_DATA' : ownEvent ? chosen.rule : 'REFERENCIA';
  const confidence = !chosen
    ? event === 'CANCELED'
      ? 0.6
      : 0.4
    : Math.min(
        0.95,
        (chosen.score >= 30 ? 0.85 : chosen.score >= 20 ? 0.75 : 0.55) +
          (time ? 0.05 : 0) -
          (ownEvent ? 0 : 0.15),
      );
  return {
    event,
    title,
    date: chosen?.date ?? null,
    time,
    previousDate: previous?.date ?? null,
    previousTime: readTime(previousText, true) ?? readTime(previousText),
    modality,
    meetingUrl,
    location: field('local|endere[çc]o', 300),
    rule: `${event}/${context}`,
    confidence: Math.round(confidence * 100) / 100,
  };
}
