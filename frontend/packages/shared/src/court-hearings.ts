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
/** Ordem de marcar um ato; o que vem depois dela diz se é uma audiência. */
const ORDER = String.raw`designo|designa-se|designe-se|(?:re)?designando(?:-se)?|designado(?= +o +dia)|redesigno|redesigna-se|remarco|agendo|agende-se|transfiro|transfere-se|transferindo`;
/** Atos com data própria que não são a audiência. */
const OTHER_ACT = String.raw`pericias?|leil(?:ao|oes)|hastas? publicas?|sess(?:ao|oes) (?:(?:virtual|presencial|ordinaria) )?de julgamento|inspec(?:ao|oes)|vistorias?|estudo (?:psicos|s)ocial`;
/** Só palavras de ligação até a audiência ("designo nova audiência", "designo, desde já, o dia"); qualquer outro objeto ("designo perito") é outro ato. */
const ORDER_FILLER = String.raw`(?:[\s:,]|\b(?:as?|os?|e|em|n[ao]|d[aeo]|ao|para|por|como|desde|ja|logo|entao|agora|ora|novamente|nov[ao]|outr[ao]|proxim[ao]|seguinte|respectiv[ao]|primeira|segunda|tal|tanto|fim|ato|solenidade|sessao|realizacao|su?a|seu|mesm[ao]|prosseguimento|continuidade|continuacao|substituicao|dia|data|horario|ser|realizada|virtual|presencial|telepresencial|meio|videoconferencia)\b)*`;
const ORDER_HEARING = new RegExp(
  String.raw`^(?:-(?:as?|se)\b)?${ORDER_FILLER}(?:,[^,;\n]{0,80},${ORDER_FILLER})?(?:$|(?:audiencia|aij|conciliacao|mediacao|instrucao)\b)`,
);
/** "Designada para", sem repetir o nome da audiência. */
const APPOINTED = String.raw`(?:(?:fica|ficando|ficou|foi|sendo|ora|ja) +){0,2}(?:(?:re)?(?:designad|agendad|marcad)|transferid|adiad)as? +(?:para|p\/)`;
/**
 * Ato que marca outra audiência no andamento que cancela uma: a ordem expressa ("designo", "nova audiência"), o
 * particípio antes do nome ("designada audiência"), "… e designada para" e, com menos certeza, o particípio depois do
 * nome ("audiência designada para") ou no início da frase.
 */
const NEW_HEARING = new RegExp(
  String.raw`\b(${ORDER}|(?:nova|outra) (?:audiencia|data))\b|\b((?:designad|agendad|marcad)as? +(?:a +|nova +|outra +)?audiencia)\b|\b(e +${APPOINTED})|\b(?:audiencia|a de)\b(?:(?!audiencia|${OTHER_ACT}| e +${APPOINTED})[^.;\n\d]){0,80}\b(?:designad|agendad|marcad)as? +(?:para|p\/)|[.;,\n] *${APPOINTED}`,
  'g',
);
/** Data de outro ato: "perícia designada para", "decisão do dia". */
const OTHER_ACT_DATE = new RegExp(
  String.raw`\b(?:${OTHER_ACT})\b(?:(?!audiencia|${CANCELED})[^.,;\n\d]){0,60}(?:, *(?:ja +)?(?:designad|agendad|marcad)[ao]s? +[^.,;\n\d]{0,20})?$|\b(?:decisao|despacho|sentenca|peticao|oficio|certidao|portaria|manifestacao|requerimento)\b(?:(?!audiencia)[^.;\n\d]){0,40}\b(?:de|em|[dn]o dia)\s*$`,
);
/** O que está entre a última ordem da frase e a data. */
const LAST_ORDER = new RegExp(
  String.raw`\b(?:${ORDER})\b((?:(?!\b(?:${ORDER}|${CANCELED})\b)(?:[^.;\n]|\.(?=\d)))*)$`,
);
/** Ponto de abreviatura não termina a frase. */
const ABBREVIATION = /\b(arts?|dra?|sra?|exm[ao]|prof|des|fls)\./g;
/** Audiência que vem como objeto do cancelamento: "cancelo a audiência", "cancelamento, por ora, da audiência". */
const CANCEL_OBJECT = String.raw`(?:,[^.;\n]{0,80}?,)? +d?as? +`;
/** "Cancelo a audiência …", "cancelo a audiência … e a de …": o que vem em seguida é o que se cancela. */
const CANCELS_NEXT = new RegExp(
  String.raw`\b(?:${CANCELED})${CANCEL_OBJECT}(?:(?:audiencia|de)\b(?:[^.;\n]|\.(?=\d))* e +d?as? +)?$`,
);
/** "Designo o dia … para a perícia". */
const FOR_OTHER_ACT = new RegExp(
  String.raw`^[^.;\n]{0,60}\bpara\b[^.;\n\d]{0,40}\b(?:${OTHER_ACT}|periciais)\b`,
);
/** Data que o texto dá à audiência, sem outra data ou número no meio. */
const HEARING_DATE = new RegExp(String.raw`(?:\baudiencia|${CANCELED_OTHER})[^.;\n\d]*$`);
/** "Cancelada em", "cancelada no dia": o dia do próprio ato. */
const ACT_DAY = /\b(?:em|no dia)\s*$/;
/** Fato passado sobre a audiência: "A audiência ocorreria no dia…". */
const HEARING_HISTORY =
  /[.;\n](?!\d)[^.;\n]*\baudiencia\b[^.;\n]*\b(?:estava|era|havia|seria|ocorreria|aconteceria|anterior\w*|original\w*)\b/;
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
  /** Data que o texto dá à audiência. */
  hearing: boolean;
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
const KIND_TITLES = ['Audiência de conciliação', 'Audiência de instrução e julgamento', 'Audiência una'];
const hearingKinds = (n: string) => HEARING_KINDS.filter((kind) => kind.test(n));
/** Nome da audiência com o tipo: "audiência de conciliação", "a de instrução"; "aguarde-se a instrução" não é uma audiência. */
const HEARING_NAME = new RegExp(
  String.raw`\b(?:audiencia|sessao|a +de|nova|data|${ORDER})\b(?:,? +(?:de|d?[ao]|e|para|nova|data|presencial|virtual|telepresencial|hibrida|inicial|preliminar|tentativa|conciliacao|mediacao|instrucao|julgamento|una)\b)+`,
  'g',
);
const namedKinds = (n: string) => hearingKinds((n.match(HEARING_NAME) ?? []).join('\n'));
const disjoint = (a: RegExp[], b: RegExp[]) =>
  a.length > 0 && b.length > 0 && !a.some((kind) => b.includes(kind));

/** Fim da frase; o ponto antes de um algarismo é de data ou horário. */
const phraseEnd = (n: string, from: number) => {
  const size = n.slice(from).search(/[.;\n](?!\d)/);
  return size < 0 ? n.length : from + size;
};

/**
 * Audiência que o andamento marca além da que cancela. `text` é o trecho da nova e `rest`, o da cancelada; sem data
 * ("designo nova audiência em data oportuna"), só `rest` volta e o andamento continua um cancelamento.
 */
function findNewHearing(n: string, dates: DateCandidate[]) {
  // Cancelamentos de audiência: "cancelada a perícia" não conta.
  const cancels = [...n.matchAll(new RegExp(`\\b(?:${CANCELED})\\b`, 'g'))]
    .map((match) => ({ index: match.index, end: match.index + match[0].length }))
    .filter(({ end }) => !new RegExp(`^${CANCEL_OBJECT}(?:${OTHER_ACT})\\b`).test(n.slice(end, end + 160)));
  // A data da cancelada é a que o texto liga à audiência; "cancelada em" e "no dia" datam o próprio ato.
  const linked = dates.filter((date) => {
    const before = n.slice(Math.max(0, date.index - 120), date.index);
    return (
      !date.kept &&
      date.score > -30 &&
      (date.strong || !ACT_DAY.test(before)) &&
      (date.score >= 10 || new RegExp(`(?:audiencia|${CANCELED_OTHER})[^.;\\n]*$`).test(before))
    );
  });
  /** Audiência alcançada pelo cancelamento que vem depois do ato: a própria ('SELF'), salvo se o texto aponta outra. */
  const canceledAfter = (start: number, chosen: DateCandidate, order: boolean) => {
    const cancel = cancels.find(({ index }) => index > chosen.index);
    if (!cancel) return null;
    const object = new RegExp(`^${CANCEL_OBJECT}(?:audiencia|de|d[ao]|anterior|outra|sessao)\\b`).test(
      n.slice(cancel.end, cancel.end + 160),
    );
    const subject = [
      ...n.slice(chosen.end, cancel.index).matchAll(/\baudiencia\b|\ba +(?:de|d[ao]|anterior)\b/g),
    ].at(-1);
    if (!object && !subject) return 'SELF';
    const from = object ? cancel.index : chosen.end + subject!.index;
    const to = object ? phraseEnd(n, cancel.end) : cancel.index;
    const canceled = n.slice(from, to);
    return (order && object) ||
      /\banterior\b/.test(canceled) ||
      disjoint(namedKinds(canceled), namedKinds(n.slice(start, chosen.index))) ||
      linked.some((date) => date.index >= from && date.index < to && date.date !== chosen.date)
      ? 'OTHER'
      : 'SELF';
  };
  let undated: string | null = null;
  for (const act of n.matchAll(NEW_HEARING)) {
    const start = act.index;
    const after = start + act[0].length;
    // "Designo perito", "nova data para a perícia": outro ato.
    if (act[1]) {
      const chosenAt = dates.find((date) => date.index >= after)?.index ?? n.length;
      const object = n.slice(after, Math.min(chosenAt, phraseEnd(n, after)));
      if (
        /^(?:nova|outra)/.test(act[1])
          ? new RegExp(`^ +(?:para|d[ae])\\b[^,]{0,30}\\b(?:${OTHER_ACT})\\b`).test(object)
          : !ORDER_HEARING.test(object)
      )
        continue;
    }
    // "Cancelo a audiência designada para": o particípio só descreve a cancelada.
    const named = start + (act[0].startsWith('a ') ? 2 : 0);
    if (
      /^(?:(?:nova |outra )?(?:audiencia|data)|a de)\b(?!.*\b(?:fica|foi)\b)/.test(act[0]) &&
      CANCELS_NEXT.test(n.slice(Math.max(0, named - 200), named))
    )
      continue;
    // O trecho da nova termina na frase do cancelamento seguinte.
    const next = cancels.find(({ index }) => index >= after)?.index ?? n.length;
    const phrases = next < n.length ? [...n.slice(start, next).matchAll(/[.;\n](?!\d)/g)] : [];
    const end = phrases.length ? start + phrases[phrases.length - 1].index : next;
    const text = n.slice(start, end);
    const rest = `${n.slice(0, start)} ${n.slice(end)}`;
    const chosen = bestDate(
      dates.filter(
        (date) =>
          date.index >= start &&
          date.index < end &&
          !date.kept &&
          // "Será designada nova data. A audiência ocorreria no dia…": a data é a da cancelada.
          !HEARING_HISTORY.test(n.slice(after, date.index)),
      ),
    );
    if (!chosen) {
      if (act[1]) undated ??= rest;
      continue;
    }
    const canceled = canceledAfter(start, chosen, !!act[1]);
    if (canceled === 'SELF') continue;
    const previous = linked
      .filter((date) => date.index < start || date.index >= end)
      .sort((a, b) => b.score - a.score || a.index - b.index)[0];
    const other = disjoint(namedKinds(text), namedKinds(rest));
    // Sem ordem expressa, "designada" pode ser só a história da audiência cancelada.
    const certain =
      act[1] ||
      !cancels.length ||
      canceled === 'OTHER' ||
      ((act[2] || act[3]) && cancels.some(({ index }) => index < start));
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
  const n = normalize(text.split(/\n\s*Movimentado por:/i)[0])
    .replace(ABBREVIATION, '$1 ')
    .replace(NEGATED, (part) => ' '.repeat(part.length));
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

  const ownText = n.replace(REFERENCE, (part) => ' '.repeat(part.length));
  const cancels = !!ownEvent && near(ownText, CANCELED);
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
    if (cancels) {
      const phrase = ownText.slice(Math.max(0, match.index - 200), match.index);
      const object = phrase.match(LAST_ORDER)?.[1];
      if (
        OTHER_ACT_DATE.test(phrase) ||
        (object !== undefined &&
          (!ORDER_HEARING.test(object) ||
            (!object.includes('audiencia') && FOR_OTHER_ACT.test(ownText.slice(end, end + 120)))))
      )
        score -= 100;
    }
    dates.push({
      date,
      index: match.index,
      end,
      score,
      strong,
      rule: context?.rule ?? (timed ? 'HORARIO' : 'SEM_CONTEXTO'),
      moved: mainEvent === 'RESCHEDULED' && RESCHEDULED_FOR.test(before),
      hearing: HEARING_DATE.test(before) && (strong || !ACT_DAY.test(before)),
      kept: KEPT_BEFORE.test(before) || KEPT_AFTER.test(n.slice(end, end + 90)),
    });
  }
  const renewed = cancels
    ? findNewHearing(
        ownText,
        dates.filter((date) => !inReference(date.index)),
      )
    : null;
  const event = !renewed?.chosen ? mainEvent : renewed.replaces ? 'RESCHEDULED' : 'SCHEDULED';
  const eligible = event === 'CANCELED' ? dates.filter((date) => !date.kept) : dates;
  // No cancelamento, a data da própria audiência vale mais que outra citada no texto.
  const chosen =
    renewed?.chosen ??
    (event === 'CANCELED' ? bestDate(eligible.filter((date) => date.hearing)) : undefined) ??
    bestDate(eligible);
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
  // O tipo que acompanha o nome da audiência vale mais que uma menção solta no texto.
  const kinds =
    [namedKinds(own), renewed?.chosen ? namedKinds(renewed.rest) : [], hearingKinds(own)].find(
      (found) => found.length,
    ) ?? (renewed?.chosen ? hearingKinds(renewed.rest) : []);
  const title = kinds.length ? KIND_TITLES[HEARING_KINDS.indexOf(kinds[0])] : 'Audiência';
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
