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
  /(?:(?:publicacao|disponibilizacao|assinatura|expedicao|intimacao|leitura|ciencia|juntada|registro|protocolo|envio|decurso|prazo|evento|movimentacao|cumprimento)\b[^\d\n]{0,35}|(?:expedid|juntad|publicad|disponibilizad|certificad|registrad|assinad|protocolad|enviad|lavrad|recebid|cumprid|lid|confirmad|decorrid|intimad|cientificad|ocorrid|encerrad|inserid|cadastrad)[ao]s?\s+em\s*|(?:^|\n|[^a-z\s]\s*|\b(?!sera?\b)[a-z]+\s+)realizad[ao]s?\s+em\s*|\bate\b[^\d\n]{0,20})$/;
/** "Ciência da audiência agendada para 18/12/2026": o texto diz que a data é a da audiência, não a da ciência. */
const HEARING_SCHEDULED_FOR =
  /\baudiencia\b[^.;\n\d]{0,80}\b(?:agendad|designad|marcad|redesignad|remarcad|reagendad|transferid|adiad)as?\s*(?:para|p\/)\s*:?\s*(?:o\s+)?(?:dia\s+)?$/;

/** Data já no formato único ("10/03/2027" e "1º de março de 2027" viram "2027-03-10"). */
const DATE = String.raw`\d{4}-\d{2}-\d{2}`;
/** Dentro da mesma frase. */
const PHRASE = String.raw`(?:[^.;\n]|\.(?=\d))`;
/** Minutos depois do "h"; em "14 horas e 15 horas" o 15 é outra hora. */
const HOURS = String.raw`h(?:oras|s)?(?:\s*(?:e\s+(?!\d{2}\s*h))?(\d{2})(?:\s*min(?:utos)?)?)?`;
/** Fim de um intervalo: "… às 15h", "… a 14:30", "… e 15h". */
const RANGE_END = String.raw`\s*(?:as|a|ate(?:\s+as)?|e(?:\s+as)?|-|–)\s*\d{1,2}\s*(?::\s*\d{2}|h)`;
/** Intervalo inteiro ("14h às 15h", "14 às 15h"): o horário da audiência é o do início. */
const RANGE = String.raw`\d{1,2}\s*(?::\s*\d{2}|h(?:oras|s)?(?:\s*(?:e\s+)?\d{2}(?:\s*min(?:utos)?)?)?)?(?:\s*h(?:oras)?)?${RANGE_END}`;
/** Horário que sucede a data ("às 16:30", ", 14h", " 9 horas"); horários com segundos são carimbos de registro. */
const TIME_AFTER = new RegExp(
  String.raw`^\s*(?:[,\-–]\s*)?(?:(?:(?:as|das|a partir das|horario|hora|hs?)\s*:?\s*)?\d{1,2}\s*(?::\s*\d{2}|h)(?!\s*:\s*\d)|(?:(?:as|das|de|entre(?:\s+as)?)\s+)?${RANGE})`,
);
const ANCHORED_TIME = new RegExp(
  String.raw`^\s*(?:[,\-–]\s*)?(?:(?:as|a partir das|horario|hora|hs?)\s*:?\s*)?(\d{1,2})\s*(?::\s*(\d{2})(?::\d{2})?(?:\s*(?:hs?|horas))?|${HOURS}|(?=${RANGE_END}))\b`,
);
const LOOSE_TIME = new RegExp(
  String.raw`(?:(?:\bas|\bdas|\bhorario(?:\s+(?:de|das))?|\bhora|a partir das)\s*:?\s*|\b(?:de|entre(?:\s+as)?)\s+(?=${RANGE}))(\d{1,2})\s*(?::\s*(\d{2})(?:\s*(?:hs?|horas))?|${HOURS}|(?=${RANGE_END}))\b(?!\s*:\s*\d)`,
);
const STAMP_AFTER = /^\s*\)?\s*\d{1,2}:\d{2}:\d{2}/;
/** Trecho que só repete outro evento do processo: "Referente ao evento (seq. 50) …", "Referente à Mov. …". */
const REFERENCE = /referente (?:ao|a|a\s+o)\s+(?:evento|mov(?:imentacao|imento)?\.?|seq)[^\n]*/g;
/** Frase que nega o ato, até o fim ou até outro ato ("Deixo de designar audiência de conciliação"), e a hipótese ("sob pena de cancelamento"). */
const NEGATED =
  /\b(?:nao|nao sera|nao foi|deixo de)\s+(?:realizar|designar|redesignar|cancelar|agendar|designada|redesignada|cancelada|agendada|cancelamento|redesignacao)\b(?:(?!\b(?:mas|porem|fica|designo|redesigno|remarco|agendo|cancelo|designa-se|redesigna-se|agende-se|cancela-se)\b)(?:\bart\.|\.(?=\d)|[^.;\n]))*|\b(?:sob pena|em caso|na hipotese) de (?:cancelamento|redesignacao)\b/g;

const RESCHEDULED =
  'redesignad[ao]s?|redesignacao|redesigno|redesigna-se|remarcad[ao]s?|remarcacao|remarco|reagendad[ao]s?|adiad[ao]s?';
const CANCELED =
  'cancelad[ao]s?|cancelamento|cancelo|cancela-se|desmarcad[ao]s?|tornada sem efeito|torno sem efeito';
const SCHEDULED =
  'designad[ao]s?|designacao|designo|designa-se|agendad[ao]s?|agendamento|agendar|agende-se|marcad[ao]s?|sera realizada|realizar-se-a';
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
  String.raw`\b(${ORDER}|(?:nova|outra) (?:audiencia|data))\b|\b((?:designad|agendad|marcad)as? +(?:a +|nova +|outra +)?audiencia)\b|\b(e +${APPOINTED})|\b(?:audiencia|a de)\b(?:(?!audiencia|${OTHER_ACT}| e +${APPOINTED})[^.;\n\d]){0,80}\b(?:designad|agendad|marcad)as?(?: +(?:para|p\/|-)|:)|[.;,\n] *${APPOINTED}`,
  'g',
);
/** Data de outro ato: "perícia designada para". */
const OTHER_ACT_DATE = new RegExp(
  String.raw`\b(?:${OTHER_ACT})\b(?:(?!audiencia|${CANCELED})[^.,;\n\d]){0,60}(?:, *(?:ja +)?(?:designad|agendad|marcad)[ao]s? +[^.,;\n\d]{0,20})?$|\b(?:${OTHER_ACT})\b(?:(?!audiencia|${CANCELED})${PHRASE})*?${DATE}[^.;\n]{0,20} +para(?: +o)?(?: +dia)?\s*$`,
);
/** Data de um documento: "decisão do dia". */
const DOCUMENT_DATE =
  /\b(?:decisao|despacho|sentenca|peticao|oficio|certidao|portaria|manifestacao|requerimento)\b(?:(?!audiencia)[^.;\n\d]){0,40}\b(?:de|em|[dn]o dia)\s*$/;
/** O que está entre a última ordem da frase e a data. */
const LAST_ORDER = new RegExp(
  String.raw`\b(?:${ORDER})\b((?:(?!\b(?:${ORDER}|${CANCELED})\b)(?:[^.;\n]|\.(?=\d)))*)$`,
);
/** Ponto de abreviatura não termina a frase. */
const ABBREVIATION = /\b(arts?|dra?|sra?|exm[ao]|exa|mm|prof|des|fls?|n|r|v)\./g;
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
/** Frase que continua a anterior sem repetir "audiência": "Audiência designada para …. Redesignada para …". */
const ALONE = String.raw`[.;\n] *(?:(?:fica|foi|sendo) +)?`;
/** Fato passado sobre a audiência: "A audiência ocorreria no dia…". */
const HEARING_HISTORY =
  /[.;\n](?!\d)[^.;\n]*\baudiencia\b[^.;\n]*\b(?:estava|era|havia|seria|ocorreria|aconteceria|anterior\w*|original\w*)\b/;
/** Audiência que o andamento mantém ao cancelar outra. */
const KEPT_BEFORE = /\b(?:mantida|mantenho) +a +(?:audiencia|de)\b(?:(?!cancel)[^.;\n]){0,100}$/;
const KEPT_AFTER = /^[^.;,\n]{0,60}\b(?:fica|foi|esta|permanece) +mantida\b/;

const TIME = String.raw`\d{1,2} *(?:: *\d{2}(?: *(?:horas|hs?))?|h(?:oras|s)?(?: *(?:e +)?\d{2}(?: *min(?:utos)?)?)?)\b`;
/** Número repetido por extenso: "10 (dez) de março", "14 (quatorze) horas". */
const SPELLED = /\b(\d{1,2}) *\([a-z]+(?: +e +[a-z]+)?\)(?= *(?:de +[a-z]|h))/g;
/** "… a audiência", "… a data da audiência", "…, por ora, a audiência", "… o processo e a audiência". */
const THE_HEARING = String.raw`(?:,[^.;\n]{0,80}?,)? +(?:(?:tod[ao]s +)?d?[ao]s? +(?!audiencia)[a-z]+(?: +[a-z]+)?,? +(?:e|inclusive|bem +como) +)?(?:d?[ao]s? +(?:data|dia|horario|hora|realizacao|designacao)(?: +e +(?:[ao] +)?(?:horario|hora))? +)?d?as? +(?:(?:nova|presente|referida|mencionada|aludida|citada|proxima) +)?audiencia\b`;
/** Mudança ou cancelamento da pauta, como substantivo e como particípio. */
const CHANGE = String.raw`cancelamento|redesignacao|remarcacao|adiamento|suspensao|transferencia|antecipacao`;
const CHANGED = String.raw`(?:cancelad|redesignad|remarcad|reagendad|adiad|suspens|transferid|antecipad|desmarcad|retirad|dispensad)as?`;
/** Formas de escrever a mesma data e hora: "10/03/2027, quarta-feira", "às 14h do dia 10/03/2027". */
const FORMATS: [RegExp, string][] = [
  [/[,(]? *(?:segunda|terca|quarta|quinta|sexta)[- ]feira *\)?,?|[,(] *(?:sabado|domingo) *\)?,?/g, ' '],
  [
    new RegExp(
      String.raw`(^|[^\d\s,],? +|\n)das +(${TIME}(?: *(?:as|a) +${TIME})?),? +(?:do|no|de|em)(?: +dia)? +(${DATE})\b`,
      'g',
    ),
    '$1do dia $3 as $2',
  ],
  [
    new RegExp(
      String.raw`(^|[^\d\s,],? +|\n)as +(${TIME}(?: *(?:as|a) +${TIME})?),? +(?:do|no|de|em)(?: +dia)? +(${DATE})\b`,
      'g',
    ),
    '$1o dia $3 as $2',
  ],
  // "… de 10/03/2027 às 14h para as 16h": o mesmo dia em outro horário.
  [
    new RegExp(
      String.raw`(${DATE})(,? +(?:d?as +)?${TIME}(?:,? +(?:foi +|fica +|ficou +)?(?:${CHANGED}|alterada))?) +para +(?:o +mesmo +dia,? +)?(?:as +)?(?=${TIME})`,
      'g',
    ),
    '$1$2 para o dia $1 as ',
  ],
  [/\b(n?este|n?esse|d?este|d?esse|no|do|ao|o) +caso\b/g, '$1 processo'],
  // Infinitivo como o substantivo: "defiro o pedido para cancelar a audiência".
  [new RegExp(String.raw`\b(?:cancelar|suspender)(?=${THE_HEARING})`, 'g'), 'cancelamento'],
  [
    new RegExp(String.raw`\b(?:redesignar|remarcar|adiar|transferir|antecipar)(?=${THE_HEARING})`, 'g'),
    'redesignacao',
  ],
  // Correção de erro material: só vale o que passa a constar.
  [new RegExp(String.raw`\bonde +(?:se +)?le(?:-se)?\b${PHRASE}*?\bleia-se\b`, 'g'), ' '],
  [
    new RegExp(
      String.raw`,? +(?:e +)?nao +(?:mais +)?(?:para|em|no|d[eo])(?: +o)?(?: +dia)? +${DATE}(?:,? +(?:as +)?${TIME})?`,
      'g',
    ),
    ' ',
  ],
  // "Audiência designada / Conciliação Data: …": o tipo na linha de baixo.
  [
    /\baudiencia +((?:re)?designada|cancelada)\s+(?:de +)?((?:conciliacao|mediacao|instrucao|justificacao|custodia|preliminar|admonitoria|saneamento)\b(?: +e +julgamento\b)?)/g,
    'audiencia de $2 $1',
  ],
];
/** O que o texto só supõe ("caso haja acordo, a audiência será cancelada") ou nega ("indefiro o adiamento") não muda a pauta. */
const NOT_CHANGED = new RegExp(
  String.raw`\b(?:podera|poderao|possa|podendo) +ser +${CHANGED}\b|\b(?:nao +)?(?:(?:sera|seria|fica|ficara) +(?:${CHANGED}|realizada)|se +realizara)\b(?=,? +(?:apenas +|somente +)?(?:se|caso|em caso|na hipotese|quando|havendo|desde que)\b)|(?:\bcaso|\bna hipotese de|(?:^|[.;,\n(]) *(?:(?:e|ou|mas|salvo|exceto) +)?se(?! +(?:realiz|d[ae]r|encontr)))\b${PHRASE}{0,200}?\b(?:${CHANGED}|${CHANGE})\b|\bhavendo\b${PHRASE}{0,160}?\b(?:sera|ficara|estara) +${CHANGED}\b|\beventua(?:l|is)\b${PHRASE}{0,60}?\b(?:${CHANGE})\b|\bindef(?:iro|ere-se|erid[ao]s?)(?: +(?:[ao]s?|d[aeo]s?|pel[ao]s?|por|para|pedidos?|requerimentos?|pleitos?|formulad[ao]s?|partes?|autora?|reu?|requerid[ao]|requerente))* +(?:${CHANGE})\b|\bnao +(?:ha|havera|havendo|houve|vislumbro|verifico|acolho)(?: +(?:[ao]|de|em|para|que|se|falar|qualquer|pedido|motivos?|raz(?:ao|oes)|necessidade|justificativa))* +(?:${CHANGE})\b|\b(?:motivos?|raz(?:ao|oes)|justificativas?|fundamentos?) +para +(?:(?:[ao]|sua|seu) +)?(?:${CHANGE})\b|\b(?:interesse +(?:n[ao]|em|pel[ao])|(?:diga|digam|manifestem?-se)\b${PHRASE}{0,60}? (?:sobre|acerca +d[aeo]|quanto +ao?)(?: +o)?) +(?:${CHANGE})\b|\b(?:torno +sem +efeito|reconsidero|revogo) +[ao] +(?:(?:decisao|despacho) +que +(?:cancelou|redesignou|suspendeu)|${CHANGE})\b`,
  'g',
);
/** Pedido ainda não decidido: "a parte requereu o adiamento da audiência". */
const REQUEST = String.raw`\b(?:requer(?:eu|em|eram|endo)?|requeiro|solicit(?:a|o|ou|am|aram|ando)|pede|pediu|pedindo|pugn(?:a|ou|ando)|pleite(?:ia|ou|ando)|pedidos? +de|requerimentos? +de)\b`;
/** Da audiência até o verbo que fala dela, sem passar por outro sujeito ("…, e a execução fica suspensa"). */
const HEARING_IS = String.raw`\baudiencia\b(?:(?!\baudiencia\b|(?:,|\be) +[ao]s? +(?!de\b|qual\b)[a-z])${PHRASE})*?`;
const NOT_HELD = String.raw`nao[- ]+(?:se +)?(?:foi +|sera +|pode +ser +|chegou +a +ser +)?(?:mais +)?(?:realizad|realizou|realizara|ocorreu|ocorrera|aconteceu|acontecera)|deixou +de +(?:ser +realizad|se +realizar|ocorrer)|(?:julgo +|dou +por +|resta +|restou +|fica +|ficou +)?prejudicad`;
/** Outros nomes do mesmo ato: a leitura conhece "designada", "redesignada" e "cancelada". */
const SYNONYMS: [RegExp, string][] = [
  [/\b(?:a +decisao|o +despacho) +que +designou +a +audiencia\b/g, 'a designacao da audiencia'],
  [
    new RegExp(
      String.raw`\bdef(?:iro|ere-se|erid[ao])(?: +(?:[ao]|pedido|requerimento|pleito|d[aeo]|formulado|pel[ao]|parte|autora?|reu?|requerid[ao]|requerente))* +(?=${CHANGE}\b)`,
      'g',
    ),
    '',
  ],
  [/\b(?:aprazad|pautad|assinalad)([ao]s?)\b/g, 'designad$1'],
  [
    /(\baudiencia\b(?:(?!\b(?:audiencia|ate|aguard[a-z]+)\b|(?:,|\be) +[ao]s? )[^.;\n\d])*?\b)previst(as?)(?= +para\b)/g,
    '$1designad$2',
  ],
  [
    new RegExp(
      String.raw`\baprazo\b|\b(?:designou|marcou|agendou)(?:-se)?(?=${THE_HEARING}| +(?:nova +)?audiencia\b)`,
      'g',
    ),
    'designo',
  ],
  [
    /\b(?:remarco|reagendo|redesign(?:e-se|ando(?:-se)?)|remarc(?:a-se|que-se|ando(?:-se)?))(?![a-z]|-(?!as?\b))/g,
    'redesigno',
  ],
  [
    new RegExp(
      String.raw`\b(?:redesign|remarc|remarqu|transfer|adi|antecip|alter|posterg|prorrog)(?:o|ou|iu|a-se|ando|indo|ando-se|indo-se|e-se)(?=${THE_HEARING})`,
      'g',
    ),
    'redesigno',
  ],
  [
    new RegExp(
      String.raw`\b(?:transfir|adi|antecip|alter|posterg|prorrog)(?:o|a-se)(?=${THE_HEARING}|(?:-as?)? +para +(?:[oa] +)?(?:dia +|data +(?:de +)?)?${DATE})`,
      'g',
    ),
    'redesigno',
  ],
  [/\b(?:remarcad|reagendad|adiad|postergad)([ao]s?)\b/g, 'redesignad$1'],
  [
    new RegExp(
      String.raw`\b(?:remarcacao|reagendamento)\b|\b(?:adiamento|transferencia|antecipacao|alteracao)(?=${THE_HEARING})`,
      'g',
    ),
    'redesignacao',
  ],
  [
    new RegExp(
      String.raw`(${HEARING_IS}\b)(?:transferid|antecipad|prorrogad|alterad|deslocad|modificad)[ao](?=(?:,[^,\n]{0,60},)? +para +(?:[oa]s? +)?(?:dia|data|proxim|\d))`,
      'g',
    ),
    '$1redesignada',
  ],
  [
    new RegExp(String.raw`\b(?:transferid|antecipad|prorrogad|alterad)[ao](?=${THE_HEARING})`, 'g'),
    'redesignada',
  ],
  [
    /(\baudiencia(?: +(?:de|do|e|por|[a-z]+(?:ao|cia|ento|al)))* +)transferida(?!,? +(?:para|de|do|ao|a|por)\b)/g,
    '$1redesignada',
  ],
  [
    new RegExp(
      String.raw`\b(?:retir|exclu|baix)(?:o|e-se|a-se|ando(?:-se)?|indo(?:-se)?|ou|iu)(?: +d[ea] +pauta(?=${THE_HEARING})|(?=${THE_HEARING}${PHRASE}{0,120}? +d[ea] +pauta\b))`,
      'g',
    ),
    'cancelo',
  ],
  [
    /\b(?:liber(?:o|e-se|ada|ando(?:-se)?) +a|retir(?:o|e-se|ado) +o +(?:processo|feito) +d[ea]) +pauta +d[ea] +(?=audiencia\b)/g,
    'cancelo a ',
  ],
  [
    new RegExp(
      String.raw`\b(?:suspend|cancel|desmarc|desmarqu|desdesign|revog|dispens)(?:o|a-se|e-se|em-se|ando|endo|ando-se|endo-se|ou|eu)(?=${THE_HEARING})`,
      'g',
    ),
    'cancelo',
  ],
  [
    new RegExp(
      String.raw`\b(?:torn(?:o|ar|ada|e-se|a-se|ando(?:-se)?)|fica|ficando|ficou|resta|restou) +sem +(?:efeito|objeto)(?=${THE_HEARING})|\bnao +(?:mais +)?(?:havera|houve)(?=${THE_HEARING})`,
      'g',
    ),
    'cancelada',
  ],
  [
    new RegExp(
      String.raw`(${HEARING_IS}\b)(?:fica|ficou|resta|restou|foi +tornada|torna-se) +sem +(?:efeito|objeto)\b`,
      'g',
    ),
    '$1cancelada',
  ],
  [
    new RegExp(
      String.raw`\b(?:suspens|desdesignad|retirad|revogad|dispensad)(as?)(?: +d[ea] +pauta)?(?=${THE_HEARING})|\b(?:${NOT_HELD})(as?)?(?=${THE_HEARING})`,
      'g',
    ),
    'cancelada',
  ],
  [new RegExp(String.raw`\b(?:suspensao|baixa|exclusao)(?=${THE_HEARING})`, 'g'), 'cancelamento'],
  [
    new RegExp(
      String.raw`(${HEARING_IS}\b(?:foi|fica|ficou|ficara|esta|resta|restou|encontra-se|permanece|sera) +(?:[a-z]+ +)?)(?:suspensa|retirada +d[ea] +pauta|revogada|dispensada)\b(?! +[ao]s? )`,
      'g',
    ),
    '$1cancelada',
  ],
  [
    /(\baudiencia(?: +(?:(?:de|do|e|por|[a-z]+(?:ao|cia|ento|al)|una)))*(?: +-)? +)(?:suspensa|retirada +d[ea] +pauta)\b(?! +[ao]s? )/g,
    '$1cancelada',
  ],
  [
    new RegExp(String.raw`(${HEARING_IS})\b(?:${NOT_HELD})(?:as?)?\b(?! +[ao]s? +(?!de\b))`, 'g'),
    '$1cancelada',
  ],
  // "Perícia designada para…": outro ato não marca a audiência.
  [
    new RegExp(
      String.raw`(^|\n|[^a-z\s]\s*|\b(?!(?:e|com)\b)[a-z]+ +)((?:${OTHER_ACT})\b(?: +(?!audiencia|e\b)[a-z]+){0,3}?) +(?:designad|agendad|marcad)[ao]s?\b`,
      'g',
    ),
    '$1$2',
  ],
  [
    new RegExp(
      String.raw`\b(?:re)?designo(?= +(?:[ao]s? +|nov[ao] +)?(?:${OTHER_ACT})\b(?!${PHRASE}*audiencia))`,
      'g',
    ),
    '',
  ],
  // "Cancelada a audiência redesignada para…", "audiência redesignada para … foi cancelada": o particípio só descreve a audiência cancelada.
  [
    new RegExp(
      String.raw`\b((?:${CANCELED}) +a +audiencia(?: +(?:e +julgamento|(?!e\b)[a-z]+)){0,8}? +)redesignad(as?)\b`,
      'g',
    ),
    '$1designad$2',
  ],
  [
    new RegExp(
      String.raw`(\baudiencia\b(?:(?!designad)${PHRASE})*? +)redesignad(as? +(?:para|em)\b(?:(?!designad|audiencia)${PHRASE})*?\bcancelada)(?! +a\b)`,
      'g',
    ),
    '$1designad$2',
  ],
  [
    /\bdesigno +(?:a|o|sua|seu) +(?:continuacao|continuidade|prosseguimento)\b(?: +d[ao] +(?:audiencia|ato))?/g,
    'designo audiencia',
  ],
  [
    /\bdesignad[ao] +(?:a +|o +|sua +|seu +)?(?:continuacao|continuidade|prosseguimento)\b(?: +d[ao] +(?:audiencia|ato))?|\b(?:(?:com|que +tera) +)?(?:a +|sua +)?(?:continuacao|continuidade|prosseguimento)(?: +d[ao] +(?:audiencia|ato))?(?: +(?:fica +)?designad[ao])?(?= +(?:para|em|no +dia)\b)|\b(?:que +)?(?:continuara|prosseguira|prossegue|sera +retomada)(?= +(?:em|no +dia)\b)/g,
    'designada audiencia',
  ],
  // "A audiência designada para … será realizada no dia …": a segunda data é a nova.
  [
    new RegExp(
      String.raw`(${HEARING_IS}${DATE}(?:(?!${DATE}|(?:,|\be) +[ao]s? +[a-z])${PHRASE})*?\b)(?:sera +realizada|ocorrera|acontecera|realizar-se-a|pass(?:a|ou|ara)(?: +a +ser)?) +(?:no +dia|em|para(?: +o)?(?: +dia)?) +(?=${DATE})`,
      'g',
    ),
    '$1redesignada para o dia ',
  ],
  // Intimação para a audiência com dia e hora.
  [
    new RegExp(
      String.raw`(\b(?:intim[a-z]+|cient[a-z]+|ciencia|notific[a-z]+)(?:-se)?(?: +(?:d?[ao]s?|e|seus|suas|partes?|autora?|reu?|requerid[ao]s?|requerentes?|testemunhas?|advogad[ao]s?|procurador(?:es)?))*? +(?:da|a|para|para +a) +audiencia\b(?:(?!realizad)[^.;\n\d]){0,60}?) +(?:(?:a +(?:ser +realizada|realizar-se)|que +(?:sera +realizada|se +realizara|ocorrera|acontecera)) +)?(?:no +dia|em) +(?=${DATE},? +(?:as +)?\d{1,2} *(?::|h))`,
      'g',
    ),
    '$1 designada para ',
  ],
];
const UNTIL_ACT = String.raw`(?:(?!\b(?:(?:re)?design[a-z]+|agendad[ao]|marcad[ao]|cancelad[ao]|cancelo|nova)\b)${PHRASE})*`;
/** Audiência que já aconteceu, até o próximo ato da frase. */
const HELD = new RegExp(
  String.raw`\baudiencia\b(?:(?!\b(?:audiencia|ser|sera|seria|seja|nao|cancelada|(?:re)?design[a-z]+|agendada|marcada)\b)${PHRASE})*?\b(?:realizada|encerrada|(?:in)?frutifera|negativa|positiva)\b(?!,? +(?:por|na modalidade|de forma|via|no formato)\b)(?: *\([^)\n]*\)?)?${UNTIL_ACT}|\baudiencia\b(?:(?!\b(?:audiencia|cancelada|redesignada)\b)${PHRASE})*?\b(?:(?:foi|restou|resultou|ja) +(?:realizada|(?:in)?frutifera|frustrada|negativa)|realizou-se|ocorreu)\b${UNTIL_ACT}|\b(?:realizada|encerrada) +(?:a +)?audiencia\b${UNTIL_ACT}|\baudiencia\b[^.;]*?\bsituacao *: *(?:realizada|encerrada)\b`,
  'g',
);
/** Cancelamento ou redesignação de outra coisa: "cancelado o mandado", "cancelada a perícia". */
const CANCELS_OTHER = new RegExp(
  String.raw`\b(?:${CANCELED}|redesignad[ao]s?|redesignacao)(?= +(?:d?os? +(?!ato\b|dia\b|despacho\b)|d?as? +(?:${OTHER_ACT}|intimacao|citacao|penhora|distribuicao|restricao|anotacao|carta|guia|multa|nomeacao)\b)(?!${PHRASE}{0,80}\b(?:e|inclusive|bem +como) +d?a +audiencia))|\b(?:despacho|mandado|alvara|oficio|leilao|prazo|processo|registro)\b[^.,;\n]{0,40}\bcancelados?\b`,
  'g',
);
const MOVED_TO = String.raw`\b(?:para|p\/)(?: +(?:(?:a +)?(?:sua +)?realizacao|ocorrer|ser +realizada))?(?: +(?:em|no|o|a))?(?: +(?:proximo|nov[ao]))?(?: +(?:dia|data(?: +de)?))?[\s:,]*$`;
const RESCHEDULE = String.raw`(?:redesigno|redesigna-se|redesignacao|redesignad[ao]s?)`;
/** Data que a redesignação deixa para trás: "redesigno a audiência designada para …", "redesignada de …", "anteriormente marcada para …". */
const LEFT_DATE = new RegExp(
  String.raw`\b${RESCHEDULE}\b(?:,${PHRASE}{0,80}?,| +para +(?:o +)?(?:dia +)?${DATE}[^.;\n]{0,40}?,?)? +(?:d?[ao] +(?:data|dia|horario|hora|realizacao)(?: +e +(?:[ao] +)?(?:horario|hora))? +)?d?as? +(?:[a-z]+ +){0,2}?audiencia\b(?:(?!${DATE}|\b(?:fica|ficando|sendo|agora|ora|passando|passa)\b)${PHRASE})*?(?:\b(?:designad|agendad|marcad)as?\b(?:(?!\bpara\b|${DATE})${PHRASE})*?\b(?:para|p\/|em|no)|\bd[eo])(?: +[oa])?(?: +(?:dia|data(?: +de)?))?[\s:,]*$|\baudiencia\b[^.;\n\d]{0,120}\b(?:ocorreria|aconteceria|realizaria|seria|estava|havia +sido|era)\b[^.;\n\d]{0,60}$|\bredesignad[ao]s?[\s.:,-]+d[eo](?: +dia)?\s*$|\bredesignacao +d[ae] +audiencia\b[\s.:,-]*d[eo](?: +dia)?\s*$|\b(?:anteriormente|inicialmente|originalmente|originariamente|antes|previamente|anterior)\b(?:(?!redesign)[^\d\n.;]){0,50}$`,
);
/** "Audiência designada para … foi redesignada": a data ficou para trás. */
const LEFT_AFTER = new RegExp(
  String.raw`^(?:(?!${DATE}|\baudiencia\b|\ba +de\b)${PHRASE})*?\bredesignad[ao]s?\b`,
);
/** "Designo audiência para …". */
const JUST_SCHEDULED = new RegExp(
  String.raw`\b(?:designo|designa-se|fica +designada|agendo|agende-se)\b(?:(?!\b(?:cancel|redesign)|\bperito\b|${DATE})[^.;\n])*$`,
);
/** Destino da redesignação, mesmo depois da data antiga: "… de 10/03/2027 às 14h para o dia …". */
const NEW_DATE = new RegExp(
  String.raw`\bredesignad[ao]s?\b(?:(?!\b(?:designad|agendad|marcad))[^.;\n\d])*?(?:${MOVED_TO})|\bredesigna(?:d[ao]s?|cao) *[(:-] *$|\b(?:redesigno|redesigna-se|redesignacao)\b(?:(?!\b(?:designad|agendad|marcad))[^.;\n\d])*?(?:${MOVED_TO}|\b(?:em|[no]o? +dia)\s*$)|\b${RESCHEDULE}\b(?:${PHRASE}|\.(?= +de +\d))*?${DATE}(?:(?!${DATE}|\b(?:designad|agendad|marcad))${PHRASE})*?${MOVED_TO}|\b(?:fica|ficando|sendo|passando +a +ser) +(?:designad|agendad|marcad)as? +${MOVED_TO}|\bnov[ao] +(?:data|dia|audiencia)\b[^.;\n\d]{0,60}$`,
);
/** Outro ato citado com a audiência: "audiência de instrução e inspeção judicial", "audiência após a perícia". */
const WITH_OTHER_ACT = new RegExp(
  String.raw`\baudiencia(?: +[a-z]+){0,6}? +(?:e|com|apos|depois|antes)(?: +d?as?)? +(?:${OTHER_ACT})\b[^.;\n\d]*$`,
);

type DateCandidate = {
  date: string;
  index: number;
  end: number;
  score: number;
  rule: string;
  strong: boolean;
  /** Data que a redesignação deixa para trás ("redesigno a audiência designada para"). */
  left: boolean;
  /** "Redesigno a audiência designada no evento 12 para …": não dá para saber se a data é a antiga ou a nova. */
  ambiguous: boolean;
  /** Data para a qual a audiência mudou: vale mais que a data que o texto só relembra. */
  moved: boolean;
  /** Data que o texto dá à audiência. */
  hearing: boolean;
  kept: boolean;
};

const blank = (part: string) => ' '.repeat(part.length);

const DATE_PATTERN =
  /\b(\d{1,2})(?:\s*\.?\s*[º°]|o)?[/.\-](\d{1,2})[/.\-](\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})(?:\s*\.?\s*[º°]|o)?\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(\d{4})\b/g;

/** Uma só forma para as datas, os horários e os nomes dos atos; tira o que o texto só supõe, nega ou relata. */
function canonical(text: string): string {
  // Linha quebrada no meio da frase.
  let n = normalize(text.split(/\n\s*Movimentado por:/i)[0].replace(/\n(?=\p{Ll})/gu, ' '))
    .replace(ABBREVIATION, '$1 ')
    .replace(SPELLED, '$1')
    .replace(DATE_PATTERN, (whole, ...m: string[]) => {
      const date = m[0]
        ? civilDate(m[0], m[1], m[2])
        : m[3]
          ? civilDate(m[5], m[4], m[3])
          : civilDate(m[6], String(MONTHS.indexOf(m[7]) + 1), m[8]);
      return date ?? whole;
    });
  for (const [pattern, replacement] of FORMATS) n = n.replace(pattern, replacement);
  n = n.replace(NOT_CHANGED, blank);
  for (const [pattern, replacement] of SYNONYMS) n = n.replace(pattern, replacement);
  return n.replace(NEGATED, blank).replace(HELD, blank).replace(CANCELS_OTHER, blank);
}

const near = (n: string, signal: string) =>
  new RegExp(`audiencia[^.;]{0,180}\\b(?:${signal})\\b|\\b(?:${signal})\\b[^.;]{0,180}audiencia`).test(n);

const RESCHEDULED_ALONE = new RegExp(
  String.raw`${ALONE}redesign(?:ad[ao]|o|a-se|acao)(?: *[:-]| +(?:para|em)\b)(?!${PHRASE}*\b(?:${OTHER_ACT})\b)`,
);
const CANCELED_ALONE = new RegExp(String.raw`${ALONE}cancelada\b(?! +[ao]s? )`);

function detectEvent(n: string): CourtHearingDetection['event'] | null {
  if (!/\baudiencia\b/.test(n)) return null;
  return near(n, RESCHEDULED) || RESCHEDULED_ALONE.test(n)
    ? 'RESCHEDULED'
    : near(n, CANCELED) || CANCELED_ALONE.test(n)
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

type HearingKind = { name: string; pattern: RegExp; title: string };
const HEARING_KINDS: HearingKind[] = [
  { name: 'conciliacao', pattern: /conciliac/, title: 'Audiência de conciliação' },
  { name: 'instrucao', pattern: /instruc/, title: 'Audiência de instrução e julgamento' },
  { name: 'una', pattern: /\buna\b/, title: 'Audiência una' },
];
const CLOSING: HearingKind = {
  name: 'instrucao',
  pattern: /encerramento de instruc/,
  title: 'Audiência de encerramento de instrução',
};
/** Tipos que só contam no nome da audiência: soltas, "inicial" e "julgamento" falam de outra coisa. */
const NAMED_KINDS: HearingKind[] = [
  CLOSING,
  { name: 'justificacao', pattern: /justificac/, title: 'Audiência de justificação' },
  { name: 'custodia', pattern: /custodia/, title: 'Audiência de custódia' },
  { name: 'admonitoria', pattern: /admonitoria/, title: 'Audiência admonitória' },
  { name: 'conciliacao', pattern: /mediac/, title: 'Audiência de mediação' },
  { name: 'saneamento', pattern: /saneamento/, title: 'Audiência de saneamento' },
  { name: 'preliminar', pattern: /preliminar/, title: 'Audiência preliminar' },
  { name: 'inicial', pattern: /\binicial\b/, title: 'Audiência inicial' },
  { name: 'julgamento', pattern: /julgamento/, title: 'Audiência de julgamento' },
];
const hearingKinds = (n: string) => HEARING_KINDS.filter(({ pattern }) => pattern.test(n));
/** Nome da audiência com o tipo: "audiência de conciliação", "a de instrução"; "aguarde-se a instrução" não é uma audiência. */
const HEARING_NAME = new RegExp(
  String.raw`\b(?:audiencia|sessao|a +de|nova|data|${ORDER})\b(?:,? +(?:de|d?[ao]|e|para|nova|data|presencial|virtual|telepresencial|hibrida|inicial|preliminar|tentativa|conciliacao|mediacao|instrucao|julgamento|una|encerramento|justificacao|previa|custodia|admonitoria|saneamento|por videoconferencia)\b)+`,
  'g',
);
const namedKinds = (n: string) => {
  const names: string[] = n.match(HEARING_NAME) ?? [];
  const named = names.filter((name) => name.startsWith('audiencia')).join('\n');
  const kinds = [
    ...hearingKinds(names.join('\n')),
    ...NAMED_KINDS.filter(({ pattern }) => pattern.test(named)),
  ];
  return kinds.includes(CLOSING) ? kinds.filter((kind) => kind !== HEARING_KINDS[1]) : kinds;
};
const disjoint = (a: HearingKind[], b: HearingKind[]) =>
  a.length > 0 && b.length > 0 && !a.some((kind) => b.some(({ name }) => name === kind.name));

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
      (date.strong || date.left || !ACT_DAY.test(before)) &&
      (date.score >= 10 || date.left || new RegExp(`(?:audiencia|${CANCELED_OTHER})[^.;\\n]*$`).test(before))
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
          !date.left &&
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
    const previous =
      linked
        .filter((date) => date.index < start || date.index >= end)
        .sort((a, b) => b.score - a.score || a.index - b.index)[0] ??
      dates.find((date) => date.left && date.index >= start && date.index < end);
    const other = disjoint(namedKinds(text), namedKinds(rest));
    // Sem ordem expressa, "designada" pode ser só a história da audiência cancelada.
    const certain =
      act[1] ||
      !cancels.length ||
      canceled === 'OTHER' ||
      ((act[2] || act[3]) && cancels.some(({ index }) => index < start));
    if (!certain && !other && !(previous && previous.date !== chosen.date)) continue;
    // De outro tipo, a nova não é a cancelada em outra data: alterar aquela na agenda deixaria o título errado.
    const replaces =
      !other && (new RegExp(`\\baudiencia\\b|${CANCELED_OTHER}`).test(rest) || /\bredesignad/.test(text));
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
  const read = canonical(text);
  if (!/\baudiencia\b/.test(read)) return null;
  // Pedidos e hipóteses não confirmam uma alteração da pauta.
  if (
    new RegExp(`${REQUEST}[^.\\n]{0,100}(?:cancel|redesign|agend|design)`).test(read) &&
    !/(?:fica|foi|restou)\s+(?:a\s+audiencia\s+)?(?:cancelada|redesignada|designada|agendada)|\b(?:designo|redesigno|cancelo)\b/.test(
      read,
    )
  )
    return null;
  const n = read.replace(new RegExp(`${REQUEST}[^.;\\n]{0,60}?\\b(?:${CHANGE})\\b`, 'g'), blank);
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
  for (const match of n.matchAll(new RegExp(`\\b${DATE}\\b`, 'g'))) {
    const date = match[0];
    if (!civilDate(date.slice(8), date.slice(5, 7), date.slice(0, 4))) continue;
    const end = match.index + match[0].length;
    const before = n.slice(Math.max(0, match.index - 120), match.index);
    const after = n.slice(end, end + 40);
    const lead = n.slice(Math.max(0, match.index - 400), match.index);
    const rest = n.slice(end, end + 200);
    // "Situação: Redesignada" num andamento de redesignação fala da data nova.
    const left =
      LEFT_DATE.test(lead) ||
      (LEFT_AFTER.test(rest) &&
        /\baudiencia\b[^.;]*$/.test(lead) &&
        !(/redesign/.test(lead) && /^[^.;\n]*\bsituacao\b/.test(rest)));
    const moved = !left && NEW_DATE.test(lead);
    const context = DATE_CONTEXTS.find((item) => item.pattern.test(before));
    let score = context?.score ?? 0;
    const strong = !!context && context.score >= 20;
    const timed = TIME_AFTER.test(after);
    if (timed) score += 10;
    // "DESIGNADA(03/11/2026 14:19:24)": data e hora com segundos registram quando o ato entrou no sistema.
    if (STAMP_AFTER.test(after) && !strong) score -= 40;
    if (/(?:anterior|original|inicialmente|(?:data|dia) inicial|antes)[^\d]{0,35}$/.test(before)) score -= 20;
    if (!moved && NOT_HEARING_DATE.test(before) && !HEARING_SCHEDULED_FOR.test(before)) score -= 30;
    if (inReference(match.index)) score -= 20;
    const phrase = ownText.slice(Math.max(0, match.index - 200), match.index);
    if (
      !cancels &&
      ((OTHER_ACT_DATE.test(phrase) && !WITH_OTHER_ACT.test(phrase)) ||
        (/\bdesigno\b(?:(?!audiencia)[^.;\n]){0,40}$/.test(phrase) &&
          FOR_OTHER_ACT.test(ownText.slice(end, end + 120))))
    )
      score -= 100;
    if (cancels) {
      const object = phrase.match(LAST_ORDER)?.[1];
      if (
        OTHER_ACT_DATE.test(phrase) ||
        DOCUMENT_DATE.test(phrase) ||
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
      left,
      ambiguous: /\b(?:designad|agendad|marcad)as?\b(?! +(?:para|p\/|em|no +dia)\b)[^;\n]*$/.test(lead),
      moved,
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
  let event = !renewed?.chosen ? mainEvent : renewed.replaces ? 'RESCHEDULED' : 'SCHEDULED';
  const eligible = dates.filter((date) =>
    event === 'CANCELED'
      ? !date.kept && !(date.moved && !/^[^.;\n]*\bcancelad/.test(n.slice(date.end, date.end + 200)))
      : event !== 'RESCHEDULED' || !date.left,
  );
  // No cancelamento, a data da própria audiência vale mais que outra citada no texto.
  let chosen =
    renewed?.chosen ??
    (event === 'CANCELED' ? bestDate(eligible.filter((date) => date.hearing)) : undefined) ??
    bestDate(eligible);
  // Redesignação sem a data nova: a audiência saiu da data antiga, que nunca é dada como a nova.
  if (event === 'RESCHEDULED' && !chosen) {
    chosen = dates.find((date) => date.left && !date.ambiguous && date.score > -30);
    if (chosen) event = 'CANCELED';
  }
  // Quem designa a audiência não a cancela no mesmo ato: o cancelamento sem outra data é só hipótese ("não citado o réu, redesigne-se").
  const until = n.slice(0, chosen?.index ?? 0);
  if (!renewed?.chosen && JUST_SCHEDULED.test(until) && !/\b(?:cancel|redesign)/.test(until))
    event = 'SCHEDULED';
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
      ? (dates.find((date) => date.left && date.score > -30) ??
        dates
          .filter((date) => date.index < chosen.index && date.score > -30 && (date.strong || date.hearing))
          .at(-1))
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
  const title = kinds[0]?.title ?? 'Audiência';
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
