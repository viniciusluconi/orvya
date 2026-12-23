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
    private const NOT_HEARING_DATE = '(?:(?:publicacao|disponibilizacao|assinatura|expedicao|intimacao|leitura|ciencia|juntada|registro|protocolo|envio|decurso|prazo|evento|movimentacao|cumprimento)\b[^\d\n]{0,35}|(?:expedid|juntad|publicad|disponibilizad|certificad|registrad|assinad|protocolad|enviad|lavrad|recebid|cumprid|lid|confirmad|decorrid|intimad|cientificad|realizad|ocorrid|encerrad|inserid|cadastrad)[ao]s?\s+em\s*|\bate\b[^\d\n]{0,20})$';

    /** "Ciência da audiência agendada para 18/12/2026": o texto diz que a data é a da audiência, não a da ciência. */
    private const HEARING_SCHEDULED_FOR = '\baudiencia\b[^.;\n\d]{0,80}\b(?:agendad|designad|marcad|redesignad|remarcad|reagendad|transferid|adiad)as?\s*(?:para|p\/)\s*:?\s*(?:o\s+)?(?:dia\s+)?$';

    /** Data para a qual a audiência mudou: na redesignação, vale mais que a data que o texto só relembra. */
    private const RESCHEDULED_FOR = '\b(?:(?:redesignad|remarcad|reagendad|transferid|adiad)[ao]s?\s*(?:para|p\/)|(?:redesigno|redesigna-se|remarco)\b[^\d\n]{0,80}\b(?:para|em|no dia|o dia))\s*:?\s*(?:o\s+)?(?:dia\s+)?$';

    /** Minutos depois do "h"; em "14 horas e 15 horas" o 15 é outra hora. */
    private const HOURS = 'h(?:oras)?(?:\s*(?:e\s+(?!\d{2}\s*h))?(\d{2})(?:\s*min(?:utos)?)?)?';

    /** Fim de um intervalo: "… às 15h", "… a 14:30", "… e 15h". */
    private const RANGE_END = '\s*(?:as|a|ate(?:\s+as)?|e(?:\s+as)?|-|–)\s*\d{1,2}\s*(?::\s*\d{2}|h)';

    /** Intervalo inteiro ("14h às 15h", "14 às 15h"): o horário da audiência é o do início. */
    private const RANGE = '\d{1,2}\s*(?::\s*\d{2}|h(?:oras)?(?:\s*(?:e\s+)?\d{2}(?:\s*min(?:utos)?)?)?)?(?:\s*h(?:oras)?)?'.self::RANGE_END;

    /** Horário que sucede a data ("às 16:30", ", 14h", " 9 horas"); horários com segundos são carimbos de registro. */
    private const TIME_AFTER = '^\s*(?:[,\-–]\s*)?(?:(?:(?:as|das|a partir das|horario|hora|hs?)\s*:?\s*)?\d{1,2}\s*(?::\s*\d{2}|h)(?!\s*:\s*\d)|(?:(?:as|das|de|entre(?:\s+as)?)\s+)?'.self::RANGE.')';

    private const STAMP_AFTER = '^\s*\)?\s*\d{1,2}:\d{2}:\d{2}';

    /** Trecho que só repete outro evento do processo: "Referente ao evento (seq. 50) …", "Referente à Mov. …". */
    private const REFERENCE = 'referente (?:ao|a|a\s+o)\s+(?:evento|mov(?:imentacao|imento)?\.?|seq)[^\n]*';

    /** Frase que nega o ato, até o fim ou até outro ato ("Deixo de designar audiência de conciliação"), e a hipótese ("sob pena de cancelamento"). */
    private const NEGATED = '\b(?:nao|nao sera|nao foi|deixo de)\s+(?:realizar|designar|redesignar|cancelar|agendar|designada|redesignada|cancelada|agendada)\b(?:(?!\b(?:mas|porem|fica|designo|redesigno|remarco|agendo|cancelo|designa-se|redesigna-se|agende-se|cancela-se)\b)(?:\bart\.|\.(?=\d)|[^.;\n]))*+|\b(?:sob pena|em caso|na hipotese) de (?:cancelamento|redesignacao)\b';

    private const RESCHEDULED = 'redesignad[ao]s?|redesignacao|redesigno|redesigna-se|remarcad[ao]s?|remarcacao|remarco|reagendad[ao]s?|adiad[ao]s?';

    private const CANCELED = 'cancelad[ao]s?|cancelamento|cancelo|cancela-se|desmarcad[ao]s?|tornada sem efeito|torno sem efeito';

    private const SCHEDULED = 'designad[ao]s?|designacao|designo|designa-se|agendad[ao]s?|agendamento|agendar|agende-se|marcad[ao]s?|sera realizada|realizar-se-a';

    /** "Cancelada a audiência redesignada para…": o particípio só descreve a audiência cancelada. */
    private const CANCELED_RESCHEDULED = '\b((?:'.self::CANCELED.') +a +audiencia(?: +(?:e +julgamento|(?!e\b)[a-z]+)){0,8}? +)(?:redesignad|remarcad|reagendad|adiad)(as?)\b';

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
    private const NEW_HEARING = '\b('.self::ORDER.'|(?:nova|outra) (?:audiencia|data))\b|\b((?:designad|agendad|marcad)as? +(?:a +|nova +|outra +)?audiencia)\b|\b(e +'.self::APPOINTED.')|\b(?:audiencia|a de)\b(?:(?!audiencia|'.self::OTHER_ACT.'| e +'.self::APPOINTED.')[^.;\n\d]){0,80}\b(?:designad|agendad|marcad)as? +(?:para|p\/)|[.;,\n] *'.self::APPOINTED;

    /** Data de outro ato: "perícia designada para", "decisão do dia". */
    private const OTHER_ACT_DATE = '\b(?:'.self::OTHER_ACT.')\b(?:(?!audiencia|'.self::CANCELED.')[^.,;\n\d]){0,60}(?:, *(?:ja +)?(?:designad|agendad|marcad)[ao]s? +[^.,;\n\d]{0,20})?$|\b(?:decisao|despacho|sentenca|peticao|oficio|certidao|portaria|manifestacao|requerimento)\b(?:(?!audiencia)[^.;\n\d]){0,40}\b(?:de|em|[dn]o dia)\s*$';

    /** O que está entre a última ordem da frase e a data. */
    private const LAST_ORDER = '\b(?:'.self::ORDER.')\b((?:(?!\b(?:'.self::ORDER.'|'.self::CANCELED.')\b)(?:[^.;\n]|\.(?=\d)))*)$';

    /** Ponto de abreviatura não termina a frase. */
    private const ABBREVIATION = '\b(arts?|dra?|sra?|exm[ao]|prof|des|fls)\.';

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

    /** Fato passado sobre a audiência: "A audiência ocorreria no dia…". */
    private const HEARING_HISTORY = '[.;\n](?!\d)[^.;\n]*\baudiencia\b[^.;\n]*\b(?:estava|era|havia|seria|ocorreria|aconteceria|anterior\w*|original\w*)\b';

    /** Audiência que o andamento mantém ao cancelar outra. */
    private const KEPT_BEFORE = '\b(?:mantida|mantenho) +a +(?:audiencia|de)\b(?:(?!cancel)[^.;\n]){0,100}$';

    private const KEPT_AFTER = '^[^.;,\n]{0,60}\b(?:fica|foi|esta|permanece) +mantida\b';

    private const DATE_PATTERN = '\b(\d{1,2})(?:\s*\.?\s*[º°]|o)?[/.\-](\d{1,2})[/.\-](\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})(?:\s*\.?\s*[º°]|o)?\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(\d{4})\b';

    private const ANCHORED_TIME = '^\s*(?:[,\-–]\s*)?(?:(?:as|a partir das|horario|hora|hs?)\s*:?\s*)?(\d{1,2})\s*(?::\s*(\d{2})(?::\d{2})?(?:\s*(?:h|horas))?|'.self::HOURS.'|(?='.self::RANGE_END.'))\b';

    private const LOOSE_TIME = '(?:(?:\bas|\bdas|\bhorario(?:\s+(?:de|das))?|\bhora|a partir das)\s*:?\s*|\b(?:de|entre(?:\s+as)?)\s+(?='.self::RANGE.'))(\d{1,2})\s*(?::\s*(\d{2})(?:\s*(?:h|horas))?|'.self::HOURS.'|(?='.self::RANGE_END.'))\b(?!\s*:\s*\d)';

    private const HEARING_KINDS = ['conciliac' => 'Audiência de conciliação', 'instruc' => 'Audiência de instrução e julgamento', '\buna\b' => 'Audiência una'];

    /** Nome da audiência com o tipo: "audiência de conciliação", "a de instrução"; "aguarde-se a instrução" não é uma audiência. */
    private const HEARING_NAME = '\b(?:audiencia|sessao|a +de|nova|data|'.self::ORDER.')\b(?:,? +(?:de|d?[ao]|e|para|nova|data|presencial|virtual|telepresencial|hibrida|inicial|preliminar|tentativa|conciliacao|mediacao|instrucao|julgamento|una)\b)+';

    private const ENTITIES = [
        'nbsp' => ' ', 'amp' => '&', 'lt' => '<', 'gt' => '>', 'quot' => '"', 'apos' => "'",
        'aacute' => 'á', 'agrave' => 'à', 'acirc' => 'â', 'atilde' => 'ã', 'auml' => 'ä',
        'eacute' => 'é', 'egrave' => 'è', 'ecirc' => 'ê', 'euml' => 'ë', 'iacute' => 'í', 'icirc' => 'î', 'iuml' => 'ï',
        'oacute' => 'ó', 'ograve' => 'ò', 'ocirc' => 'ô', 'otilde' => 'õ', 'ouml' => 'ö', 'uacute' => 'ú', 'uuml' => 'ü', 'ccedil' => 'ç',
        'ordf' => 'ª', 'ordm' => 'º', 'deg' => '°',
    ];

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
        return (string) preg_replace(self::re($source), $replacement, $subject);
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

    private static function near(string $n, string $signal): bool
    {
        return self::test("audiencia[^.;]{0,180}\\b(?:$signal)\\b|\\b(?:$signal)\\b[^.;]{0,180}audiencia", $n);
    }

    private static function detectEvent(string $text): ?string
    {
        if (! self::test('\baudiencia\b', $text)) {
            return null;
        }
        $n = self::replace(self::CANCELED_RESCHEDULED, '$1designad$2', $text);
        if (self::near($n, self::RESCHEDULED)) {
            return 'RESCHEDULED';
        }
        if (self::near($n, self::CANCELED)) {
            return 'CANCELED';
        }

        return self::near($n, self::SCHEDULED) ? 'SCHEDULED' : null;
    }

    /** Apaga os trechos sem mudar a posição do resto do texto. */
    private static function blank(string $source, string $subject): string
    {
        return (string) preg_replace_callback(self::re($source), static fn (array $m): string => str_repeat(' ', mb_strlen($m[0], 'UTF-8')), $subject);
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
        return self::hearingKinds(implode("\n", array_column(self::matchAll(self::HEARING_NAME, $n), 0)));
    }

    /** @param list<string> $a @param list<string> $b */
    private static function disjoint(array $a, array $b): bool
    {
        return $a !== [] && $b !== [] && array_intersect($a, $b) === [];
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
                && ($date['strong'] || ! self::test(self::ACT_DAY, $before))
                && ($date['score'] >= 10 || self::test('(?:audiencia|'.self::CANCELED_OTHER.')[^.;\n]*$', $before));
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
                && ! $date['kept'] && ! self::test(self::HEARING_HISTORY, self::slice($n, $after, $date['index']))));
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
            $previous = $older[0] ?? null;
            $other = self::disjoint(self::namedKinds($text), self::namedKinds($rest));
            // Sem ordem expressa, "designada" pode ser só a história da audiência cancelada.
            $certain = $act[1] !== null || $cancels === [] || $canceled === 'OTHER' || (($act[2] ?? $act[3]) !== null && $cancels[0]['index'] < $start);
            if (! $certain && ! $other && ($previous === null || $previous['date'] === $chosen['date'])) {
                continue;
            }
            // De outro tipo, a nova não é a cancelada em outra data: alterar aquela na agenda deixaria o título errado.
            $replaces = ! $other && self::test('\baudiencia\b|'.self::CANCELED_OTHER, $rest);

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
        // A frase que nega o ato não diz nada sobre a pauta, mas não anula outro ato do mesmo andamento.
        $n = self::blank(self::NEGATED, self::replace(self::ABBREVIATION, '$1 ', self::normalize(preg_split('~\n\s*Movimentado por:~iu', $text, 2)[0])));
        if (! self::test('\baudiencia\b', $n)) {
            return null;
        }
        // Pedidos e hipóteses não confirmam uma alteração da pauta.
        if (self::test('\b(?:requer|requeiro|solicita|solicito|pedido de)\b[^.\n]{0,100}(?:cancel|redesign|agend|design)', $n)
            && ! self::test('(?:fica|foi|restou)\s+(?:a\s+audiencia\s+)?(?:cancelada|redesignada|designada|agendada)|\b(?:designo|redesigno|cancelo)\b', $n)) {
            return null;
        }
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
        foreach (self::matchAll(self::DATE_PATTERN, $n) as $match) {
            if ($match[1] !== null) {
                $date = self::civilDate($match[1], $match[2], $match[3]);
            } elseif ($match[4] !== null) {
                $date = self::civilDate($match[6], $match[5], $match[4]);
            } else {
                $date = self::civilDate($match[7], (string) (array_search($match[8], self::MONTHS, true) + 1), $match[9]);
            }
            if ($date === null) {
                continue;
            }
            $index = $match['index'];
            $end = $index + mb_strlen($match[0], 'UTF-8');
            $start = max(0, $index - 120);
            $before = mb_substr($n, $start, $index - $start, 'UTF-8');
            $after = mb_substr($n, $end, 40, 'UTF-8');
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
            if (self::test('(?:anterior|original|inicial|antes)[^\d]{0,35}$', $before)) {
                $score -= 20;
            }
            if (self::test(self::NOT_HEARING_DATE, $before) && ! self::test(self::HEARING_SCHEDULED_FOR, $before)) {
                $score -= 30;
            }
            if ($inReference($index)) {
                $score -= 20;
            }
            if ($cancels) {
                $phrase = self::slice($ownText, max(0, $index - 200), $index);
                $order = self::match(self::LAST_ORDER, $phrase);
                if (self::test(self::OTHER_ACT_DATE, $phrase) || ($order !== null && (! self::test(self::ORDER_HEARING, (string) $order[1])
                    || (! str_contains((string) $order[1], 'audiencia') && self::test(self::FOR_OTHER_ACT, self::slice($ownText, $end, $end + 120)))))) {
                    $score -= 100;
                }
            }
            $dates[] = [
                'date' => $date, 'index' => $index, 'end' => $end, 'score' => $score, 'strong' => $strong, 'rule' => $context['rule'] ?? ($timed ? 'HORARIO' : 'SEM_CONTEXTO'),
                // Nova data de uma redesignação ("redesignada para").
                'moved' => $mainEvent === 'RESCHEDULED' && self::test(self::RESCHEDULED_FOR, $before),
                'hearing' => self::test(self::HEARING_DATE, $before) && ($strong || ! self::test(self::ACT_DAY, $before)),
                'kept' => self::test(self::KEPT_BEFORE, $before) || self::test(self::KEPT_AFTER, mb_substr($n, $end, 90, 'UTF-8')),
            ];
        }

        $renewed = $cancels
            ? self::findNewHearing($ownText, array_filter($dates, static fn (array $date) => ! $inReference($date['index'])))
            : null;
        $isNew = $renewed !== null && $renewed['chosen'] !== null;
        $event = ! $isNew ? $mainEvent : ($renewed['replaces'] ? 'RESCHEDULED' : 'SCHEDULED');
        $eligible = $event === 'CANCELED' ? array_filter($dates, static fn (array $date) => ! $date['kept']) : $dates;
        // No cancelamento, a data da própria audiência vale mais que outra citada no texto.
        $chosen = $renewed['chosen'] ?? ($event === 'CANCELED' ? self::bestDate(array_filter($eligible, static fn (array $date) => $date['hearing'])) : null) ?? self::bestDate($eligible);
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
            foreach ($dates as $date) {
                if ($date['index'] < $chosen['index'] && $date['score'] > -30) {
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
        $title = $kinds !== [] ? self::HEARING_KINDS[$kinds[0]] : 'Audiência';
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
