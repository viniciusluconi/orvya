<?php

namespace App\Modules\Publications;

use App\Core\Context\Ctx;
use App\Core\Shared\CourtNames;
use App\Core\Shared\Dates;
use App\Core\Support\Js;
use App\Models\Matter;
use App\Models\Publication;
use App\Modules\Activities\ActivityUtils;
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

    /** Indícios de matéria criminal, de outra matéria e da infância e juventude, no texto sem acentos e com espaços simples. */
    private const CRIMINAL = '/\b(?:varas?|juizados?|juizos?|turmas?|camaras?|secao)(?: [a-z,]+){0,3} crimina(?:l|is)\b|\b(?:vara|juizo|secretaria)(?: [a-z]+){0,3} do crime\b|\b(?:varas?|juizados?)(?: [a-z,]+){0,3} (?:d[eo]s?|em) crimes\b|\b(?:apelac(?:ao|oes)|execuc(?:ao|oes)|habeas corpus|revisao|mandado de seguranca|agravo(?: [a-z]+)?|embargos(?: de declaracao)?|cartas? precatorias?|classe|materia) crimina(?:l|is)\b|\brecurso em sentido estrito\b|\bexecucao da pena\b|\b(?:vara|tribunal) do juri\b|\bac(?:ao penal|oes penais)\b|\bexecuc(?:ao|oes) pena(?:l|is)\b|\b(?:processo|persecucao) penal\b|\bcpp\b|\binquerito policial\b|\btermo circunstanciado\b|\bresposta a acusacao\b|\bviolencia domestica\b/';

    /** Classes criminais que CourtNames não separa, porque não mudam o nome do juízo. */
    private const CRIMINAL_CLASS = '/\b(?:estabelecimentos? penais|indulto|(?:comutacao|remicao|detracao) d[ae]s? penas?|regressao de regime|saida temporaria|carta testemunhavel|excecao da verdade|bens do acusado|colaboracao premiada|interceptacao telefonica|quebra de sigilo)\b/';

    private const NOT_CRIMINAL = '/\bcive(?:l|is)\b|\bprocesso civil\b|\bcpc\b|\bvaras? d[ae]s? familia\b|\bfamilia e sucessoes\b|\b(?:vara|justica|juiz|juiza) do trabalho\b|\btrabalhista\b|\bclt\b|\bfazenda publica\b|\bexecuc(?:ao|oes) fisca(?:l|is)\b|\bprevidenciari[oa]\b/';

    private const CHILDHOOD = '/\binfancia\b.{0,12}\bjuventude\b|\bestatuto da crianca\b|\bato infracional\b/';

    /** A sigla do Estatuto, no texto original: sem a cedilha e em minúsculas, "Rua Eça de Queiroz" seria igual. */
    private const CHILDHOOD_ACT = '/\bECA\b(?!\s+DE\s+QUEIRO)/u';

    /** Réu preso e Lei Maria da Penha: o prazo penal não se suspende de 20/12 a 20/01 (CPP, art. 798-A). "Maria da Penha" sozinho é nome de pessoa. */
    private const NO_SUSPENSION = '/(?<!nao ha )(?<!sem )\b(?:reus?|re|acusad[oa]s?|denunciad[oa]s?|indiciad[oa]s?|apenad[oa]s?|sentenciad[oa]s?) pres[oa]s?\b(?!\W{0,3}nao\b)|\blei maria da penha\b|\blei[^\d]{0,8}11\.?340\b/';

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
     * Como o prazo foi contado, para quem confere a sugestão. $penal: por que segue o processo penal (vazio quando a contagem em
     * dias corridos está escrita); null no processo civil.
     *
     * @param  array{published: Carbon, start: Carbon, due: Carbon, suspended: bool}  $deadline
     */
    private static function deadlineReason(int $days, bool $business, Carbon $base, array $deadline, bool $fromPublication, ?string $penal, bool $exempt): string
    {
        $br = static fn (Carbon $d) => $d->format('d/m/Y');
        $quote = $days === 1 ? '"prazo de 1 dia", contado' : "\"prazo de $days dias\", contados";
        $origin = $fromPublication
            ? "Data informada ({$br($base)}) tratada como a da publicação"
            : "Disponibilizada em {$br($base)} e publicada em {$br($deadline['published'])}";

        return "Publicação menciona $quote em dias ".($business ? 'úteis' : 'corridos')."$penal. $origin; contagem a partir de {$br($deadline['start'])} (".($penal === null ? 'CPC, art. 224' : 'CPP, art. 798').'), com os feriados nacionais e os do escritório'
            .($deadline['suspended'] ? ' e a suspensão de 20/12 a 20/01 ('.($penal === null ? 'CPC, art. 220' : 'CPP, art. 798-A').')' : '')
            .($exempt ? ', sem a suspensão de 20/12 a 20/01, que não vale com réu preso nem na Lei Maria da Penha (CPP, art. 798-A)' : '').'.';
    }

    /**
     * Matéria criminal, em que o prazo corre em dias corridos (CPP, art. 798): decide a classe do processo; sem ela, ou com uma
     * que serve às duas matérias, o juízo e, por último, o texto. null quando os indícios se contradizem (vara cível e criminal,
     * processo cível que cita uma ação penal), para avisar em vez de adivinhar.
     */
    private static function criminal(string $text, string $court, string $class): ?bool
    {
        $signs = static fn (string $v) => [preg_match(self::CRIMINAL, $v) || preg_match(self::NO_SUSPENSION, $v), (bool) preg_match(self::NOT_CRIMINAL, $v)];
        [$courtCriminal, $courtOther] = $signs($court);
        [$textCriminal, $textOther] = $signs($text);
        $criminalClass = preg_match(self::CRIMINAL_CLASS, $class) ? true : CourtNames::isCriminalClass($class);
        if ($criminalClass !== null && $courtCriminal !== $courtOther && $courtCriminal !== $criminalClass) {
            return null;
        }
        if ($criminalClass !== null) {
            return $criminalClass ? true : ($textCriminal && ! $textOther ? null : false);
        }
        if ($courtCriminal !== $courtOther) {
            return $courtCriminal ? true : ($textCriminal ? null : false);
        }
        if ($textCriminal !== $textOther) {
            return $textCriminal;
        }

        return $textCriminal || $courtCriminal ? null : false;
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
     * Datas (`YYYY-MM-DD`) não úteis para os anos informados, como conjunto. $place ({@see HolidaysService::placeOf}) deixa de
     * fora os feriados do escritório que não são da comarca ou do estado do processo.
     *
     * @param  list<int>  $years
     * @param  array{uf: ?string, city: ?string}|null  $place
     * @return array<string, true>
     */
    public static function holidaySet(string $tenantId, array $years, ?array $place = null): array
    {
        return app(HolidaysService::class)->holidaySet($years, $tenantId, $place);
    }

    /**
     * Sugestões de uma publicação do escritório, pelo órgão que a expediu (o DJEN informa) e pelo processo dela que a pessoa vê
     * (o vinculado ou, sem vínculo, o de mesmo número): os feriados que valem na comarca e a contagem do juízo e da classe.
     *
     * @return list<array<string, mixed>>
     */
    public static function suggestFor(Publication $p, bool $suspension): array
    {
        $by = Js::truthy($p->matterId) ? 'matterId' : 'cnjNumber';
        $matter = Js::truthy($p->{$by})
            ? Matter::query()->where($by === 'matterId' ? 'id' : $by, $p->{$by})->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->orderBy('recordNumber')
                ->first(['id', 'cnjNumber', 'courtId', 'courtDivision', 'courtBranch', 'courtForum', 'actionType', 'instance'])
            : null;
        // Do ano da publicação em diante: 365 dias úteis cabem em menos de dois anos.
        $year = (int) $p->publishedAt->format('Y');
        $calendar = app(HolidaysService::class)->calendar([$year, $year + 1, $year + 2], HolidaysService::placeOf($matter, $p->cnjNumber, $p->courtUnit, $p->journal));
        $court = implode(' ', array_filter([$p->courtUnit, $matter?->courtDivision, $matter?->courtBranch, $matter?->courtForum], Js::truthy(...)));

        // Só a captura do DJEN traz a data de disponibilização; a importada é tratada como a data da publicação.
        return self::suggestFromText($p->content, $p->publishedAt, $calendar['holidays'], null, $p->source !== 'DJEN', $suspension, $court, $calendar['uncertain'], (string) $matter?->actionType);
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

    /** Instante (data + hora) no fuso de Brasília (UTC-3 fixo) → ISO UTC. */
    private static function spInstant(Carbon $date, int $hh, int $mm): string
    {
        return $date->copy()->addHours($hh + 3)->addMinutes($mm)->format('Y-m-d\TH:i:s.v\Z');
    }

    /**
     * Horário escrito para a data que vai do byte $start ao $end: antes ("às 14h30 do dia 10/03/2027"), logo depois
     * ("10/03/2027 (quarta-feira), às 14h00") ou adiante, na mesma frase ("..., na sala 2, às 14h30"); null quando não há.
     *
     * @return array{int, int}|null
     */
    private static function timeOf(string $text, int $start, int $end): ?array
    {
        $s = self::JS_SPACE;
        $date = '\\d{2}\\/\\d{2}\\/\\d{4}';
        // "1 hora de antecedência", "2 horas reservadas": não é o horário.
        $length = "(?:[$s]*(?:e[$s]+)?(?:\\d{1,2}|meia))?(?:[$s]*m(?:in(?:utos)?)?)?[$s]+(?:de[$s]+(?:anteced|dura[çc])|antes|mais[$s]+cedo|reservad)";
        $time = "(?<!\\d)([01]?\\d|2[0-3])[$s]*(?::[$s]*([0-5]\\d)(?!\\d)|h(?:oras?|rs|s)?(?:[$s:]*(?:e[$s]+)?([0-5]\\d)(?:[$s]*m(?:in(?:utos)?)?)?)?(?![a-z0-9]))(?!$length)";
        $link = "(?:[$s]*h(?:oras?|rs|s)?)?[$s,]+(?:(?:do|no|de|em)[$s]+(?:dia[$s]+)?|dia[$s]+)$";
        $before = mb_substr(substr($text, 0, $start), -100);
        $found = preg_match("/$time$link/iu", $before, $m, PREG_OFFSET_CAPTURE) && ! preg_match("/{$date}[^\\d]{1,40}$/u", substr($before, 0, $m[0][1]));
        if (! $found) {
            $after = preg_split("/$date|(?<!\\bav|\\bn|\\bdr|\\bdra|\\bart|\\bfls)[.;](?=[$s]+(?!(?:[àa]s|hora|hor[áa]rio)\\b))/iu", mb_substr(substr($text, $end), 0, 120), 2)[0] ?? '';
            // "..., e às 15h do dia" pertence à data seguinte.
            $after = (string) preg_replace("/$time$link/iu", '', $after);
            $found = preg_match("/^(?:(?!anteced|prazo|dura[çc]|toler)[^\\d]){1,40}?$time/iu", $after, $m, PREG_OFFSET_CAPTURE)
                || preg_match("/\\b(?:[àa]s|das|horas?|hor[áa]rio)[$s:]+$time/iu", $after, $m, PREG_OFFSET_CAPTURE);
        }

        return $found ? [(int) $m[1][0], (int) (($m[2][0] ?? '') ?: ($m[3][0] ?? ''))] : null;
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
     * não diz. Vale o que vem junto ("dias, corridos", "dias (contínuos)") ou na mesma frase, até a próxima quantidade de dias,
     * que é outro prazo ("..., contados em dias corridos"), e, por último, o que o texto diz de todos os prazos
     * ({@see everyDeadlineInCalendarDays}).
     */
    private static function writtenUnit(string $n, int $end): ?bool
    {
        $s = self::JS_SPACE;
        $units = 'uteis|'.self::CALENDAR_DAYS;
        $sentence = (string) (preg_split("/\\bprazos?[$s]+(?:[a-z]+[$s]+){0,3}de[$s]/u", self::sentences(substr($n, $end))[0], 2) ?: [''])[0];
        $sentence = (string) (preg_split('/\\b(?:\\d{1,3}|'.implode('|', array_keys(self::NUM_WORDS)).")[$s]*(?:\\([^()]*\\)[$s]*)?dias?\\b/u", $sentence, 2) ?: [''])[0];
        if (preg_match("/^[$s,(–—-]*($units)\\b/u", $sentence, $m) || preg_match("/(?:\\bem|[,(])[$s]*dias[$s]+($units)\\b/u", $sentence, $m)) {
            return $m[1] === 'uteis';
        }

        return preg_match("/\\bde[$s]+(?:forma|modo)[$s]+(?:continu|corrid|ininterrupt)/u", $sentence) || self::everyDeadlineInCalendarDays($n) ? false : null;
    }

    /** @return non-empty-list<string> */
    private static function sentences(string $n): array
    {
        return preg_split('/;|(?<!art|arts|inc|fl|fls|\bn|dr|dra)\.(?=['.self::JS_SPACE.']|$)/u', $n) ?: [$n];
    }

    /**
     * Se uma frase põe todos os prazos em dias corridos ("Os prazos correm em dias corridos"). Com uma quantidade de dias antes
     * ("o prazo de 5 dias para o depósito será contado em dias corridos"), fala de outro prazo; com "não", diz o contrário.
     */
    private static function everyDeadlineInCalendarDays(string $n): bool
    {
        $s = self::JS_SPACE;
        $deadlines = "(?:\\b(?:d?os?[$s]+prazos?|contagem)|^[$s]*prazos?(?![$s]+(?:de|d[ao]s?|para)\\b))\\b";
        foreach (self::sentences($n) as $sentence) {
            if (! preg_match("/^(.*?)\\bem[$s]+dias[$s]+(?:".self::CALENDAR_DAYS.')\\b(.*)$/us', $sentence, $m)) {
                continue;
            }
            // Título ou parágrafo sem ponto final não faz parte da frase seguinte.
            $before = preg_match("/\\n([^\\n]*{$deadlines}[^\\n]*)$/u", $m[1], $line) ? $line[1] : $m[1];
            if (! preg_match('/\b(?:dias?|nao|nem|jamais)\b/u', $before) && (preg_match("/$deadlines/u", $before) || preg_match("/^[$s]*(?:todos[$s]+)?os[$s]+prazos\\b/u", $m[2]))) {
                return true;
            }
        }

        return false;
    }

    /**
     * Extrai sugestões de atividades de uma publicação: "prazo de N dias" e datas dd/mm/aaaa futuras (audiência quando o
     * texto próximo menciona audiência). O prazo segue o CPC (arts. 219, 220 e 224) e a Lei 11.419/2006 (art. 4º): a data
     * da publicação capturada do DJEN é a da disponibilização, a publicação é o 1º dia útil seguinte e a contagem começa no
     * 1º dia útil depois dela ({@see Dates::deadline}). Com $fromPublication (publicação importada), a data recebida já é
     * tratada como a da publicação, o lado seguro quando não se sabe qual das duas veio. $suspension aplica a suspensão de
     * 20/12 a 20/01 (configurável pelo escritório, porque há ritos com regra própria). Matéria criminal segue o CPP (arts. 798
     * e 798-A), reconhecida por $class e $court, a classe e o juízo do processo da publicação, e pelo texto ({@see criminal}).
     *
     * @param  array<string, true>  $holidays
     * @param  array<string, string>  $uncertain  feriados fora da conta ({@see HolidaysService::calendar}): data → nome, data e local
     * @return list<array<string, mixed>>
     */
    public static function suggestFromText(string $content, Carbon $publishedAt, array $holidays, ?Carbon $today = null, bool $fromPublication = false, bool $suspension = true, string $court = '', array $uncertain = [], string $class = ''): array
    {
        $text = self::stripHtml($content);
        $n = self::norm($text);
        $out = [];
        // A meia-noite UTC é uma data pura (importação antiga), como a tela a mostra.
        $at = $publishedAt->copy()->utc();
        $pubIso = Dates::toISODate($at->format('H:i:s') === '00:00:00' ? $at : $at->subHours(3));
        $base = Dates::parseISODate($pubIso);
        $todayIso = Dates::toISODate(($today ?? Carbon::now())->copy()->utc()->subHours(3));
        $s = self::JS_SPACE;
        $plain = (string) preg_replace("/[$s]+/u", ' ', $n);
        [$court, $class] = array_map(static fn (string $v) => (string) preg_replace("/[$s]+/u", ' ', self::norm($v)), [$court, $class]);
        $criminal = self::criminal($plain, $court, $class);
        $court = "$court $class";
        $noSuspension = preg_match(self::NO_SUSPENSION, "$court $plain") === 1;
        $childhood = $criminal === false && (preg_match(self::CHILDHOOD, "$court $plain") || preg_match(self::CHILDHOOD_ACT, $text));

        preg_match_all("/\\bprazo(?:[$s,]+(?:e[$s]+)?(?:".self::DEADLINE_KINDS."))*[$s,]+de[$s]+(?:ate[$s]+)?(\\d{1,3}|[a-z]+(?:[$s]+e[$s]+[a-z]+){0,2})[$s]*(?:\\([$s]*(\\d{1,3}|[a-z$s]+)[$s]*\\)[$s]*)?dias?\\b/u", $n, $matches, PREG_SET_ORDER | PREG_OFFSET_CAPTURE);
        $seen = [];
        foreach ($matches as $m) {
            $days = self::number($m[1][0]) ?: self::number($m[2][0] ?? '');
            $written = self::writtenUnit($n, $m[0][1] + strlen($m[0][0]));
            $business = $written ?? $criminal !== true;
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
            $count = static fn (bool $business, bool $suspension, array $more = []) => Dates::deadline($base, $days, $holidays + $more, $business, $suspension, $fromPublication);
            $br = static fn (array $d) => $d['due']->format('d/m/Y');
            $deadline = $count($business, $suspension);
            $exempt = $criminal === true && $noSuspension && $deadline['suspended'];
            if ($exempt) {
                $deadline = $count($business, false);
            }
            $warnings = [];
            if (Dates::toISODate($deadline['due']) < $todayIso) {
                $warnings[] = 'Este vencimento já passou.';
            }
            if ($business && ($criminal || ($criminal === null && $written === null))) {
                $penal = $count(false, $suspension && ! $noSuspension);
                $warnings[] = "Há indício de matéria criminal: se o processo for penal, o prazo corre em dias corridos (CPP, art. 798) e vence em {$br($penal)}".($penal['suspended'] ? " ou, com réu preso, em {$br($count(false, false))}" : '').'.';
            } elseif ($criminal && $deadline['suspended']) {
                $warnings[] = "Com réu preso ou na Lei Maria da Penha não há suspensão de fim de ano (CPP, art. 798-A) e o prazo vence em {$br($count($business, false))}.";
            } elseif ($childhood && $written === null) {
                $warnings[] = "Há indício de matéria da infância e juventude: nos procedimentos do Estatuto da Criança e do Adolescente, o prazo corre em dias corridos (ECA, art. 152, § 2º) e vence em {$br($count(false, $suspension))}.";
            }
            $doubtful = $count($business, $suspension && ! $exempt, $uncertain);
            if ($br($doubtful) !== $br($deadline)) {
                $names = array_values(array_filter($uncertain, static fn (string $iso) => $iso >= $pubIso && $iso <= Dates::toISODate($doubtful['due']), ARRAY_FILTER_USE_KEY));
                [$noun, $applies, $apply] = count($names) === 1 ? ['Feriado', 'vale', 'valer'] : ['Feriados', 'valem', 'valerem'];
                $warnings[] = "$noun fora da conta, porque não dá para confirmar se $applies na comarca do processo: ".implode('; ', $names).". Se $apply, vence em {$br($doubtful)}.";
            }
            $penal = $criminal && ! $business ? ($written === null ? ', porque há indicação de matéria criminal' : '') : null;
            $reason = self::deadlineReason($days, $business, $base, $deadline, $fromPublication, $penal, $exempt);
            $out[] = ['type' => 'DEADLINE', 'title' => $title, 'dueDate' => Dates::toISODate($deadline['due']), 'reason' => implode(' ', [...$warnings, $reason])];
        }

        preg_match_all('/(\d{2})\/(\d{2})\/(\d{4})/', $text, $dates, PREG_SET_ORDER | PREG_OFFSET_CAPTURE);
        $limit = ($today ?? Carbon::now())->getTimestampMs() - 86400000;
        $seenDates = [];
        foreach ($dates as $m) {
            [$dd, $mo, $yy] = [$m[1][0], $m[2][0], $m[3][0]];
            $iso = "$yy-$mo-$dd";
            // 31/02 ou 40/13 é erro de digitação do texto: não vira compromisso em outro dia.
            if (! Dates::isValidISODate($iso) || isset($seenDates[$iso])) {
                continue;
            }
            $date = Dates::parseISODate($iso);
            if ($date->getTimestampMs() < $limit) {
                continue;
            }
            $seenDates[$iso] = true;
            $index = self::jsIndex($text, $m[0][1]);
            $before = self::jsSlice($n, max(0, $index - 120), $index);
            $time = self::timeOf($text, $m[0][1], $m[0][1] + strlen($m[0][0]));
            $startAt = self::spInstant($date, ...($time ?? [9, 0]));
            $found = "encontrada no texto ($dd/$mo/$yy)".($time ? '.' : ', sem o horário: 9h é só uma sugestão, confira a hora.');
            if (str_contains($before, 'audiencia')) {
                $kind = str_contains($before, 'conciliac') ? 'Audiência de conciliação' : (str_contains($before, 'instruc') ? 'Audiência de instrução e julgamento' : 'Audiência');
                $out[] = ['type' => 'HEARING', 'title' => $kind, 'startAt' => $startAt, 'reason' => "Data de audiência $found"];
            } elseif (str_contains($before, 'pericia')) {
                $out[] = ['type' => 'EVENT', 'title' => 'Perícia', 'startAt' => $startAt, 'reason' => "Data de perícia $found"];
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
