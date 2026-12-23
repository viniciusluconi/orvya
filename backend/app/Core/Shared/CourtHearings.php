<?php

namespace App\Core\Shared;

use App\Core\Support\Js;
use Normalizer;

/**
 * Detecção de audiências no texto dos andamentos (packages/shared/src/court-hearings.ts).
 * Extração local: não completa datas ausentes nem envia o conteúdo a serviços externos.
 */
final class CourtHearings
{
    public const HEARING_SUGGESTION_VOTES = ['UP', 'DOWN'];

    private const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

    /** Contexto que antecede a data e indica que ela é a data agendada da audiência (pontuação maior vence). */
    private const DATE_CONTEXTS = [
        ['rule' => 'AGENDADA_PARA', 'score' => 30, 'pattern' => '(?:(?:agendad|designad|marcad|redesignad|remarcad|reagendad|transferid|adiad)[ao]s?\s*(?:para|p\/)|\b(?:designo|redesigno|remarco|agendo|designa-se|redesigna-se|agende-se|fica designada|fica redesignada)\b[^\d\n]{0,80}\b(?:para|em|no dia|o dia))\s*:?\s*(?:o\s+)?(?:dia\s+)?$'],
        ['rule' => 'AGENDADA_TITULO', 'score' => 20, 'pattern' => '(?:agendad|designad|redesignad|remarcad|reagendad)[ao]s?\s*(?::|-|\n)\s*$'],
        ['rule' => 'ROTULO_DATA', 'score' => 20, 'pattern' => '(?:nova data|\bdata(?: d[ae] (?:audiencia|realizacao|sessao))?|data e hora|data\/hora|dia da audiencia)\s*(?::|-)\s*$'],
        ['rule' => 'PARA', 'score' => 15, 'pattern' => '(?:\bpara\b|nova data|realizacao|realizar(?:-se-a)?|sera realizada)[^\d\n]{0,35}$'],
        ['rule' => 'DIA', 'score' => 10, 'pattern' => '\b(?:no|do|o|ao|para o)?\s*dia\s*:?\s*$'],
        ['rule' => 'EM', 'score' => 5, 'pattern' => '\bem\s*$'],
    ];

    /** Datas de atos do processo (registro, publicação, intimação, prazo) e não da audiência. */
    private const NOT_HEARING_DATE = '(?:(?:publicacao|disponibilizacao|assinatura|expedicao|intimacao|leitura|ciencia|juntada|registro|protocolo|envio|decurso|prazo|evento|movimentacao|cumprimento)\b[^\d\n]{0,35}|(?:expedid|juntad|publicad|disponibilizad|certificad|registrad|assinad|protocolad|enviad|lavrad|recebid|cumprid|lid|confirmad|decorrid|intimad|cientificad|ocorrid|encerrad|inserid|cadastrad)[ao]s?\s+em\s*|(?:^|\n|[^a-z\s]\s*|\b(?!sera?\b)[a-z]+\s+)realizad[ao]s?\s+em\s*|\bate\b[^\d\n]{0,20})$';

    /** "Ciência da audiência agendada para 18/12/2026": o texto diz que a data é a da audiência, não a da ciência. */
    private const HEARING_SCHEDULED_FOR = '\baudiencia\b[^.;\n\d]{0,80}\b(?:agendad|designad|marcad|redesignad|remarcad|reagendad|transferid|adiad)as?\s*(?:para|p\/)\s*:?\s*(?:o\s+)?(?:dia\s+)?$';

    /** Minutos depois do "h"; em "14 horas e 15 horas" o 15 é outra hora. */
    private const HOURS = 'h(?:oras|s)?(?:\s*(?:e\s+(?!\d{2}\s*h))?(\d{2})(?:\s*min(?:utos)?)?)?';

    /** Fim de um intervalo: "… às 15h", "… a 14:30", "… e 15h". */
    private const RANGE_END = '\s*(?:as|a|ate(?:\s+as)?|e(?:\s+as)?|-|–)\s*\d{1,2}\s*(?::\s*\d{2}|h)';

    /** Intervalo inteiro ("14h às 15h", "14 às 15h"): o horário da audiência é o do início. */
    private const RANGE = '\d{1,2}\s*(?::\s*\d{2}|h(?:oras|s)?(?:\s*(?:e\s+)?\d{2}(?:\s*min(?:utos)?)?)?)?(?:\s*h(?:oras)?)?'.self::RANGE_END;

    /** Horário que sucede a data ("às 16:30", ", 14h", " 9 horas"); horários com segundos são carimbos de registro. */
    private const TIME_AFTER = '^\s*(?:[,\-–]\s*)?(?:(?:(?:as|das|a partir das|horario|hora|hs?)\s*:?\s*)?\d{1,2}\s*(?::\s*\d{2}|h)(?!\s*:\s*\d)|(?:(?:as|das|de|entre(?:\s+as)?)\s+)?'.self::RANGE.')';

    private const STAMP_AFTER = '^\s*\)?\s*\d{1,2}:\d{2}:\d{2}';

    /** Trecho que só repete outro evento do processo: "Referente ao evento (seq. 50) …", "Referente à Mov. …". */
    private const REFERENCE = 'referente (?:ao|a|a\s+o)\s+(?:evento|mov(?:imentacao|imento)?\.?|seq)[^\n]*';

    /** Frase que nega o ato, até o fim ou até outro ato ("Deixo de designar audiência de conciliação"), e a hipótese ("sob pena de cancelamento"). */
    private const NEGATED = '\b(?:nao|nao sera|nao foi|deixo de)\s+(?:realizar|designar|redesignar|cancelar|agendar|designada|redesignada|cancelada|agendada|cancelamento|redesignacao)\b(?:(?!\b(?:mas|porem|fica|designo|redesigno|remarco|agendo|cancelo|designa-se|redesigna-se|agende-se|cancela-se)\b)(?:\bart\.|\.(?=\d)|[^.;\n]))*+|\b(?:sob pena|em caso|na hipotese) de (?:cancelamento|redesignacao)\b';

    private const RESCHEDULED = 'redesignad[ao]s?|redesignacao|redesigno|redesigna-se|remarcad[ao]s?|remarcacao|remarco|reagendad[ao]s?|adiad[ao]s?';

    private const CANCELED = 'cancelad[ao]s?|cancelamento|cancelo|cancela-se|desmarcad[ao]s?|tornada sem efeito|torno sem efeito';

    private const SCHEDULED = 'designad[ao]s?|designacao|designo|designa-se|agendad[ao]s?|agendamento|agendar|agende-se|marcad[ao]s?|sera realizada|realizar-se-a';

    /** "Cancelada a de conciliação": a audiência cancelada sem repetir o nome. */
    private const CANCELED_OTHER = '\b(?:'.self::CANCELED.') +a +(?:de|do|da|anterior)\b';

    /** Ordem de marcar um ato; o que vem depois dela diz se é uma audiência. */
    private const ORDER = 'designo|designa-se|designe-se|(?:re)?designando(?:-se)?|designado(?= +o +dia)|redesigno|redesigna-se|remarco|agendo|agende-se|transfiro|transfere-se|transferindo';

    /** Atos com data própria que não são a audiência. */
    private const OTHER_ACT = 'pericias?|leil(?:ao|oes)|hastas? publicas?|sess(?:ao|oes) (?:(?:virtual|presencial|ordinaria) )?de julgamento|inspec(?:ao|oes)|vistorias?|estudo (?:psicos|s)ocial';

    private const ORDER_FILLER = '(?:[\s:,]|\b(?:as?|os?|e|em|n[ao]|d[aeo]|ao|para|por|como|desde|ja|logo|entao|agora|ora|novamente|nov[ao]|outr[ao]|proxim[ao]|seguinte|respectiv[ao]|primeira|segunda|tal|tanto|fim|ato|solenidade|sessao|realizacao|su?a|seu|mesm[ao]|prosseguimento|continuidade|continuacao|substituicao|dia|data|horario|ser|realizada|virtual|presencial|telepresencial|meio|videoconferencia)\b)*';

    /** Só palavras de ligação até a audiência ("designo nova audiência", "designo, desde já, o dia"); qualquer outro objeto ("designo perito") é outro ato. */
    private const ORDER_HEARING = '^(?:-(?:as?|se)\b)?'.self::ORDER_FILLER.'(?:,[^,;\n]{0,80},'.self::ORDER_FILLER.')?(?:$|(?:audiencia|aij|conciliacao|mediacao|instrucao)\b)';

    /** "Designada para", sem repetir o nome da audiência. */
    private const APPOINTED = '(?:(?:fica|ficando|ficou|foi|sendo|ora|ja) +){0,2}(?:(?:re)?(?:designad|agendad|marcad)|transferid|adiad)as? +(?:para|p\/)';

    /**
     * Ato que marca outra audiência no andamento que cancela uma: a ordem expressa ("designo", "nova audiência"), o
     * particípio antes do nome ("designada audiência"), "… e designada para" e, com menos certeza, o particípio depois do
     * nome ("audiência designada para") ou no início da frase.
     */
    private const NEW_HEARING = '\b('.self::ORDER.'|(?:nova|outra) (?:audiencia|data))\b|\b((?:designad|agendad|marcad)as? +(?:a +|nova +|outra +)?audiencia)\b|\b(e +'.self::APPOINTED.')|\b(?:audiencia|a de)\b(?:(?!audiencia|'.self::OTHER_ACT.'| e +'.self::APPOINTED.')[^.;\n\d]){0,80}\b(?:designad|agendad|marcad)as?(?: +(?:para|p\/|-)|:)|[.;,\n] *'.self::APPOINTED;

    /** Data de outro ato: "perícia designada para". */
    private const OTHER_ACT_DATE = '\b(?:'.self::OTHER_ACT.')\b(?:(?!audiencia|'.self::CANCELED.')[^.,;\n\d]){0,60}(?:, *(?:ja +)?(?:designad|agendad|marcad)[ao]s? +[^.,;\n\d]{0,20})?$|\b(?:'.self::OTHER_ACT.')\b(?:(?!audiencia|'.self::CANCELED.')'.self::PHRASE.')*?'.self::DATE.'[^.;\n]{0,20} +para(?: +o)?(?: +dia)?\s*$';

    /** Data de um documento: "decisão do dia". */
    private const DOCUMENT_DATE = '\b(?:decisao|despacho|sentenca|peticao|oficio|certidao|portaria|manifestacao|requerimento)\b(?:(?!audiencia)[^.;\n\d]){0,40}\b(?:de|em|[dn]o dia)\s*$';

    /** O que está entre a última ordem da frase e a data. */
    private const LAST_ORDER = '\b(?:'.self::ORDER.')\b((?:(?!\b(?:'.self::ORDER.'|'.self::CANCELED.')\b)(?:[^.;\n]|\.(?=\d)))*)$';

    /** Ponto de abreviatura não termina a frase. */
    private const ABBREVIATION = '\b(arts?|dra?|sra?|exm[ao]|exa|mm|prof|des|fls?|n|r|v)\.';

    /** Audiência que vem como objeto do cancelamento: "cancelo a audiência", "cancelamento, por ora, da audiência". */
    private const CANCEL_OBJECT = '(?:,[^.;\n]{0,80}?,)? +d?as? +';

    /** "Cancelo a audiência …", "cancelo a audiência … e a de …": o que vem em seguida é o que se cancela. */
    private const CANCELS_NEXT = '\b(?:'.self::CANCELED.')'.self::CANCEL_OBJECT.'(?:(?:audiencia|de)\b(?:[^.;\n]|\.(?=\d))* e +d?as? +)?$';

    /** "Designo o dia … para a perícia". */
    private const FOR_OTHER_ACT = '^[^.;\n]{0,60}\bpara\b[^.;\n\d]{0,40}\b(?:'.self::OTHER_ACT.'|periciais)\b';

    /** Data que o texto dá à audiência, sem outra data ou número no meio. */
    private const HEARING_DATE = '(?:\baudiencia|'.self::CANCELED_OTHER.')[^.;\n\d]*$';

    /** "Cancelada em", "cancelada no dia": o dia do próprio ato. */
    private const ACT_DAY = '\b(?:em|no dia)\s*$';

    /** Frase que continua a anterior sem repetir "audiência": "Audiência designada para …. Redesignada para …". */
    private const ALONE = '[.;\n] *(?:(?:fica|foi|sendo) +)?';

    /** Fato passado sobre a audiência: "A audiência ocorreria no dia…". */
    private const HEARING_HISTORY = '[.;\n](?!\d)[^.;\n]*\baudiencia\b[^.;\n]*\b(?:estava|era|havia|seria|ocorreria|aconteceria|anterior\w*|original\w*)\b';

    /** Audiência que o andamento mantém ao cancelar outra. */
    private const KEPT_BEFORE = '\b(?:mantida|mantenho) +a +(?:audiencia|de)\b(?:(?!cancel)[^.;\n]){0,100}$';

    private const KEPT_AFTER = '^[^.;,\n]{0,60}\b(?:fica|foi|esta|permanece) +mantida\b';

    private const DATE_PATTERN = '\b(\d{1,2})(?:\s*\.?\s*[º°]|o)?[/.\-](\d{1,2})[/.\-](\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})(?:\s*\.?\s*[º°]|o)?\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(\d{4})\b';

    private const ANCHORED_TIME = '^\s*(?:[,\-–]\s*)?(?:(?:as|a partir das|horario|hora|hs?)\s*:?\s*)?(\d{1,2})\s*(?::\s*(\d{2})(?::\d{2})?(?:\s*(?:hs?|horas))?|'.self::HOURS.'|(?='.self::RANGE_END.'))\b';

    private const LOOSE_TIME = '(?:(?:\bas|\bdas|\bhorario(?:\s+(?:de|das))?|\bhora|a partir das)\s*:?\s*|\b(?:de|entre(?:\s+as)?)\s+(?='.self::RANGE.'))(\d{1,2})\s*(?::\s*(\d{2})(?:\s*(?:hs?|horas))?|'.self::HOURS.'|(?='.self::RANGE_END.'))\b(?!\s*:\s*\d)';

    private const HEARING_KINDS = ['conciliac' => 'Audiência de conciliação', 'instruc' => 'Audiência de instrução e julgamento', '\buna\b' => 'Audiência una'];

    /** Tipos que só contam no nome da audiência: soltas, "inicial" e "julgamento" falam de outra coisa. */
    private const NAMED_KINDS = [
        'encerramento de instruc' => 'Audiência de encerramento de instrução',
        'justificac' => 'Audiência de justificação',
        'custodia' => 'Audiência de custódia',
        'admonitoria' => 'Audiência admonitória',
        'mediac' => 'Audiência de mediação',
        'saneamento' => 'Audiência de saneamento',
        'preliminar' => 'Audiência preliminar',
        '\binicial\b' => 'Audiência inicial',
        'julgamento' => 'Audiência de julgamento',
    ];

    /** Nome da audiência com o tipo: "audiência de conciliação", "a de instrução"; "aguarde-se a instrução" não é uma audiência. */
    private const HEARING_NAME = '\b(?:audiencia|sessao|a +de|nova|data|'.self::ORDER.')\b(?:,? +(?:de|d?[ao]|e|para|nova|data|presencial|virtual|telepresencial|hibrida|inicial|preliminar|tentativa|conciliacao|mediacao|instrucao|julgamento|una|encerramento|justificacao|previa|custodia|admonitoria|saneamento|por videoconferencia)\b)+';

    private const ENTITIES = [
        'nbsp' => ' ', 'amp' => '&', 'lt' => '<', 'gt' => '>', 'quot' => '"', 'apos' => "'",
        'aacute' => 'á', 'agrave' => 'à', 'acirc' => 'â', 'atilde' => 'ã', 'auml' => 'ä',
        'eacute' => 'é', 'egrave' => 'è', 'ecirc' => 'ê', 'euml' => 'ë', 'iacute' => 'í', 'icirc' => 'î', 'iuml' => 'ï',
        'oacute' => 'ó', 'ograve' => 'ò', 'ocirc' => 'ô', 'otilde' => 'õ', 'ouml' => 'ö', 'uacute' => 'ú', 'uuml' => 'ü', 'ccedil' => 'ç',
        'ordf' => 'ª', 'ordm' => 'º', 'deg' => '°',
    ];

    /** Data já no formato único ("10/03/2027" e "1º de março de 2027" viram "2027-03-10"). */
    private const DATE = '\d{4}-\d{2}-\d{2}';

    /** Dentro da mesma frase. */
    private const PHRASE = '(?:[^.;\n]|\.(?=\d))';

    private const TIME = '\d{1,2} *(?:: *\d{2}(?: *(?:horas|hs?))?|h(?:oras|s)?(?: *(?:e +)?\d{2}(?: *min(?:utos)?)?)?)\b';

    /** Número repetido por extenso: "10 (dez) de março", "14 (quatorze) horas". */
    private const SPELLED = '\b(\d{1,2}) *\([a-z]+(?: +e +[a-z]+)?\)(?= *(?:de +[a-z]|h))';

    /** Mudança ou cancelamento da pauta, como substantivo e como particípio. */
    private const CHANGE = 'cancelamento|redesignacao|remarcacao|adiamento|suspensao|transferencia|antecipacao';

    private const CHANGED = '(?:cancelad|redesignad|remarcad|reagendad|adiad|suspens|transferid|antecipad|desmarcad|retirad|dispensad)as?';

    /** Formas de escrever a mesma data e hora: "10/03/2027, quarta-feira", "às 14h do dia 10/03/2027". */
    private const FORMATS = [
        '[,(]? *(?:segunda|terca|quarta|quinta|sexta)[- ]feira *\)?,?|[,(] *(?:sabado|domingo) *\)?,?' => ' ',
        '(^|[^\d\s,],? +|\n)das +('.self::TIME.'(?: *(?:as|a) +'.self::TIME.')?),? +(?:do|no|de|em)(?: +dia)? +('.self::DATE.')\b' => '$1do dia $3 as $2',
        '(^|[^\d\s,],? +|\n)as +('.self::TIME.'(?: *(?:as|a) +'.self::TIME.')?),? +(?:do|no|de|em)(?: +dia)? +('.self::DATE.')\b' => '$1o dia $3 as $2',
        // "… de 10/03/2027 às 14h para as 16h": o mesmo dia em outro horário.
        '('.self::DATE.')(,? +(?:d?as +)?'.self::TIME.'(?:,? +(?:foi +|fica +|ficou +)?(?:'.self::CHANGED.'|alterada))?) +para +(?:o +mesmo +dia,? +)?(?:as +)?(?='.self::TIME.')' => '$1$2 para o dia $1 as ',
        '\b(n?este|n?esse|d?este|d?esse|no|do|ao|o) +caso\b' => '$1 processo',
        // Infinitivo como o substantivo: "defiro o pedido para cancelar a audiência".
        '\b(?:cancelar|suspender)(?='.self::THE_HEARING.')' => 'cancelamento',
        '\b(?:redesignar|remarcar|adiar|transferir|antecipar)(?='.self::THE_HEARING.')' => 'redesignacao',
        // Correção de erro material: só vale o que passa a constar.
        '\bonde +(?:se +)?le(?:-se)?\b'.self::PHRASE.'*?\bleia-se\b' => ' ',
        ',? +(?:e +)?nao +(?:mais +)?(?:para|em|no|d[eo])(?: +o)?(?: +dia)? +'.self::DATE.'(?:,? +(?:as +)?'.self::TIME.')?' => ' ',
        // "Audiência designada / Conciliação Data: …": o tipo na linha de baixo.
        '\baudiencia +((?:re)?designada|cancelada)\s+(?:de +)?((?:conciliacao|mediacao|instrucao|justificacao|custodia|preliminar|admonitoria|saneamento)\b(?: +e +julgamento\b)?)' => 'audiencia de $2 $1',
    ];

    /** O que o texto só supõe ("caso haja acordo, a audiência será cancelada") ou nega ("indefiro o adiamento") não muda a pauta. */
    private const NOT_CHANGED = '\b(?:podera|poderao|possa|podendo) +ser +'.self::CHANGED.'\b'
        .'|\b(?:nao +)?(?:(?:sera|seria|fica|ficara) +(?:'.self::CHANGED.'|realizada)|se +realizara)\b(?=,? +(?:apenas +|somente +)?(?:se|caso|em caso|na hipotese|quando|havendo|desde que)\b)'
        .'|(?:\bcaso|\bna hipotese de|(?:^|[.;,\n(]) *(?:(?:e|ou|mas|salvo|exceto) +)?se(?! +(?:realiz|d[ae]r|encontr)))\b'.self::PHRASE.'{0,200}?\b(?:'.self::CHANGED.'|'.self::CHANGE.')\b'
        .'|\bhavendo\b'.self::PHRASE.'{0,160}?\b(?:sera|ficara|estara) +'.self::CHANGED.'\b'
        .'|\beventua(?:l|is)\b'.self::PHRASE.'{0,60}?\b(?:'.self::CHANGE.')\b'
        .'|\bindef(?:iro|ere-se|erid[ao]s?)(?: +(?:[ao]s?|d[aeo]s?|pel[ao]s?|por|para|pedidos?|requerimentos?|pleitos?|formulad[ao]s?|partes?|autora?|reu?|requerid[ao]|requerente))* +(?:'.self::CHANGE.')\b'
        .'|\bnao +(?:ha|havera|havendo|houve|vislumbro|verifico|acolho)(?: +(?:[ao]|de|em|para|que|se|falar|qualquer|pedido|motivos?|raz(?:ao|oes)|necessidade|justificativa))* +(?:'.self::CHANGE.')\b'
        .'|\b(?:motivos?|raz(?:ao|oes)|justificativas?|fundamentos?) +para +(?:(?:[ao]|sua|seu) +)?(?:'.self::CHANGE.')\b|\b(?:interesse +(?:n[ao]|em|pel[ao])|(?:diga|digam|manifestem?-se)\b'.self::PHRASE.'{0,60}? (?:sobre|acerca +d[aeo]|quanto +ao?)(?: +o)?) +(?:'.self::CHANGE.')\b|\b(?:torno +sem +efeito|reconsidero|revogo) +[ao] +(?:(?:decisao|despacho) +que +(?:cancelou|redesignou|suspendeu)|'.self::CHANGE.')\b';

    /** Pedido ainda não decidido: "a parte requereu o adiamento da audiência". */
    private const REQUEST = '\b(?:requer(?:eu|em|eram|endo)?|requeiro|solicit(?:a|o|ou|am|aram|ando)|pede|pediu|pedindo|pugn(?:a|ou|ando)|pleite(?:ia|ou|ando)|pedidos? +de|requerimentos? +de)\b';

    /** "… a audiência", "… a data da audiência", "…, por ora, a audiência", "… o processo e a audiência". */
    private const THE_HEARING = '(?:,[^.;\n]{0,80}?,)? +(?:(?:tod[ao]s +)?d?[ao]s? +(?!audiencia)[a-z]+(?: +[a-z]+)?,? +(?:e|inclusive|bem +como) +)?(?:d?[ao]s? +(?:data|dia|horario|hora|realizacao|designacao)(?: +e +(?:[ao] +)?(?:horario|hora))? +)?d?as? +(?:(?:nova|presente|referida|mencionada|aludida|citada|proxima) +)?audiencia\b';

    /** Da audiência até o verbo que fala dela, sem passar por outro sujeito ("…, e a execução fica suspensa"). */
    private const HEARING_IS = '\baudiencia\b(?:(?!\baudiencia\b|(?:,|\be) +[ao]s? +(?!de\b|qual\b)[a-z])'.self::PHRASE.')*?';

    private const NOT_HELD = 'nao[- ]+(?:se +)?(?:foi +|sera +|pode +ser +|chegou +a +ser +)?(?:mais +)?(?:realizad|realizou|realizara|ocorreu|ocorrera|aconteceu|acontecera)|deixou +de +(?:ser +realizad|se +realizar|ocorrer)|(?:julgo +|dou +por +|resta +|restou +|fica +|ficou +)?prejudicad';

    /** Outros nomes do mesmo ato: a leitura conhece "designada", "redesignada" e "cancelada". */
    private const SYNONYMS = [
        '\b(?:a +decisao|o +despacho) +que +designou +a +audiencia\b' => 'a designacao da audiencia',
        '\bdef(?:iro|ere-se|erid[ao])(?: +(?:[ao]|pedido|requerimento|pleito|d[aeo]|formulado|pel[ao]|parte|autora?|reu?|requerid[ao]|requerente))* +(?='.self::CHANGE.'\b)' => '',
        '\b(?:aprazad|pautad|assinalad)([ao]s?)\b' => 'designad$1',
        '(\baudiencia\b(?:(?!\b(?:audiencia|ate|aguard[a-z]+)\b|(?:,|\be) +[ao]s? )[^.;\n\d])*?\b)previst(as?)(?= +para\b)' => '$1designad$2',
        '\baprazo\b|\b(?:designou|marcou|agendou)(?:-se)?(?='.self::THE_HEARING.'| +(?:nova +)?audiencia\b)' => 'designo',
        '\b(?:remarco|reagendo|redesign(?:e-se|ando(?:-se)?)|remarc(?:a-se|que-se|ando(?:-se)?))(?![a-z]|-(?!as?\b))' => 'redesigno',
        '\b(?:redesign|remarc|remarqu|transfer|adi|antecip|alter|posterg|prorrog)(?:o|ou|iu|a-se|ando|indo|ando-se|indo-se|e-se)(?='.self::THE_HEARING.')' => 'redesigno',
        '\b(?:transfir|adi|antecip|alter|posterg|prorrog)(?:o|a-se)(?='.self::THE_HEARING.'|(?:-as?)? +para +(?:[oa] +)?(?:dia +|data +(?:de +)?)?'.self::DATE.')' => 'redesigno',
        '\b(?:remarcad|reagendad|adiad|postergad)([ao]s?)\b' => 'redesignad$1',
        '\b(?:remarcacao|reagendamento)\b|\b(?:adiamento|transferencia|antecipacao|alteracao)(?='.self::THE_HEARING.')' => 'redesignacao',
        '('.self::HEARING_IS.'\b)(?:transferid|antecipad|prorrogad|alterad|deslocad|modificad)[ao](?=(?:,[^,\n]{0,60},)? +para +(?:[oa]s? +)?(?:dia|data|proxim|\d))' => '$1redesignada',
        '\b(?:transferid|antecipad|prorrogad|alterad)[ao](?='.self::THE_HEARING.')' => 'redesignada',
        '(\baudiencia(?: +(?:de|do|e|por|[a-z]+(?:ao|cia|ento|al)))* +)transferida(?!,? +(?:para|de|do|ao|a|por)\b)' => '$1redesignada',
        '\b(?:retir|exclu|baix)(?:o|e-se|a-se|ando(?:-se)?|indo(?:-se)?|ou|iu)(?: +d[ea] +pauta(?='.self::THE_HEARING.')|(?='.self::THE_HEARING.self::PHRASE.'{0,120}? +d[ea] +pauta\b))' => 'cancelo',
        '\b(?:liber(?:o|e-se|ada|ando(?:-se)?) +a|retir(?:o|e-se|ado) +o +(?:processo|feito) +d[ea]) +pauta +d[ea] +(?=audiencia\b)' => 'cancelo a ',
        '\b(?:suspend|cancel|desmarc|desmarqu|desdesign|revog|dispens)(?:o|a-se|e-se|em-se|ando|endo|ando-se|endo-se|ou|eu)(?='.self::THE_HEARING.')' => 'cancelo',
        '\b(?:torn(?:o|ar|ada|e-se|a-se|ando(?:-se)?)|fica|ficando|ficou|resta|restou) +sem +(?:efeito|objeto)(?='.self::THE_HEARING.')|\bnao +(?:mais +)?(?:havera|houve)(?='.self::THE_HEARING.')' => 'cancelada',
        '('.self::HEARING_IS.'\b)(?:fica|ficou|resta|restou|foi +tornada|torna-se) +sem +(?:efeito|objeto)\b' => '$1cancelada',
        '\b(?:suspens|desdesignad|retirad|revogad|dispensad)(as?)(?: +d[ea] +pauta)?(?='.self::THE_HEARING.')|\b(?:'.self::NOT_HELD.')(as?)?(?='.self::THE_HEARING.')' => 'cancelada',
        '\b(?:suspensao|baixa|exclusao)(?='.self::THE_HEARING.')' => 'cancelamento',
        '('.self::HEARING_IS.'\b(?:foi|fica|ficou|ficara|esta|resta|restou|encontra-se|permanece|sera) +(?:[a-z]+ +)?)(?:suspensa|retirada +d[ea] +pauta|revogada|dispensada)\b(?! +[ao]s? )' => '$1cancelada',
        '(\baudiencia(?: +(?:(?:de|do|e|por|[a-z]+(?:ao|cia|ento|al)|una)))*(?: +-)? +)(?:suspensa|retirada +d[ea] +pauta)\b(?! +[ao]s? )' => '$1cancelada',
        '('.self::HEARING_IS.')\b(?:'.self::NOT_HELD.')(?:as?)?\b(?! +[ao]s? +(?!de\b))' => '$1cancelada',
        // "Perícia designada para…": outro ato não marca a audiência.
        '(^|\n|[^a-z\s]\s*|\b(?!(?:e|com)\b)[a-z]+ +)((?:'.self::OTHER_ACT.')\b(?: +(?!audiencia|e\b)[a-z]+){0,3}?) +(?:designad|agendad|marcad)[ao]s?\b' => '$1$2',
        '\b(?:re)?designo(?= +(?:[ao]s? +|nov[ao] +)?(?:'.self::OTHER_ACT.')\b(?!'.self::PHRASE.'*audiencia))' => '',
        // "Cancelada a audiência redesignada para…", "audiência redesignada para … foi cancelada": o particípio só descreve a audiência cancelada.
        '\b((?:'.self::CANCELED.') +a +audiencia(?: +(?:e +julgamento|(?!e\b)[a-z]+)){0,8}? +)redesignad(as?)\b' => '$1designad$2',
        '(\baudiencia\b(?:(?!designad)'.self::PHRASE.')*? +)redesignad(as? +(?:para|em)\b(?:(?!designad|audiencia)'.self::PHRASE.')*?\bcancelada)(?! +a\b)' => '$1designad$2',
        '\bdesigno +(?:a|o|sua|seu) +(?:continuacao|continuidade|prosseguimento)\b(?: +d[ao] +(?:audiencia|ato))?' => 'designo audiencia',
        '\bdesignad[ao] +(?:a +|o +|sua +|seu +)?(?:continuacao|continuidade|prosseguimento)\b(?: +d[ao] +(?:audiencia|ato))?|\b(?:(?:com|que +tera) +)?(?:a +|sua +)?(?:continuacao|continuidade|prosseguimento)(?: +d[ao] +(?:audiencia|ato))?(?: +(?:fica +)?designad[ao])?(?= +(?:para|em|no +dia)\b)|\b(?:que +)?(?:continuara|prosseguira|prossegue|sera +retomada)(?= +(?:em|no +dia)\b)' => 'designada audiencia',
        // "A audiência designada para … será realizada no dia …": a segunda data é a nova.
        '('.self::HEARING_IS.self::DATE.'(?:(?!'.self::DATE.'|(?:,|\be) +[ao]s? +[a-z])'.self::PHRASE.')*?\b)(?:sera +realizada|ocorrera|acontecera|realizar-se-a|pass(?:a|ou|ara)(?: +a +ser)?) +(?:no +dia|em|para(?: +o)?(?: +dia)?) +(?='.self::DATE.')' => '$1redesignada para o dia ',
        // Intimação para a audiência com dia e hora.
        '(\b(?:intim[a-z]+|cient[a-z]+|ciencia|notific[a-z]+)(?:-se)?(?: +(?:d?[ao]s?|e|seus|suas|partes?|autora?|reu?|requerid[ao]s?|requerentes?|testemunhas?|advogad[ao]s?|procurador(?:es)?))*? +(?:da|a|para|para +a) +audiencia\b(?:(?!realizad)[^.;\n\d]){0,60}?) +(?:(?:a +(?:ser +realizada|realizar-se)|que +(?:sera +realizada|se +realizara|ocorrera|acontecera)) +)?(?:no +dia|em) +(?='.self::DATE.',? +(?:as +)?\d{1,2} *(?::|h))' => '$1 designada para ',
    ];

    /** Audiência que já aconteceu, até o próximo ato da frase. */
    private const HELD = '\baudiencia\b(?:(?!\b(?:audiencia|ser|sera|seria|seja|nao|cancelada|(?:re)?design[a-z]+|agendada|marcada)\b)'.self::PHRASE.')*?\b(?:realizada|encerrada|(?:in)?frutifera|negativa|positiva)\b(?!,? +(?:por|na modalidade|de forma|via|no formato)\b)(?: *\([^)\n]*\)?)?'.self::UNTIL_ACT
        .'|\baudiencia\b(?:(?!\b(?:audiencia|cancelada|redesignada)\b)'.self::PHRASE.')*?\b(?:(?:foi|restou|resultou|ja) +(?:realizada|(?:in)?frutifera|frustrada|negativa)|realizou-se|ocorreu)\b'.self::UNTIL_ACT
        .'|\b(?:realizada|encerrada) +(?:a +)?audiencia\b'.self::UNTIL_ACT
        .'|\baudiencia\b[^.;]*?\bsituacao *: *(?:realizada|encerrada)\b';

    private const UNTIL_ACT = '(?:(?!\b(?:(?:re)?design[a-z]+|agendad[ao]|marcad[ao]|cancelad[ao]|cancelo|nova)\b)'.self::PHRASE.')*';

    /** Cancelamento ou redesignação de outra coisa: "cancelado o mandado", "cancelada a perícia". */
    private const CANCELS_OTHER = '\b(?:'.self::CANCELED.'|redesignad[ao]s?|redesignacao)(?= +(?:d?os? +(?!ato\b|dia\b|despacho\b)|d?as? +(?:'.self::OTHER_ACT.'|intimacao|citacao|penhora|distribuicao|restricao|anotacao|carta|guia|multa|nomeacao)\b)(?!'.self::PHRASE.'{0,80}\b(?:e|inclusive|bem +como) +d?a +audiencia))'
        .'|\b(?:despacho|mandado|alvara|oficio|leilao|prazo|processo|registro)\b[^.,;\n]{0,40}\bcancelados?\b';

    private const MOVED_TO = '\b(?:para|p\/)(?: +(?:(?:a +)?(?:sua +)?realizacao|ocorrer|ser +realizada))?(?: +(?:em|no|o|a))?(?: +(?:proximo|nov[ao]))?(?: +(?:dia|data(?: +de)?))?[\s:,]*$';

    private const RESCHEDULE = '(?:redesigno|redesigna-se|redesignacao|redesignad[ao]s?)';

    /** Data que a redesignação deixa para trás: "redesigno a audiência designada para …", "redesignada de …", "anteriormente marcada para …". */
    private const LEFT_DATE = '\b'.self::RESCHEDULE.'\b(?:,'.self::PHRASE.'{0,80}?,| +para +(?:o +)?(?:dia +)?'.self::DATE.'[^.;\n]{0,40}?,?)? +(?:d?[ao] +(?:data|dia|horario|hora|realizacao)(?: +e +(?:[ao] +)?(?:horario|hora))? +)?d?as? +(?:[a-z]+ +){0,2}?audiencia\b(?:(?!'.self::DATE.'|\b(?:fica|ficando|sendo|agora|ora|passando|passa)\b)'.self::PHRASE.')*?(?:\b(?:designad|agendad|marcad)as?\b(?:(?!\bpara\b|'.self::DATE.')'.self::PHRASE.')*?\b(?:para|p\/|em|no)|\bd[eo])(?: +[oa])?(?: +(?:dia|data(?: +de)?))?[\s:,]*$'
        .'|\baudiencia\b[^.;\n\d]{0,120}\b(?:ocorreria|aconteceria|realizaria|seria|estava|havia +sido|era)\b[^.;\n\d]{0,60}$'
        .'|\bredesignad[ao]s?[\s.:,-]+d[eo](?: +dia)?\s*$'
        .'|\bredesignacao +d[ae] +audiencia\b[\s.:,-]*d[eo](?: +dia)?\s*$'
        .'|\b(?:anteriormente|inicialmente|originalmente|originariamente|antes|previamente|anterior)\b(?:(?!redesign)[^\d\n.;]){0,50}$';

    /** "Audiência designada para … foi redesignada": a data ficou para trás. */
    private const LEFT_AFTER = '^(?:(?!'.self::DATE.'|\baudiencia\b|\ba +de\b)'.self::PHRASE.')*?\bredesignad[ao]s?\b';

    /** "Designo audiência para …". */
    private const JUST_SCHEDULED = '\b(?:designo|designa-se|fica +designada|agendo|agende-se)\b(?:(?!\b(?:cancel|redesign)|\bperito\b|'.self::DATE.')[^.;\n])*$';

    /** Destino da redesignação, mesmo depois da data antiga: "… de 10/03/2027 às 14h para o dia …". */
    private const NEW_DATE = '\bredesignad[ao]s?\b(?:(?!\b(?:designad|agendad|marcad))[^.;\n\d])*?(?:'.self::MOVED_TO.')|\bredesigna(?:d[ao]s?|cao) *[(:-] *$'
        .'|\b(?:redesigno|redesigna-se|redesignacao)\b(?:(?!\b(?:designad|agendad|marcad))[^.;\n\d])*?(?:'.self::MOVED_TO.'|\b(?:em|[no]o? +dia)\s*$)'
        .'|\b'.self::RESCHEDULE.'\b(?:'.self::PHRASE.'|\.(?= +de +\d))*?'.self::DATE.'(?:(?!'.self::DATE.'|\b(?:designad|agendad|marcad))'.self::PHRASE.')*?'.self::MOVED_TO
        .'|\b(?:fica|ficando|sendo|passando +a +ser) +(?:designad|agendad|marcad)as? +'.self::MOVED_TO
        .'|\bnov[ao] +(?:data|dia|audiencia)\b[^.;\n\d]{0,60}$';

    /** Outro ato citado com a audiência: "audiência de instrução e inspeção judicial", "audiência após a perícia". */
    private const WITH_OTHER_ACT = '\baudiencia(?: +[a-z]+){0,6}? +(?:e|com|apos|depois|antes)(?: +d?as?)? +(?:'.self::OTHER_ACT.')\b[^.;\n\d]*$';

    /** `\b` do JavaScript sem a flag u: o modificador u do PHP tornaria a fronteira de palavra sensível a letras não ASCII. */
    private const WORD_BOUNDARY = '(?:(?<![A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])(?![A-Za-z0-9_]))';

    private static function re(string $source, string $flags = ''): string
    {
        return '~'.str_replace('\b', self::WORD_BOUNDARY, $source).'~uD'.$flags;
    }

    private static function test(string $source, string $subject): bool
    {
        return (bool) preg_match(self::re($source), $subject);
    }

    /** @return array<int, string|null>|null */
    private static function match(string $source, string $subject, string $flags = ''): ?array
    {
        return preg_match(self::re($source, $flags), $subject, $match, PREG_UNMATCHED_AS_NULL) ? $match : null;
    }

    /** Ocorrências em ordem, com `index` em caracteres (como em JS) e grupos não casados como null. @return list<array<int|string, mixed>> */
    private static function matchAll(string $source, string $subject): array
    {
        $out = [];
        preg_match_all(self::re($source), $subject, $matches, PREG_SET_ORDER | PREG_OFFSET_CAPTURE | PREG_UNMATCHED_AS_NULL);
        foreach ($matches as $set) {
            $row = ['index' => mb_strlen(substr($subject, 0, $set[0][1]), 'UTF-8')];
            foreach ($set as $group => [$value]) {
                $row[$group] = $value;
            }
            $out[] = $row;
        }

        return $out;
    }

    private static function replace(string $source, string $replacement, string $subject): string
    {
        return preg_replace(self::re($source), $replacement, $subject) ?? $subject;
    }

    private static function normalize(string $text): string
    {
        return mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($text, Normalizer::FORM_D)), 'UTF-8');
    }

    /** Mantém as quebras entre título e descrição e decodifica entidades usadas pelos tribunais. */
    public static function courtMovementText(string $html): string
    {
        $text = (string) preg_replace('~<br\s*\/?>|<\/(?:p|div|li|h\d)>~iu', "\n", $html);
        $text = (string) preg_replace('~<[^>]*>~u', ' ', $text);
        $text = (string) preg_replace_callback('~&(#x[0-9a-f]+|#[0-9]+|\w+);~iu', static function (array $m): string {
            $whole = $m[0];
            $entity = $m[1];
            if ($entity[0] !== '#') {
                return self::ENTITIES[mb_strtolower($entity, 'UTF-8')] ?? $whole;
            }
            $code = strtolower($entity[1]) === 'x' ? hexdec(substr($entity, 2)) : (float) substr($entity, 1);
            if (! ($code > 0 && $code <= 0x10FFFF) || ($code >= 0xD800 && $code <= 0xDFFF)) {
                return $whole;
            }

            return (string) mb_chr((int) $code, 'UTF-8');
        }, $text);
        $text = (string) preg_replace('~[\t ]+~u', ' ', $text);
        $text = (string) preg_replace('~ *\n *~u', "\n", $text);

        return Js::trim($text);
    }

    private static function civilDate(string $day, string $month, string $year): ?string
    {
        $iso = $year.'-'.str_pad($month, 2, '0', STR_PAD_LEFT).'-'.str_pad($day, 2, '0', STR_PAD_LEFT);
        $y = (int) $year;

        return $y >= 2000 && $y <= 2199 && checkdate((int) $month, (int) $day, $y) ? $iso : null;
    }

    /** Uma só forma para as datas, os horários e os nomes dos atos; tira o que o texto só supõe, nega ou relata. */
    private static function canonical(string $text): string
    {
        // Linha quebrada no meio da frase.
        $n = self::normalize((string) preg_replace('~\n(?=\p{Ll})~u', ' ', preg_split('~\n\s*Movimentado por:~iu', $text, 2)[0]));
        $n = self::replace(self::SPELLED, '$1', self::replace(self::ABBREVIATION, '$1 ', $n));
        $n = (string) preg_replace_callback(self::re(self::DATE_PATTERN), static function (array $m): string {
            $date = match (true) {
                $m[1] !== null => self::civilDate($m[1], $m[2], $m[3]),
                $m[4] !== null => self::civilDate($m[6], $m[5], $m[4]),
                default => self::civilDate($m[7], (string) (array_search($m[8], self::MONTHS, true) + 1), $m[9]),
            };

            return $date ?? $m[0];
        }, $n, flags: PREG_UNMATCHED_AS_NULL);
        foreach (self::FORMATS as $source => $replacement) {
            $n = self::replace($source, $replacement, $n);
        }
        $n = self::blank(self::NOT_CHANGED, $n);
        foreach (self::SYNONYMS as $source => $replacement) {
            $n = self::replace($source, $replacement, $n);
        }

        return self::blank(self::CANCELS_OTHER, self::blank(self::HELD, self::blank(self::NEGATED, $n)));
    }

    private static function near(string $n, string $signal): bool
    {
        return self::test("audiencia[^.;]{0,180}\\b(?:$signal)\\b|\\b(?:$signal)\\b[^.;]{0,180}audiencia", $n);
    }

    private static function detectEvent(string $text): ?string
    {
        if (! self::test('\baudiencia\b', $text)) {
            return null;
        }
        if (self::near($text, self::RESCHEDULED) || self::test(self::ALONE.'redesign(?:ad[ao]|o|a-se|acao)(?: *[:-]| +(?:para|em)\b)(?!'.self::PHRASE.'*\b(?:'.self::OTHER_ACT.')\b)', $text)) {
            return 'RESCHEDULED';
        }
        if (self::near($text, self::CANCELED) || self::test(self::ALONE.'cancelada\b(?! +[ao]s? )', $text)) {
            return 'CANCELED';
        }

        return self::near($text, self::SCHEDULED) ? 'SCHEDULED' : null;
    }

    /** Apaga os trechos sem mudar a posição do resto do texto. */
    private static function blank(string $source, string $subject): string
    {
        return preg_replace_callback(self::re($source), static fn (array $m): string => str_repeat(' ', mb_strlen($m[0], 'UTF-8')), $subject) ?? $subject;
    }

    /**
     * Sem contexto de agendamento (score < 10) a data é descartada: melhor sugerir sem data do que com a data errada.
     *
     * @param  array<int, array<string, mixed>>  $dates
     * @return array<string, mixed>|null
     */
    private static function bestDate(array $dates): ?array
    {
        $eligible = array_values(array_filter($dates, static fn (array $date) => $date['score'] >= 10));
        usort($eligible, static fn (array $a, array $b) => ($b['moved'] <=> $a['moved']) ?: ($b['score'] <=> $a['score']) ?: ($a['index'] <=> $b['index']));

        return $eligible[0] ?? null;
    }

    /** @return list<string> */
    private static function hearingKinds(string $n): array
    {
        return array_values(array_filter(array_keys(self::HEARING_KINDS), static fn (string $kind) => self::test($kind, $n)));
    }

    /** @return list<string> */
    private static function namedKinds(string $n): array
    {
        $names = array_column(self::matchAll(self::HEARING_NAME, $n), 0);
        $named = implode("\n", array_filter($names, static fn (string $name) => str_starts_with($name, 'audiencia')));
        $kinds = [...self::hearingKinds(implode("\n", $names)), ...array_values(array_filter(array_keys(self::NAMED_KINDS), static fn (string $kind) => self::test($kind, $named)))];

        return in_array('encerramento de instruc', $kinds, true) ? array_values(array_diff($kinds, ['instruc'])) : $kinds;
    }

    /** @param list<string> $a @param list<string> $b */
    private static function disjoint(array $a, array $b): bool
    {
        $same = static fn (string $kind): string => ['mediac' => 'conciliac', 'encerramento de instruc' => 'instruc'][$kind] ?? $kind;

        return $a !== [] && $b !== [] && array_intersect(array_map($same, $a), array_map($same, $b)) === [];
    }

    private static function slice(string $n, int $from, ?int $to = null): string
    {
        return mb_substr($n, $from, $to === null ? null : max(0, $to - $from), 'UTF-8');
    }

    /** Fim da frase; o ponto antes de um algarismo é de data ou horário. */
    private static function phraseEnd(string $n, int $from): int
    {
        $ends = self::matchAll('[.;\n](?!\d)', self::slice($n, $from));

        return $ends === [] ? mb_strlen($n, 'UTF-8') : $from + $ends[0]['index'];
    }

    /**
     * Audiência alcançada pelo cancelamento que vem depois do ato: a própria ("SELF"), salvo se o texto aponta outra.
     *
     * @param  array<string, mixed>  $chosen
     * @param  list<array{index: int, end: int}>  $cancels
     * @param  array<int, array<string, mixed>>  $linked
     */
    private static function canceledAfter(string $n, int $start, array $chosen, bool $order, array $cancels, array $linked): ?string
    {
        $cancel = array_find($cancels, static fn (array $row) => $row['index'] > $chosen['index']);
        if ($cancel === null) {
            return null;
        }
        $object = self::test('^'.self::CANCEL_OBJECT.'(?:audiencia|de|d[ao]|anterior|outra|sessao)\b', self::slice($n, $cancel['end'], $cancel['end'] + 160));
        $subjects = self::matchAll('\baudiencia\b|\ba +(?:de|d[ao]|anterior)\b', self::slice($n, $chosen['end'], $cancel['index']));
        if (! $object && $subjects === []) {
            return 'SELF';
        }
        $from = $object ? $cancel['index'] : $chosen['end'] + $subjects[count($subjects) - 1]['index'];
        $to = $object ? self::phraseEnd($n, $cancel['end']) : $cancel['index'];
        $canceled = self::slice($n, $from, $to);

        return ($order && $object)
            || self::test('\banterior\b', $canceled)
            || self::disjoint(self::namedKinds($canceled), self::namedKinds(self::slice($n, $start, $chosen['index'])))
            || array_any($linked, static fn (array $date) => $date['index'] >= $from && $date['index'] < $to && $date['date'] !== $chosen['date']) ? 'OTHER' : 'SELF';
    }

    /**
     * Audiência que o andamento marca além da que cancela. `text` é o trecho da nova e `rest`, o da cancelada; sem data
     * ("designo nova audiência em data oportuna"), só `rest` volta e o andamento continua um cancelamento.
     *
     * @param  array<int, array<string, mixed>>  $dates
     * @return array{chosen: ?array<string, mixed>, previous: ?array<string, mixed>, replaces: bool, start: int, end: int, text: string, rest: string}|null
     */
    private static function findNewHearing(string $n, array $dates): ?array
    {
        $length = mb_strlen($n, 'UTF-8');
        // Cancelamentos de audiência: "cancelada a perícia" não conta.
        $cancels = [];
        foreach (self::matchAll('\b(?:'.self::CANCELED.')\b', $n) as $match) {
            $end = $match['index'] + mb_strlen($match[0], 'UTF-8');
            if (! self::test('^'.self::CANCEL_OBJECT.'(?:'.self::OTHER_ACT.')\b', self::slice($n, $end, $end + 160))) {
                $cancels[] = ['index' => $match['index'], 'end' => $end];
            }
        }
        // A data da cancelada é a que o texto liga à audiência; "cancelada em" e "no dia" datam o próprio ato.
        $linked = array_values(array_filter($dates, static function (array $date) use ($n): bool {
            $before = self::slice($n, max(0, $date['index'] - 120), $date['index']);

            return ! $date['kept']
                && $date['score'] > -30
                && ($date['strong'] || $date['left'] || ! self::test(self::ACT_DAY, $before))
                && ($date['score'] >= 10 || $date['left'] || self::test('(?:audiencia|'.self::CANCELED_OTHER.')[^.;\n]*$', $before));
        }));
        $undated = null;
        foreach (self::matchAll(self::NEW_HEARING, $n) as $act) {
            $start = $act['index'];
            $after = $start + mb_strlen($act[0], 'UTF-8');
            // "Designo perito", "nova data para a perícia": outro ato.
            if ($act[1] !== null) {
                $chosenAt = array_find($dates, static fn (array $date) => $date['index'] >= $after)['index'] ?? $length;
                $object = self::slice($n, $after, min($chosenAt, self::phraseEnd($n, $after)));
                if (self::test('^(?:nova|outra)', $act[1])
                    ? self::test('^ +(?:para|d[ae])\b[^,]{0,30}\b(?:'.self::OTHER_ACT.')\b', $object)
                    : ! self::test(self::ORDER_HEARING, $object)) {
                    continue;
                }
            }
            // "Cancelo a audiência designada para": o particípio só descreve a cancelada.
            $named = $start + (str_starts_with($act[0], 'a ') ? 2 : 0);
            if (self::test('^(?:(?:nova |outra )?(?:audiencia|data)|a de)\b(?!.*\b(?:fica|foi)\b)', $act[0]) && self::test(self::CANCELS_NEXT, self::slice($n, max(0, $named - 200), $named))) {
                continue;
            }
            // O trecho da nova termina na frase do cancelamento seguinte.
            $next = array_find($cancels, static fn (array $row) => $row['index'] >= $after)['index'] ?? $length;
            $phrases = $next < $length ? self::matchAll('[.;\n](?!\d)', self::slice($n, $start, $next)) : [];
            $end = $phrases !== [] ? $start + $phrases[count($phrases) - 1]['index'] : $next;
            $text = self::slice($n, $start, $end);
            $rest = self::slice($n, 0, $start).' '.self::slice($n, $end);
            // "Será designada nova data. A audiência ocorreria no dia…": a data é a da cancelada.
            $chosen = self::bestDate(array_filter($dates, static fn (array $date) => $date['index'] >= $start && $date['index'] < $end
                && ! $date['kept'] && ! $date['left'] && ! self::test(self::HEARING_HISTORY, self::slice($n, $after, $date['index']))));
            if ($chosen === null) {
                if ($act[1] !== null) {
                    $undated ??= $rest;
                }

                continue;
            }
            $canceled = self::canceledAfter($n, $start, $chosen, $act[1] !== null, $cancels, $linked);
            if ($canceled === 'SELF') {
                continue;
            }
            $older = array_values(array_filter($linked, static fn (array $date) => $date['index'] < $start || $date['index'] >= $end));
            usort($older, static fn (array $a, array $b) => ($b['score'] <=> $a['score']) ?: ($a['index'] <=> $b['index']));
            $previous = $older[0] ?? array_find($dates, static fn (array $date) => $date['left'] && $date['index'] >= $start && $date['index'] < $end);
            $other = self::disjoint(self::namedKinds($text), self::namedKinds($rest));
            // Sem ordem expressa, "designada" pode ser só a história da audiência cancelada.
            $certain = $act[1] !== null || $cancels === [] || $canceled === 'OTHER' || (($act[2] ?? $act[3]) !== null && $cancels[0]['index'] < $start);
            if (! $certain && ! $other && ($previous === null || $previous['date'] === $chosen['date'])) {
                continue;
            }
            // De outro tipo, a nova não é a cancelada em outra data: alterar aquela na agenda deixaria o título errado.
            $replaces = ! $other && (self::test('\baudiencia\b|'.self::CANCELED_OTHER, $rest) || self::test('\bredesignad', $text));

            return ['chosen' => $chosen, 'previous' => $replaces ? $previous : null, 'replaces' => $replaces, 'start' => $start, 'end' => $end, 'text' => $text, 'rest' => $rest];
        }

        return $undated === null ? null : ['chosen' => null, 'previous' => null, 'replaces' => false, 'start' => 0, 'end' => $length, 'text' => '', 'rest' => $undated];
    }

    private static function readTime(string $value, bool $anchored = false): ?string
    {
        $match = self::match($anchored ? self::ANCHORED_TIME : self::LOOSE_TIME, $value);
        if ($match === null) {
            return null;
        }
        $hour = (int) $match[1];
        $minute = (int) ($match[2] ?? $match[3] ?? 0);

        return $hour < 24 && $minute < 60 ? str_pad((string) $hour, 2, '0', STR_PAD_LEFT).':'.str_pad((string) $minute, 2, '0', STR_PAD_LEFT) : null;
    }

    private static function field(string $text, string $label, int $max): ?string
    {
        $match = self::match('(?:^|[\n.;])\s*(?:'.$label.')\s*[:\-]\s*([^\n;]+)', $text, 'i');

        return $match === null ? null : mb_substr(Js::trim($match[1]), 0, $max);
    }

    /**
     * Uma data só vira data da audiência quando o texto a apresenta como agendamento ("agendada para",
     * "Data:", "às 14h"…); datas de registro, publicação, prazo e de eventos referidos são descartadas.
     *
     * @return array{event: string, title: string, date: ?string, time: ?string, previousDate: ?string, previousTime: ?string, modality: ?string, meetingUrl: ?string, location: ?string, rule: string, confidence: float}|null
     */
    public static function detectCourtHearing(string $contentHtml): ?array
    {
        $text = self::courtMovementText($contentHtml);
        $n = self::canonical($text);
        if (! self::test('\baudiencia\b', $n)) {
            return null;
        }
        // Pedidos e hipóteses não confirmam uma alteração da pauta.
        if (self::test(self::REQUEST.'[^.\n]{0,100}(?:cancel|redesign|agend|design)', $n)
            && ! self::test('(?:fica|foi|restou)\s+(?:a\s+audiencia\s+)?(?:cancelada|redesignada|designada|agendada)|\b(?:designo|redesigno|cancelo)\b', $n)) {
            return null;
        }
        $n = self::blank(self::REQUEST.'[^.;\n]{0,60}?\b(?:'.self::CHANGE.')\b', $n);
        $references = [];
        foreach (self::matchAll(self::REFERENCE, $n) as $match) {
            $references[] = [$match['index'], $match['index'] + mb_strlen($match[0], 'UTF-8')];
        }
        $inReference = static function (int $index) use ($references): bool {
            foreach ($references as [$start, $end]) {
                if ($index >= $start && $index < $end) {
                    return true;
                }
            }

            return false;
        };
        // O ato precisa estar no próprio andamento; um evento só referido é a repetição de outro andamento
        // e só conta quando traz explicitamente a data agendada.
        $ownEvent = self::detectEvent(self::replace(self::REFERENCE, ' ', $n));
        $mainEvent = $ownEvent ?? self::detectEvent($n);
        if ($mainEvent === null) {
            return null;
        }

        $ownText = self::blank(self::REFERENCE, $n);
        $cancels = $ownEvent !== null && self::near($ownText, self::CANCELED);
        $dates = [];
        foreach (self::matchAll('\b'.self::DATE.'\b', $n) as $match) {
            $date = $match[0];
            if (self::civilDate(substr($date, 8), substr($date, 5, 2), substr($date, 0, 4)) === null) {
                continue;
            }
            $index = $match['index'];
            $end = $index + mb_strlen($match[0], 'UTF-8');
            $start = max(0, $index - 120);
            $before = mb_substr($n, $start, $index - $start, 'UTF-8');
            $after = mb_substr($n, $end, 40, 'UTF-8');
            $lead = self::slice($n, max(0, $index - 400), $index);
            $rest = self::slice($n, $end, $end + 200);
            // "Situação: Redesignada" num andamento de redesignação fala da data nova.
            $left = self::test(self::LEFT_DATE, $lead) || (self::test(self::LEFT_AFTER, $rest) && self::test('\baudiencia\b[^.;]*$', $lead) && ! (self::test('redesign', $lead) && self::test('^[^.;\n]*\bsituacao\b', $rest)));
            // Data para a qual a audiência mudou: vale mais que a data que o texto só relembra.
            $moved = ! $left && self::test(self::NEW_DATE, $lead);
            $context = null;
            foreach (self::DATE_CONTEXTS as $candidate) {
                if (self::test($candidate['pattern'], $before)) {
                    $context = $candidate;
                    break;
                }
            }
            $score = $context['score'] ?? 0;
            $strong = $context !== null && $context['score'] >= 20;
            $timed = self::test(self::TIME_AFTER, $after);
            if ($timed) {
                $score += 10;
            }
            // "DESIGNADA(03/11/2026 14:19:24)": data e hora com segundos registram quando o ato entrou no sistema.
            if (self::test(self::STAMP_AFTER, $after) && ! $strong) {
                $score -= 40;
            }
            if (self::test('(?:anterior|original|inicialmente|(?:data|dia) inicial|antes)[^\d]{0,35}$', $before)) {
                $score -= 20;
            }
            if (! $moved && self::test(self::NOT_HEARING_DATE, $before) && ! self::test(self::HEARING_SCHEDULED_FOR, $before)) {
                $score -= 30;
            }
            if ($inReference($index)) {
                $score -= 20;
            }
            $phrase = self::slice($ownText, max(0, $index - 200), $index);
            if (! $cancels && ((self::test(self::OTHER_ACT_DATE, $phrase) && ! self::test(self::WITH_OTHER_ACT, $phrase))
                || (self::test('\bdesigno\b(?:(?!audiencia)[^.;\n]){0,40}$', $phrase) && self::test(self::FOR_OTHER_ACT, self::slice($ownText, $end, $end + 120))))) {
                $score -= 100;
            }
            if ($cancels) {
                $order = self::match(self::LAST_ORDER, $phrase);
                if (self::test(self::OTHER_ACT_DATE, $phrase) || self::test(self::DOCUMENT_DATE, $phrase) || ($order !== null && (! self::test(self::ORDER_HEARING, (string) $order[1])
                    || (! str_contains((string) $order[1], 'audiencia') && self::test(self::FOR_OTHER_ACT, self::slice($ownText, $end, $end + 120)))))) {
                    $score -= 100;
                }
            }
            $dates[] = [
                'date' => $date, 'index' => $index, 'end' => $end, 'score' => $score, 'strong' => $strong, 'rule' => $context['rule'] ?? ($timed ? 'HORARIO' : 'SEM_CONTEXTO'),
                'left' => $left,
                // "Redesigno a audiência designada no evento 12 para …": não dá para saber se a data é a antiga ou a nova.
                'ambiguous' => self::test('\b(?:designad|agendad|marcad)as?\b(?! +(?:para|p\/|em|no +dia)\b)[^;\n]*$', $lead),
                'moved' => $moved,
                'hearing' => self::test(self::HEARING_DATE, $before) && ($strong || ! self::test(self::ACT_DAY, $before)),
                'kept' => self::test(self::KEPT_BEFORE, $before) || self::test(self::KEPT_AFTER, mb_substr($n, $end, 90, 'UTF-8')),
            ];
        }

        $renewed = $cancels
            ? self::findNewHearing($ownText, array_filter($dates, static fn (array $date) => ! $inReference($date['index'])))
            : null;
        $isNew = $renewed !== null && $renewed['chosen'] !== null;
        $event = ! $isNew ? $mainEvent : ($renewed['replaces'] ? 'RESCHEDULED' : 'SCHEDULED');
        $eligible = match (true) {
            $isNew => [],
            $event === 'CANCELED' => array_filter($dates, static fn (array $date) => ! $date['kept'] && ! ($date['moved'] && ! self::test('^[^.;\n]*\bcancelad', self::slice($n, $date['end'], $date['end'] + 200)))),
            $event === 'RESCHEDULED' => array_filter($dates, static fn (array $date) => ! $date['left']),
            default => $dates,
        };
        // No cancelamento, a data da própria audiência vale mais que outra citada no texto.
        $chosen = $renewed['chosen'] ?? ($event === 'CANCELED' ? self::bestDate(array_filter($eligible, static fn (array $date) => $date['hearing'])) : null) ?? self::bestDate($eligible);
        // Redesignação sem a data nova: a audiência saiu da data antiga, que nunca é dada como a nova.
        if ($event === 'RESCHEDULED' && $chosen === null) {
            $chosen = array_find($dates, static fn (array $date) => $date['left'] && ! $date['ambiguous'] && $date['score'] > -30);
            $event = $chosen === null ? $event : 'CANCELED';
        }
        // Quem designa a audiência não a cancela no mesmo ato: o cancelamento sem outra data é só hipótese ("não citado o réu, redesigne-se").
        $until = self::slice($n, 0, $chosen['index'] ?? 0);
        if (! $isNew && self::test(self::JUST_SCHEDULED, $until) && ! self::test('\b(?:cancel|redesign)', $until)) {
            $event = 'SCHEDULED';
        }
        if ($ownEvent === null && ! ($chosen['strong'] ?? false)) {
            return null;
        }
        // Tipo e modalidade são os da audiência sugerida, não os da outra citada no andamento.
        $own = $isNew ? $renewed['text'] : ($renewed !== null && $event === 'CANCELED' ? $renewed['rest'] : $n);
        $nextDate = null;
        if ($chosen !== null) {
            foreach ($dates as $date) {
                if ($date['index'] > $chosen['index']) {
                    $nextDate = $date;
                    break;
                }
            }
        }

        // O horário segue a data escolhida; sem data, só vale um horário apresentado como tal ("às 14h", "horário: 14:00").
        // Sem data, o horário que acompanha uma data descartada (registro, expedição) também é descartado.
        if ($chosen !== null) {
            $limit = min($nextDate['index'] ?? mb_strlen($n, 'UTF-8'), $renewed['end'] ?? mb_strlen($n, 'UTF-8'), $chosen['end'] + 140);
            $timeText = mb_substr($n, $chosen['end'], max(0, $limit - $chosen['end']), 'UTF-8');
            $time = self::readTime($timeText, true) ?? self::readTime($timeText);
        } else {
            $value = $n;
            foreach ($dates as $date) {
                $blank = max(0, min(mb_strlen($value, 'UTF-8'), $date['end'] + 40) - $date['index']);
                $value = mb_substr($value, 0, $date['index'], 'UTF-8').str_repeat(' ', $blank).mb_substr($value, $date['end'] + 40, null, 'UTF-8');
            }
            $time = self::readTime(self::replace(self::REFERENCE, ' ', $value));
        }

        $previous = $isNew ? $renewed['previous'] : null;
        if (! $isNew && $event === 'RESCHEDULED' && $chosen !== null) {
            $previous = array_find($dates, static fn (array $date) => $date['left'] && $date['score'] > -30);
            foreach ($previous === null ? $dates : [] as $date) {
                if ($date['index'] < $chosen['index'] && $date['score'] > -30 && ($date['strong'] || $date['hearing'])) {
                    $previous = $date;
                }
            }
        }
        $previousTime = null;
        if ($previous !== null && $chosen !== null) {
            $until = $previous['end'] + 140;
            if ($previous['index'] < $chosen['index']) {
                $until = $isNew ? min($renewed['start'], $until) : $chosen['index'];
            }
            $between = mb_substr($n, $previous['end'], max(0, $until - $previous['end']), 'UTF-8');
            $previousTime = self::readTime($between, true) ?? self::readTime($between);
        }

        // O tipo que acompanha o nome da audiência vale mais que uma menção solta no texto.
        $kinds = self::namedKinds($own) ?: ($isNew ? self::namedKinds($renewed['rest']) : []) ?: self::hearingKinds($own) ?: ($isNew ? self::hearingKinds($renewed['rest']) : []);
        $title = $kinds !== [] ? [...self::HEARING_KINDS, ...self::NAMED_KINDS][$kinds[0]] : 'Audiência';
        $meetingUrl = self::match('https?:\/\/[^\s<>"\']+', $text, 'i');
        $modality = self::test('hibrid', $own) ? 'HIBRIDO'
            : (self::test('videoconfer|telepresencial|\bvirtual\b|\bremota\b|\bonline\b', $own) ? 'VIRTUAL'
                : (self::test('presencial', $own) ? 'PRESENCIAL' : null));
        $context = $chosen === null ? 'SEM_DATA' : ($ownEvent !== null ? $chosen['rule'] : 'REFERENCIA');
        if ($chosen === null) {
            $confidence = $event === 'CANCELED' ? 0.6 : 0.4;
        } else {
            $base = $chosen['score'] >= 30 ? 0.85 : ($chosen['score'] >= 20 ? 0.75 : 0.55);
            $confidence = min(0.95, $base + ($time !== null ? 0.05 : 0) - ($ownEvent !== null ? 0 : 0.15));
        }

        return [
            'event' => $event,
            'title' => $title,
            'date' => $chosen['date'] ?? null,
            'time' => $time,
            'previousDate' => $previous['date'] ?? null,
            'previousTime' => $previousTime,
            'modality' => $modality,
            'meetingUrl' => $meetingUrl === null ? null : mb_substr((string) preg_replace('/[.,;)]+$/D', '', $meetingUrl[0]), 0, 2000),
            'location' => self::field($text, 'local|endere[çc]o', 300),
            'rule' => "$event/$context",
            'confidence' => floor($confidence * 100 + 0.5) / 100,
        ];
    }
}
