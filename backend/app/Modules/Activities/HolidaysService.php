<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\CourtNames;
use App\Core\Shared\Dates;
use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Court;
use App\Models\Holiday;
use App\Models\Matter;
use Illuminate\Support\Carbon;
use Normalizer;

/** Feriados: nacionais (globais + calculados) e do escritório (forense/municipal/estadual) (holidays.service.ts). */
class HolidaysService
{
    /** Palavras de órgão no nome do juízo: o trecho que tem uma delas não é a cidade. */
    private const COURT_WORDS = '/\b(?:varas?|juizad\w*|juizos?|especia(?:l|is)|cive(?:l|is)|crim(?:es?|inal|inais)|fazenda publica|familia|familiar|sucessoes|orfaos|infancia|juventude|execuc\w*|fisca(?:l|is)|pena(?:l|is)|registros|acidentes?|trabalho|falenc\w*|recuperac\w*|judicia(?:l|is)|empresaria(?:l|is)|comarca|foro|forum|turmas?|recursa(?:l|is)|camaras?|secao|nucleo|justica|pericias?|violencia|mulher|criancas|adolescentes|idosos|inqueritos|precatori\w*|federa(?:l|is)|juri|judiciari\w*|termo|regiona(?:l|is)|regiao|metropolitana|relacoes|consumo|consumidor\w*|direito|bancari\w*|toxicos|entorpecentes|meio ambiente|ambienta(?:l|is)|agrari\w*|tributari\w*|previdenciari\w*|estadua(?:l|is)|municipa(?:l|is)|feitos|conflitos|arbitragem|competencia|unidade|garantias|custodia|cartas|saude publica|organizac\w* criminosas?|lavagem)\b/';

    public function __construct(private AuditService $audit) {}

    private static function yearStart(int $year): Carbon
    {
        return Carbon::create($year, 1, 1, 0, 0, 0, 'UTC');
    }

    private static function yearEnd(int $year): Carbon
    {
        return Carbon::create($year, 12, 31, 0, 0, 0, 'UTC');
    }

    private static function globalOrOwn($query, string $tenantId): void
    {
        $query->where(static fn ($w) => $w->whereNull('tenantId')->orWhere('tenantId', $tenantId));
    }

    public function list(int $year): array
    {
        $tenantId = Ctx::tenantId();
        $rows = Holiday::query()->whereBetween('date', [self::yearStart($year), self::yearEnd($year)])->tap(static fn ($q) => self::globalOrOwn($q, $tenantId))->orderBy('date')->get();
        $items = $rows->map(static fn (Holiday $h) => ['id' => $h->id, 'date' => Dates::toISODate($h->date), 'name' => $h->name, 'scope' => $h->scope, 'uf' => $h->uf, 'city' => $h->city, 'isNational' => $h->tenantId === null])->all();
        if (! array_filter($items, static fn (array $i) => $i['isNational'])) {
            foreach (Dates::nationalHolidays($year) as $h) {
                $items[] = ['id' => "nat-{$h['date']}", 'date' => $h['date'], 'name' => $h['name'], 'scope' => 'NACIONAL', 'uf' => null, 'city' => null, 'isNational' => true];
            }
        }
        usort($items, static fn (array $a, array $b) => strcmp($a['date'], $b['date']));

        return $items;
    }

    /** @param array{date: string, name: string, scope: string, uf?: ?string, city?: ?string} $b */
    public function create(array $b): array
    {
        $tenantId = Ctx::tenantId();
        $b['uf'] = mb_strtoupper((string) ($b['uf'] ?? ''), 'UTF-8');
        $b['city'] = (string) ($b['city'] ?? '');
        // Sem o local, o feriado municipal ou estadual não teria como valer só para os processos de lá.
        $missing = [
            ...(($b['scope'] !== 'FORENSE' || $b['city'] !== '') && $b['uf'] === '' ? [['path' => 'uf', 'message' => 'Informe o estado']] : []),
            ...($b['scope'] === 'MUNICIPAL' && $b['city'] === '' ? [['path' => 'city', 'message' => 'Informe a cidade']] : []),
        ];
        if ($missing === [] && $b['uf'] !== '' && ! in_array($b['uf'], Enums::UFS, true)) {
            $missing[] = ['path' => 'uf', 'message' => 'Informe um estado válido'];
        }
        if ($missing !== []) {
            throw Errors::validation($missing);
        }
        foreach (Dates::nationalHolidays((int) substr($b['date'], 0, 4)) as $national) {
            if ($national['date'] === $b['date']) {
                throw Errors::field('date', "Esta data já é feriado nacional: {$national['name']}.");
            }
        }

        return Db::tx(function () use ($tenantId, $b) {
            // A conferência e a gravação na mesma trava: o clique repetido vê o primeiro cadastro.
            Db::app()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:holidays"]);
            $place = static fn (?string $uf, ?string $city) => mb_strtoupper((string) $uf, 'UTF-8').'|'.self::key((string) $city);
            foreach (Holiday::query()->where('tenantId', $tenantId)->where('date', Dates::parseISODate($b['date']))->get() as $same) {
                if ($place($same->uf, $same->city) === $place($b['uf'], $b['city'])) {
                    throw Errors::field('date', "Já existe um feriado cadastrado nesta data para o mesmo local: {$same->name}.");
                }
            }
            $h = Holiday::query()->create(['tenantId' => $tenantId, 'date' => Dates::parseISODate($b['date']), 'name' => $b['name'], 'scope' => $b['scope'], 'uf' => $b['uf'] ?: null, 'city' => $b['city'] ?: null]);
            $this->audit->log(['action' => 'holiday.create', 'entity' => 'Holiday', 'entityId' => $h->id, 'after' => $h]);

            return array_merge($h->toArray(), ['date' => Dates::toISODate($h->date)]);
        });
    }

    public function remove(string $id): void
    {
        $tenantId = Ctx::tenantId();
        $h = Holiday::query()->where('id', $id)->where('tenantId', $tenantId)->first();
        if (! $h) {
            throw Errors::notFound();
        }
        Holiday::query()->where('id', $id)->where('tenantId', $tenantId)->delete();
        $this->audit->log(['action' => 'holiday.delete', 'entity' => 'Holiday', 'entityId' => $id, 'before' => $h]);
    }

    /** Nome de cidade sem caixa, acentos nem a UF no fim ("Foz do Iguaçu/PR"). */
    private static function key(string $city): string
    {
        $plain = mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($city, Normalizer::FORM_D)), 'UTF-8');

        return (string) preg_replace(['~\s*[-/]\s*[a-z]{2}$~u', '/\s+/u'], ['', ' '], trim($plain));
    }

    /**
     * Onde corre o prazo, para saber quais feriados do escritório valem nele: a cidade e o estado do órgão que expediu a
     * publicação ($courtUnit) ou, sem a cidade no nome dele, do juízo do processo; sem eles, só o estado do número CNJ. Na
     * publicação do tribunal, a comarca de origem do processo não conta; na do tribunal que reúne vários estados ($journal, a
     * sigla que o DJEN informa, ou turma do regional federal), o estado também não.
     *
     * @return array{uf: ?string, city: ?string}
     */
    public static function placeOf(?Matter $matter, ?string $cnjNumber = null, ?string $courtUnit = null, ?string $journal = null): array
    {
        if (preg_match('/\b(?:stf|stj|tst|tse|stm|cnj|cjf|csjt|tnu)\b|\bsupremo tribunal\b|\bsuperior tribunal\b|\btribunal superior\b/', self::key((string) $journal))) {
            return ['uf' => null, 'city' => null];
        }
        $context = [
            'cnjNumber' => Js::truthy($matter?->cnjNumber) ? $matter->cnjNumber : $cnjNumber,
            'courtCode' => Js::truthy($matter?->courtId) ? Court::admin()->where('id', $matter->courtId)->value('code') : null,
            'actionType' => $matter?->actionType,
            'instance' => $matter?->instance,
        ];
        $unit = self::courtPlace(CourtNames::normalize($courtUnit, $context), $context);
        $appeal = preg_match('/\b(?:camaras?|turmas?|gabinetes?|gab|desembargador\w*|relator\w*|tribunal(?! do juri)|(?:vice )?presidencia|orgao especial)\b/', self::key((string) $courtUnit)) === 1;
        $federal = (Validators::onlyDigits((string) $context['cnjNumber'])[13] ?? '') === '4';
        if ($appeal && $federal && $unit['city'] === null && ! str_contains(self::key((string) $courtUnit), 'recursa')) {
            return ['uf' => null, 'city' => null];
        }
        if ($unit['city'] !== null || $matter === null || $appeal) {
            return $unit;
        }

        return self::courtPlace((string) CourtNames::normalizeMatter([$matter->courtDivision, $matter->courtBranch, $matter->courtForum], $context), $context);
    }

    /**
     * @param  array{cnjNumber?: ?string, courtCode?: ?string, actionType?: ?string, instance?: ?string}  $context
     * @return array{uf: ?string, city: ?string}
     */
    private static function courtPlace(string $court, array $context): array
    {
        // O foro regional vem depois, entre parênteses: "1ª Vara Cível de São Paulo/SP (Foro Regional I - Santana)".
        if (! preg_match('~^(.+)/([A-Z]{2})(?:\s*\([^()]*\))?$~u', $court, $m)) {
            return ['uf' => CourtNames::courtUf($context), 'city' => null];
        }
        // A cidade é o maior trecho depois de uma preposição sem palavra de órgão: "2ª Vara da Fazenda Pública de Barra do Piraí".
        // "Foro Regional de Santo Amaro" e "Regional da Barra da Tijuca" são bairros.
        $name = self::key($m[1]);
        $parts = str_contains($name, 'foro regional') ? [] : (preg_split('/\s+d[aeo]s?\s+/u', $name, -1, PREG_SPLIT_OFFSET_CAPTURE) ?: []);
        foreach (array_slice($parts, 1) as [, $offset]) {
            // "Pinhais da Região Metropolitana de Curitiba" é Pinhais; o traço solto vem de "São Gonçalo- 3ª Vara Cível".
            $city = (string) preg_replace('/\s+d[ao]\s+(?:regiao metropolitana|ilha de sao luis)\b.*$|[\s\-–—.,;:]+$/u', '', substr($name, $offset));
            if (! preg_match(self::COURT_WORDS, $city)) {
                return ['uf' => $m[2], 'city' => preg_match('/\bregional\s+d[aeo]s?\s+$/u', substr($name, 0, $offset)) ? null : $city];
            }
        }

        return ['uf' => $m[2], 'city' => null];
    }

    /**
     * Se o feriado vale no lugar: null quando não dá para saber (processo sem comarca conhecida ou feriado sem o local).
     *
     * @param  array{uf: ?string, city: ?string}  $place
     */
    private static function appliesTo(Holiday $h, array $place): ?bool
    {
        $uf = mb_strtoupper((string) $h->uf, 'UTF-8');
        $city = $h->scope === 'ESTADUAL' ? '' : self::key((string) $h->city);
        if ($h->tenantId === null || ($h->scope === 'FORENSE' && $uf === '' && $city === '')) {
            return true;
        }
        if ($uf !== '' && $place['uf'] !== null && $uf !== $place['uf']) {
            return false;
        }
        // O Distrito Federal não tem municípios: "Taguatinga" e "Brasília" são o mesmo lugar.
        if ($uf === 'DF' && $place['uf'] === 'DF') {
            return true;
        }
        if ($city !== '') {
            // Terminado no nome da cidade, o trecho pode ser outra ("Barra do Piraí" e "Piraí") ou ter uma palavra de órgão a mais.
            return $place['city'] === null || preg_match('/\sd[aeo]\s'.preg_quote($city, '/').'$/u', $place['city']) ? null : $place['city'] === $city;
        }

        return $h->scope === 'MUNICIPAL' || $uf === '' || $place['uf'] === null ? null : true;
    }

    /**
     * Datas 'YYYY-MM-DD' não úteis (feriados) para os anos informados, como conjunto indexado por data. Com $place, dos feriados
     * do escritório entram só os que valem nele; sem $place, todos (etapas de workflow, que não são prazo de um processo).
     *
     * @param  list<int>  $years
     * @param  array{uf: ?string, city: ?string}|null  $place
     * @return array<string, true>
     */
    public function holidaySet(array $years, ?string $tenantId = null, ?array $place = null): array
    {
        return $this->calendar($years, $place, $tenantId)['holidays'];
    }

    /**
     * Os feriados de {@see holidaySet} e, em `uncertain`, os do escritório que ficaram de fora porque não dá para confirmar se
     * valem no lugar (data → nome, data e local), para quem calcula avisar.
     *
     * @param  list<int>  $years
     * @param  array{uf: ?string, city: ?string}|null  $place
     * @return array{holidays: array<string, true>, uncertain: array<string, string>}
     */
    public function calendar(array $years, ?array $place, ?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $years = array_values(array_unique($years));
        $set = [];
        $uncertain = [];
        foreach ($years as $year) {
            foreach (Dates::nationalHolidays($year) as $h) {
                $set[$h['date']] = true;
            }
        }
        $min = min($years);
        $max = max($years);
        $rows = Ctx::runAsTenant($tenantId, static fn () => Holiday::query()->whereBetween('date', [self::yearStart($min), self::yearEnd($max)])->tap(static fn ($q) => self::globalOrOwn($q, $tenantId))->get(['tenantId', 'date', 'name', 'scope', 'uf', 'city']));
        foreach ($rows as $row) {
            $iso = Dates::toISODate($row->date);
            $applies = $place === null ? true : self::appliesTo($row, $place);
            if ($applies) {
                $set[$iso] = true;
            } elseif ($applies === null) {
                $local = implode('/', array_filter([$row->city, $row->uf], Js::truthy(...)));
                $uncertain[$iso] = "{$row->name} ({$row->date->format('d/m/Y')}".($local !== '' ? ", $local" : '').')';
            }
        }

        return ['holidays' => $set, 'uncertain' => array_diff_key($uncertain, $set)];
    }

    /**
     * Calcula as datas dos passos de um workflow (dias úteis consideram feriados nacionais + do escritório).
     *
     * @param  iterable<array{offsetSign: int, offsetDays: int, businessDays: bool, baseDate: string}>  $steps
     * @return list<string>
     */
    public function computeDates(iterable $steps, ?string $activityDate, ?string $today = null): array
    {
        $today ??= ActivityUtils::spToday();
        $base = $activityDate ?? $today;
        $years = [(int) substr($base, 0, 4), (int) substr($today, 0, 4)];
        $list = [];
        foreach ($steps as $s) {
            $list[] = is_array($s) ? $s : ['offsetSign' => $s->offsetSign, 'offsetDays' => $s->offsetDays, 'businessDays' => $s->businessDays, 'baseDate' => $s->baseDate];
        }
        $maxDays = max([0, ...array_column($list, 'offsetDays')]);
        $span = (int) ceil(($maxDays * 1.6) / 365) + 1;
        $all = [];
        foreach ($years as $y) {
            for ($i = -$span; $i <= $span; $i++) {
                $all[] = $y + $i;
            }
        }
        $set = $this->holidaySet($all);

        return array_map(static function (array $s) use ($today, $base, $set) {
            $start = Dates::parseISODate($s['baseDate'] === 'CREATION_DATE' ? $today : $base);

            return Dates::toISODate(Dates::addBusinessDays($start, $s['offsetSign'] * $s['offsetDays'], $set, $s['businessDays']));
        }, $list);
    }
}
