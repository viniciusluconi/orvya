<?php

namespace App\Modules\Publications;

use App\Core\Shared\Dates;
use App\Core\Support\Js;
use App\Modules\Activities\HolidaysService;
use Illuminate\Support\Carbon;
use Normalizer;

/** Regras determinísticas de extração de prazos e datas a partir do texto das publicações (publication.rules.ts). */
final class PublicationRules
{
    /** Mesmo que `\s` do JavaScript: em PCRE sem UCP, `\s` só cobre ASCII. */
    private const JS_SPACE = '\s\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}';

    private const NUM_WORDS = [
        'um' => 1, 'uma' => 1, 'dois' => 2, 'duas' => 2, 'tres' => 3, 'quatro' => 4, 'cinco' => 5, 'seis' => 6, 'sete' => 7, 'oito' => 8, 'nove' => 9, 'dez' => 10, 'onze' => 11, 'doze' => 12, 'treze' => 13,
        'quatorze' => 14, 'catorze' => 14, 'quinze' => 15, 'dezesseis' => 16, 'dezessete' => 17, 'dezoito' => 18, 'dezenove' => 19, 'vinte' => 20, 'trinta' => 30, 'quarenta' => 40,
        'cinquenta' => 50, 'sessenta' => 60, 'setenta' => 70, 'oitenta' => 80, 'noventa' => 90, 'cem' => 100, 'cento' => 100, 'duzentos' => 200, 'trezentos' => 300,
    ];

    /** Palavras entre "prazo" e "de N dias" ("prazo comum e improrrogável de"); o destaque do texto no app usa as mesmas (publicationText.ts). */
    private const DEADLINE_KINDS = 'legal|comum|sucessivo|improrrogavel|maximo|peremptorio|preclusivo|fatal|impreterivel|simples|razoavel|suplementar|adicional|derradeiro|ultimo|final|processual|novo';

    /** Contagem em dias de calendário. */
    private const CALENDAR_DAYS = 'corridos|continuos|consecutivos|ininterruptos';

    private const DEADLINE_TOPICS = [
        ['/contesta/u', 'Prazo para contestação'],
        ['/replica/u', 'Prazo para réplica'],
        ['/contrarraz/u', 'Prazo para contrarrazões'],
        ['/embargos/u', 'Prazo para embargos'],
        ['/apela/u', 'Prazo para apelação'],
        ['/recurso|agravo/u', 'Prazo para recurso'],
        ['/especificar provas|especifica(c|ç)ao de provas|provas/u', 'Prazo para especificar provas'],
        ['/pagamento|pagar|deposit/u', 'Prazo para pagamento'],
        ['/emenda/u', 'Prazo para emendar a inicial'],
        ['/documento/u', 'Prazo para juntada de documentos'],
        ['/manifest/u', 'Prazo para manifestação'],
    ];

    private static function norm(string $s): string
    {
        return mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($s, Normalizer::FORM_D)), 'UTF-8');
    }

    /**
     * Como o prazo foi contado, para quem confere a sugestão.
     *
     * @param  array{published: Carbon, start: Carbon, due: Carbon, suspended: bool}  $deadline
     */
    private static function deadlineReason(int $days, bool $business, Carbon $base, array $deadline, bool $fromPublication): string
    {
        $br = static fn (Carbon $d) => $d->format('d/m/Y');
        $quote = $days === 1 ? '"prazo de 1 dia", contado' : "\"prazo de $days dias\", contados";
        $origin = $fromPublication
            ? "Data informada ({$br($base)}) tratada como a da publicação"
            : "Disponibilizada em {$br($base)} e publicada em {$br($deadline['published'])}";

        return "Publicação menciona $quote em dias ".($business ? 'úteis' : 'corridos').". $origin; contagem a partir de {$br($deadline['start'])} (CPC, art. 224), com os feriados nacionais e os do escritório"
            .($deadline['suspended'] ? ' e a suspensão de 20/12 a 20/01 (CPC, art. 220)' : '').'.';
    }

    /** Remove tags HTML (andamentos são armazenados em HTML sanitizado). */
    public static function stripHtml(string $html): string
    {
        $space = self::JS_SPACE;
        $out = (string) preg_replace("/<br[$space]*\\/?>/iu", "\n", $html);
        $out = (string) preg_replace('/<\/(p|div|li|h\d)>/iu', "\n", $out);
        $out = (string) preg_replace('/<[^>]+>/u', ' ', $out);
        $out = str_replace(['&nbsp;', '&amp;', '&lt;', '&gt;', '&quot;', '&#39;'], [' ', '&', '<', '>', '"', "'"], $out);

        return Js::trim((string) preg_replace('/[ \t]+/', ' ', $out));
    }

    /**
     * Datas (`YYYY-MM-DD`) não úteis para os anos informados, como conjunto.
     *
     * @param  list<int>  $years
     * @return array<string, true>
     */
    public static function holidaySet(string $tenantId, array $years): array
    {
        return app(HolidaysService::class)->holidaySet($years, $tenantId);
    }

    /** `str.slice(start, end)` com os índices do JavaScript (unidades UTF-16). */
    private static function jsSlice(string $s, int $start, int $end): string
    {
        $units = mb_convert_encoding($s, 'UTF-16LE', 'UTF-8');

        return mb_convert_encoding(substr($units, $start * 2, max(0, $end - $start) * 2), 'UTF-8', 'UTF-16LE');
    }

    /** Posição em unidades UTF-16 de um deslocamento em bytes. */
    private static function jsIndex(string $s, int $bytes): int
    {
        return Js::length(substr($s, 0, $bytes));
    }

    /** `new Date('AAAA-MM-DDT00:00:00.000Z')`: mês ou dia fora de 1..12 e 1..31 é inválido, mas 31/02 avança para março. */
    private static function jsDate(string $iso): ?Carbon
    {
        [$year, $month, $day] = array_map('intval', explode('-', $iso));
        if ($month < 1 || $month > 12 || $day < 1 || $day > 31) {
            return null;
        }

        return Carbon::create($year, $month, 1, 0, 0, 0, 'UTC')->addDays($day - 1);
    }

    /** Instante (data + hora) no fuso de Brasília (UTC-3 fixo) → ISO UTC. */
    private static function spInstant(Carbon $date, int $hh, int $mm): string
    {
        return $date->copy()->addHours($hh + 3)->addMinutes($mm)->format('Y-m-d\TH:i:s.v\Z');
    }

    /** "15", "quinze" ou "vinte e cinco" → número; 0 quando não é um número. */
    private static function number(string $value): int
    {
        if (ctype_digit($value)) {
            return (int) $value;
        }
        $sum = 0;
        foreach (preg_split('/['.self::JS_SPACE.']+(?:e['.self::JS_SPACE.']+)?/u', Js::trim($value)) ?: [] as $word) {
            if (! isset(self::NUM_WORDS[$word])) {
                return 0;
            }
            $sum += self::NUM_WORDS[$word];
        }

        return $sum;
    }

    /**
     * Contagem escrita para o prazo que termina no byte $end: true em dias úteis, false em dias corridos, null quando o texto
     * não diz. Vale o que vem junto ("dias, corridos", "dias (contínuos)") ou na mesma frase ("..., contados em dias corridos") e,
     * por último, o que o texto diz de todos os prazos ("Os prazos correm em dias corridos"). "5 dias corridos" adiante é
     * outro prazo.
     */
    private static function writtenUnit(string $n, int $end): ?bool
    {
        $s = self::JS_SPACE;
        $units = 'uteis|'.self::CALENDAR_DAYS;
        $rest = substr($n, $end);
        $sentence = (string) (preg_split("/\\bprazos?[$s]+(?:[a-z]+[$s]+){0,3}de[$s]|;|(?<!art|arts|inc|fl|fls|\\bn|dr|dra)\\.(?=[$s]|$)/u", $rest, 2) ?: [''])[0];
        if (preg_match("/^[$s,(]*($units)\\b/u", $sentence, $m) || preg_match("/(?:\\bem|[,(])[$s]*dias[$s]+($units)\\b/u", $sentence, $m)) {
            return $m[1] === 'uteis';
        }
        $everyDeadline = "/\\b(?:prazos?|conta[a-z]*|computa[a-z]*|flu[a-z]+|corre[a-z]*)\\b[^.;\\d]{0,60}\\bem[$s]+dias[$s]+(?:".self::CALENDAR_DAYS.')\\b/u';

        return preg_match("/\\bde[$s]+(?:forma|modo)[$s]+(?:continu|corrid|ininterrupt)/u", $sentence) || preg_match($everyDeadline, $n) ? false : null;
    }

    /**
     * Extrai sugestões de atividades de uma publicação: "prazo de N dias" e datas dd/mm/aaaa futuras (audiência quando o
     * texto próximo menciona audiência). O prazo segue o CPC (arts. 219, 220 e 224) e a Lei 11.419/2006 (art. 4º): a data
     * da publicação capturada do DJEN é a da disponibilização, a publicação é o 1º dia útil seguinte e a contagem começa no
     * 1º dia útil depois dela ({@see Dates::deadline}). Com $fromPublication (publicação importada), a data recebida já é
     * tratada como a da publicação, o lado seguro quando não se sabe qual das duas veio. $suspension aplica a suspensão de
     * 20/12 a 20/01 (configurável pelo escritório, porque há ritos com regra própria).
     *
     * @param  array<string, true>  $holidays
     * @return list<array<string, mixed>>
     */
    public static function suggestFromText(string $content, Carbon $publishedAt, array $holidays, ?Carbon $today = null, bool $fromPublication = false, bool $suspension = true): array
    {
        $text = self::stripHtml($content);
        $n = self::norm($text);
        $out = [];
        $pubIso = Dates::toISODate($publishedAt->copy()->utc()->subHours(3));
        $s = self::JS_SPACE;

        preg_match_all("/\\bprazo(?:[$s,]+(?:e[$s]+)?(?:".self::DEADLINE_KINDS."))*[$s,]+de[$s]+(?:ate[$s]+)?(\\d{1,3}|[a-z]+(?:[$s]+e[$s]+[a-z]+){0,2})[$s]*(?:\\([$s]*(\\d{1,3}|[a-z$s]+)[$s]*\\)[$s]*)?dias?\\b/u", $n, $matches, PREG_SET_ORDER | PREG_OFFSET_CAPTURE);
        $seen = [];
        foreach ($matches as $m) {
            $days = self::number($m[1][0]) ?: self::number($m[2][0] ?? '');
            $business = self::writtenUnit($n, $m[0][1] + strlen($m[0][0])) ?? true;
            $key = $days.($business ? 'u' : 'c');
            if ($days === 0 || $days > 365 || isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            // Tópico mais próximo do trecho "prazo de N dias" (ex.: "...para apresentar réplica à contestação" → réplica).
            $pos = self::jsIndex($n, $m[0][1]);
            $winStart = max(0, $pos - 160);
            $around = self::jsSlice($n, $winStart, $pos + 200);
            $title = 'Prazo para manifestação';
            $best = INF;
            foreach (self::DEADLINE_TOPICS as [$pattern, $label]) {
                preg_match_all($pattern, $around, $hits, PREG_OFFSET_CAPTURE);
                foreach ($hits[0] as [, $offset]) {
                    $at = $winStart + self::jsIndex($around, $offset);
                    $dist = $at >= $pos ? $at - $pos : ($pos - $at) * 1.5;
                    if ($dist < $best) {
                        $best = $dist;
                        $title = $label;
                    }
                }
            }
            $base = Dates::parseISODate($pubIso);
            $deadline = Dates::deadline($base, $days, $holidays, $business, $suspension, $fromPublication);
            $out[] = ['type' => 'DEADLINE', 'title' => $title, 'dueDate' => Dates::toISODate($deadline['due']), 'reason' => self::deadlineReason($days, $business, $base, $deadline, $fromPublication)];
        }

        preg_match_all("/(\\d{2})\\/(\\d{2})\\/(\\d{4})(?:[^0-9]{1,12}(\\d{1,2})[$s]*(?:h|:)[$s]*(\\d{2})?)?/u", $text, $dates, PREG_SET_ORDER | PREG_OFFSET_CAPTURE);
        $limit = ($today ?? Carbon::now())->getTimestampMs() - 86400000;
        $seenDates = [];
        foreach ($dates as $m) {
            [$dd, $mo, $yy] = [$m[1][0], $m[2][0], $m[3][0]];
            $iso = "$yy-$mo-$dd";
            $date = self::jsDate($iso);
            if ($date === null || $date->getTimestampMs() < $limit || isset($seenDates[$iso])) {
                continue;
            }
            $seenDates[$iso] = true;
            $index = self::jsIndex($text, $m[0][1]);
            $before = self::jsSlice($n, max(0, $index - 120), $index);
            $hh = Js::truthy($m[4][0] ?? '') ? min(23, (int) $m[4][0]) : null;
            $mm = Js::truthy($m[5][0] ?? '') ? min(59, (int) $m[5][0]) : 0;
            $startAt = self::spInstant($date, $hh ?? 9, $hh === null ? 0 : $mm);
            if (str_contains($before, 'audiencia')) {
                $kind = str_contains($before, 'conciliac') ? 'Audiência de conciliação' : (str_contains($before, 'instruc') ? 'Audiência de instrução e julgamento' : 'Audiência');
                $out[] = ['type' => 'HEARING', 'title' => $kind, 'startAt' => $startAt, 'reason' => "Data de audiência encontrada no texto ($dd/$mo/$yy)."];
            } elseif (str_contains($before, 'pericia')) {
                $out[] = ['type' => 'EVENT', 'title' => 'Perícia', 'startAt' => $startAt, 'reason' => "Data de perícia encontrada no texto ($dd/$mo/$yy)."];
            } else {
                $out[] = ['type' => 'TASK', 'title' => "Verificar compromisso de $dd/$mo/$yy", 'dueDate' => $iso, 'reason' => 'Data futura mencionada na publicação.'];
            }
            if (count($out) >= 6) {
                break;
            }
        }

        return array_slice($out, 0, 6);
    }
}
