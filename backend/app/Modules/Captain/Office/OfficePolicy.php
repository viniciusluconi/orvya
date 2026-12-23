<?php

namespace App\Modules\Captain\Office;

use App\Core\Services\SettingsService;
use App\Models\Plan;
use App\Models\Subscription;

/**
 * Política do Assistente nos escritórios (Super Admin › Assistente), em GlobalSetting `captain.office`:
 *
 * - `enabled`: o Assistente aparece no app dos escritórios (desligado por padrão).
 * - `routes`: as rotas de modelo, cada uma com o modelo do Claude e quanto ele raciocina (effort; vazio = o padrão do
 *   modelo). **Padrão** responde o dia a dia; **Forte** responde a análise profunda, minutas, audiências, resumos de
 *   processo e peças; **Leve** faz as tarefas curtas (o título da conversa e a checagem que escolhe entre Padrão e
 *   Forte); **Reserva** responde no lugar do Forte quando ele falha antes de mandar qualquer texto (null: sem reserva).
 * - `prices`: o preço de cada modelo em dólares por milhão de tokens (entrada, saída, gravação e leitura do cache),
 *   com os da Anthropic de 23/12/2026 como padrão. O custo real de cada resposta sai daqui.
 * - `credit`: como o custo vira crédito: `valueCents` (o valor interno de 1 crédito, em centavos de real),
 *   `marginPct` (a margem de segurança sobre o custo), `usdBrl` (o câmbio) e `minPerQuestion` (o mínimo cobrado por
 *   pergunta).
 * - `legalBase`: quanto da base jurídica do assistente vai em cada pergunta, em tokens ({@see legalBase()}).
 * - `plans`: por plano, se libera o Assistente, quantos créditos dá por mês e quantos documentos e assistentes a base de
 *   conhecimento aceita. Plano sem entrada usa os padrões (`defaultCredits`, `defaultDocuments`, `defaultAssistants`) e
 *   fica liberado. Acabados os créditos, o Assistente para até o mês seguinte.
 */
class OfficePolicy
{
    public const KEY = 'captain.office';

    /** O que o botão "Atualizar modelos" encontrou em cada conexão ({@see ModelCatalog}). */
    public const CATALOG_KEY = 'captain.models';

    /** Modelos oferecidos enquanto a lista não é buscada na Anthropic. */
    public const MODELS = ['claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];

    /** Famílias na ordem da tela. */
    private const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable'];

    /** Versões mais novas de cada família que aparecem para escolher; as em uso continuam na lista. */
    private const PER_FAMILY = 2;

    public const STANDARD = 'standard';

    public const STRONG = 'strong';

    public const LIGHT = 'light';

    public const FALLBACK = 'fallback';

    /**
     * Só a triagem automática das publicações (a análise de cada publicação que chega), separada da Padrão para escolher
     * um modelo próprio a ela. Sem configuração, segue a Padrão ({@see route()}).
     */
    public const PUBLICATIONS = 'publications';

    /** Rotas na ordem das telas; a Reserva pode ficar desligada. */
    public const ROUTES = [self::STANDARD, self::STRONG, self::LIGHT, self::PUBLICATIONS, self::FALLBACK];

    /** Nome da rota guardado em CaptainUsage.route. */
    public const ROUTE_CODE = [self::STANDARD => 'STANDARD', self::STRONG => 'STRONG', self::LIGHT => 'LIGHT', self::PUBLICATIONS => 'PUBLICATIONS', self::FALLBACK => 'FALLBACK'];

    /** @var array<string, array{model: string, effort: string|null}> */
    public const DEFAULT_ROUTES = [
        self::STANDARD => ['model' => 'claude-sonnet-5-6', 'effort' => 'medium'],
        self::STRONG => ['model' => 'claude-opus-5-6', 'effort' => 'high'],
        self::LIGHT => ['model' => 'claude-haiku-5-5', 'effort' => 'low'],
        self::PUBLICATIONS => ['model' => 'claude-sonnet-5-6', 'effort' => 'medium'],
        self::FALLBACK => ['model' => 'claude-sonnet-5-6', 'effort' => 'high'],
    ];

    /**
     * Preços da Anthropic (platform.claude.com/docs/en/about-claude/pricing, 23/12/2026), em dólares por milhão de
     * tokens. O Haiku 5.5 cobra mais em pedidos acima de 100 mil tokens; o Leve só faz tarefas curtas, então vale o
     * preço de baixo.
     *
     * @var array<string, array{input: float, output: float, cacheWrite: float, cacheRead: float}>
     */
    public const DEFAULT_PRICES = [
        'claude-opus-5-6' => ['input' => 4.0, 'output' => 20.0, 'cacheWrite' => 5.0, 'cacheRead' => 0.2],
        'claude-opus-5-5' => ['input' => 4.0, 'output' => 20.0, 'cacheWrite' => 5.0, 'cacheRead' => 0.2],
        'claude-sonnet-5-6' => ['input' => 2.0, 'output' => 10.0, 'cacheWrite' => 2.5, 'cacheRead' => 0.1],
        'claude-sonnet-5-5' => ['input' => 2.0, 'output' => 10.0, 'cacheWrite' => 2.5, 'cacheRead' => 0.1],
        'claude-haiku-5-5' => ['input' => 0.1, 'output' => 0.5, 'cacheWrite' => 0.125, 'cacheRead' => 0.01],
        'claude-fable-5-2' => ['input' => 8.0, 'output' => 40.0, 'cacheWrite' => 10.0, 'cacheRead' => 0.2],
        'claude-fable-5-1' => ['input' => 10.0, 'output' => 50.0, 'cacheWrite' => 12.5, 'cacheRead' => 0.25],
    ];

    public const PRICE_KINDS = ['input', 'output', 'cacheWrite', 'cacheRead'];

    /** @var array{valueCents: int, marginPct: int, usdBrl: float, minPerQuestion: float} */
    public const DEFAULT_CREDIT = ['valueCents' => 10, 'marginPct' => 30, 'usdBrl' => 5.5, 'minPerQuestion' => 1.0];

    /**
     * Base jurídica do assistente: tokens de trechos por pergunta (`budget`), na análise profunda (`deepBudget`) e na
     * triagem de publicações (`triageBudget`); `deepFull` manda a base inteira, com cache, na análise profunda.
     *
     * @var array{budget: int, deepBudget: int, deepFull: bool, triageBudget: int}
     */
    public const DEFAULT_LEGAL_BASE = ['budget' => 6000, 'deepBudget' => 24000, 'deepFull' => false, 'triageBudget' => 2000];

    /** Teto de cada orçamento de trechos, em tokens. */
    public const LEGAL_BASE_MAX = 120000;

    public const DEFAULT_CREDITS = 500;

    /** Documentos na base de conhecimento de todo o escritório, quando o plano não diz outro número. */
    public const DEFAULT_DOCUMENTS = 50;

    /** Assistentes do Assistente por escritório, quando o plano não diz outro número. */
    public const DEFAULT_ASSISTANTS = 3;

    /** Inteligência (effort) do modelo: quanto ele raciocina antes de responder. */
    public const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

    /** Aviso de saldo baixo: a partir de 20% dos créditos do mês. */
    public const LOW_CREDITS = 0.2;

    public function __construct(private SettingsService $settings) {}

    /** @return array<string, mixed> */
    private function raw(): array
    {
        $v = $this->settings->get(self::KEY, []);

        return is_array($v) ? $v : [];
    }

    /** @return array<string, array{models: list<array{id: string, name: string}>, at: string}> */
    public function catalog(): array
    {
        $v = $this->settings->get(self::CATALOG_KEY, []);

        return is_array($v) ? array_intersect_key($v, ['api' => true, 'subscription' => true]) : [];
    }

    /**
     * Família e versão de um modelo que o Assistente sabe usar: da geração 5 em diante, em que todos aceitam o raciocínio
     * adaptativo e as cinco inteligências. Nulo para os demais.
     *
     * @return array{family: string, version: array{int, int}}|null
     */
    public static function parse(string $model): ?array
    {
        if (! preg_match('/^claude-('.implode('|', self::FAMILIES).')-(\d{1,2})(?:-(\d{1,2}))?$/', $model, $m) || (int) $m[2] < 5) {
            return null;
        }

        return ['family' => $m[1], 'version' => [(int) $m[2], (int) ($m[3] ?? 0)]];
    }

    /**
     * Modelos para escolher: os mais novos de cada família entre os que as conexões oferecem (ou os de fábrica, antes da
     * primeira busca) e os que já estão em uso numa rota.
     *
     * @return list<string>
     */
    public function models(): array
    {
        $found = [];
        foreach ($this->catalog() as $source) {
            $found = [...$found, ...array_column($source['models'] ?? [], 'id')];
        }
        $byFamily = array_fill_keys(self::FAMILIES, []);
        foreach (array_unique($found !== [] ? $found : self::MODELS) as $id) {
            $p = self::parse((string) $id);
            if ($p !== null) {
                $byFamily[$p['family']][] = $id;
            }
        }
        $newest = static fn (string $a, string $b): int => (self::parse($b)['version'] ?? [0, 0]) <=> (self::parse($a)['version'] ?? [0, 0]);
        $routes = is_array($this->raw()['routes'] ?? null) ? $this->raw()['routes'] : [];
        foreach ($byFamily as $family => $ids) {
            usort($ids, $newest);
            $ids = array_slice($ids, 0, self::PER_FAMILY);
            foreach ($routes as $r) {
                $used = is_array($r) && is_string($r['model'] ?? null) ? $r['model'] : '';
                if ((self::parse($used)['family'] ?? null) === $family && ! in_array($used, $ids, true)) {
                    $ids[] = $used;
                }
            }
            usort($ids, $newest);
            $byFamily[$family] = $ids;
        }

        return array_merge(...array_values($byFamily));
    }

    /** "Claude Opus 5.6". */
    public static function label(string $model): string
    {
        $p = self::parse($model);

        return $p === null ? $model : 'Claude '.ucfirst($p['family']).' '.$p['version'][0].($p['version'][1] > 0 ? '.'.$p['version'][1] : '');
    }

    /**
     * Preço de fábrica: o do modelo ou, num modelo novo que a tabela ainda não tem, o do mais recente da mesma família.
     *
     * @return array{input: float, output: float, cacheWrite: float, cacheRead: float}
     */
    private static function defaultPrice(string $model): array
    {
        if (isset(self::DEFAULT_PRICES[$model])) {
            return self::DEFAULT_PRICES[$model];
        }
        $family = self::parse($model)['family'] ?? null;
        foreach (self::DEFAULT_PRICES as $id => $price) {
            if ($family !== null && self::parse($id)['family'] === $family) {
                return $price;
            }
        }

        return self::DEFAULT_PRICES['claude-opus-5-6'];
    }

    public function enabled(): bool
    {
        return (bool) ($this->raw()['enabled'] ?? false);
    }

    /** @return array{model: string, effort: string|null}|null a rota (a Reserva desligada volta nula) */
    public function route(string $name): ?array
    {
        $routes = is_array($this->raw()['routes'] ?? null) ? $this->raw()['routes'] : [];
        if ($name === self::FALLBACK && array_key_exists($name, $routes) && $routes[$name] === null) {
            return null;
        }
        // Publicações sem modelo escolhido seguem a Padrão (o que era antes de a rota existir).
        if ($name === self::PUBLICATIONS && ! is_array($routes[$name] ?? null)) {
            return $this->route(self::STANDARD);
        }
        $r = is_array($routes[$name] ?? null) ? $routes[$name] : [];
        $default = self::DEFAULT_ROUTES[$name] ?? self::DEFAULT_ROUTES[self::STANDARD];
        $model = is_string($r['model'] ?? null) && in_array($r['model'], $this->models(), true) ? $r['model'] : $default['model'];
        $effort = array_key_exists('effort', $r) ? $r['effort'] : $default['effort'];

        return ['model' => $model, 'effort' => is_string($effort) && in_array($effort, self::EFFORTS, true) ? $effort : null];
    }

    /** @return array{input: float, output: float, cacheWrite: float, cacheRead: float} */
    public function price(string $model): array
    {
        $prices = is_array($this->raw()['prices'] ?? null) ? $this->raw()['prices'] : [];
        $p = is_array($prices[$model] ?? null) ? $prices[$model] : [];
        $default = self::defaultPrice($model);
        $out = [];
        foreach ($default as $k => $v) {
            $out[$k] = is_numeric($p[$k] ?? null) ? max(0.0, (float) $p[$k]) : $v;
        }

        /** @var array{input: float, output: float, cacheWrite: float, cacheRead: float} $out */
        return $out;
    }

    /** @return array{valueCents: int, marginPct: int, usdBrl: float, minPerQuestion: float} */
    public function credit(): array
    {
        $c = is_array($this->raw()['credit'] ?? null) ? $this->raw()['credit'] : [];

        return [
            'valueCents' => max(1, (int) ($c['valueCents'] ?? self::DEFAULT_CREDIT['valueCents'])),
            'marginPct' => max(0, (int) ($c['marginPct'] ?? self::DEFAULT_CREDIT['marginPct'])),
            'usdBrl' => max(0.01, (float) ($c['usdBrl'] ?? self::DEFAULT_CREDIT['usdBrl'])),
            'minPerQuestion' => max(0.0, (float) ($c['minPerQuestion'] ?? self::DEFAULT_CREDIT['minPerQuestion'])),
        ];
    }

    /**
     * Custo de uma chamada em dólares: os tokens de cada tipo vezes o preço do modelo. `$cacheWrite1h` é a parte de
     * `$cacheWrite` gravada com validade de 1 hora (a base jurídica), que a Anthropic cobra pelo dobro da entrada em vez
     * do preço normal de gravação.
     */
    public function cost(string $model, int $input, int $output, int $cacheRead = 0, int $cacheWrite = 0, int $cacheWrite1h = 0): float
    {
        $p = $this->price($model);
        $hour = min(max(0, $cacheWrite1h), $cacheWrite);

        return ($input * $p['input'] + $output * $p['output'] + $cacheRead * $p['cacheRead'] + ($cacheWrite - $hour) * $p['cacheWrite'] + $hour * 2 * $p['input']) / 1_000_000;
    }

    /** @return array{budget: int, deepBudget: int, deepFull: bool, triageBudget: int} */
    public function legalBase(): array
    {
        $c = is_array($this->raw()['legalBase'] ?? null) ? $this->raw()['legalBase'] : [];
        $int = static fn (string $k) => max(0, min(self::LEGAL_BASE_MAX, (int) ($c[$k] ?? self::DEFAULT_LEGAL_BASE[$k])));

        return ['budget' => $int('budget'), 'deepBudget' => $int('deepBudget'), 'deepFull' => (bool) ($c['deepFull'] ?? false), 'triageBudget' => $int('triageBudget')];
    }

    /**
     * @param  array{budget?: int, deepBudget?: int, deepFull?: bool, triageBudget?: int}  $input
     */
    public function saveLegalBase(array $input, ?string $by): void
    {
        $raw = $this->raw();
        $raw['legalBase'] = [...$this->legalBase(), ...array_intersect_key($input, self::DEFAULT_LEGAL_BASE)];
        $this->settings->set(self::KEY, $raw, $by);
    }

    /**
     * Créditos de um custo em dólares: em reais pelo câmbio, com a margem de segurança, dividido pelo valor do crédito.
     * Arredonda para cima em milésimos; `$minimum` aplica o mínimo por pergunta.
     */
    public function credits(float $costUsd, bool $minimum): float
    {
        $c = $this->credit();
        $credits = $costUsd * $c['usdBrl'] * (1 + $c['marginPct'] / 100) * 100 / $c['valueCents'];
        $credits = ceil(round($credits * 1000, 6)) / 1000;

        return $minimum ? max($c['minPerQuestion'], $credits) : $credits;
    }

    public function defaultCredits(): int
    {
        return max(0, (int) ($this->raw()['defaultCredits'] ?? self::DEFAULT_CREDITS));
    }

    public function defaultDocuments(): int
    {
        return max(1, (int) ($this->raw()['defaultDocuments'] ?? self::DEFAULT_DOCUMENTS));
    }

    public function defaultAssistants(): int
    {
        return max(1, (int) ($this->raw()['defaultAssistants'] ?? self::DEFAULT_ASSISTANTS));
    }

    /** @return array{enabled: bool, credits: int, documents: int, assistants: int} */
    public function forPlan(?string $planId): array
    {
        $plans = is_array($this->raw()['plans'] ?? null) ? $this->raw()['plans'] : [];
        $p = $planId !== null && is_array($plans[$planId] ?? null) ? $plans[$planId] : [];

        return [
            'enabled' => (bool) ($p['enabled'] ?? true),
            'credits' => max(0, (int) ($p['credits'] ?? $this->defaultCredits())),
            'documents' => max(1, (int) ($p['documents'] ?? $this->defaultDocuments())),
            'assistants' => max(1, (int) ($p['assistants'] ?? $this->defaultAssistants())),
        ];
    }

    /** Documentos que o plano do escritório aceita na base de conhecimento. */
    public function documentLimit(?string $planId): int
    {
        return $this->forPlan($planId)['documents'];
    }

    /** Assistentes que o plano do escritório aceita. */
    public function assistantLimit(?string $planId): int
    {
        return $this->forPlan($planId)['assistants'];
    }

    public static function planOf(string $tenantId): ?string
    {
        return Subscription::admin()->where('tenantId', $tenantId)->value('planId');
    }

    /** O Assistente está disponível para o escritório (ligado na plataforma e no plano)? */
    public function availableFor(string $tenantId): bool
    {
        return $this->enabled() && $this->forPlan(self::planOf($tenantId))['enabled'];
    }

    /** @return array<string, mixed> */
    public function view(): array
    {
        $plans = Plan::admin()->orderBy('sortOrder')->orderBy('name')->get(['id', 'code', 'name', 'isActive']);
        $routes = [];
        foreach (self::ROUTES as $name) {
            $routes[$name] = $this->route($name);
        }
        $models = $this->models();
        $own = is_array($this->raw()['prices'] ?? null) ? $this->raw()['prices'] : [];
        $prices = [];
        foreach ($models as $m) {
            $prices[$m] = $this->price($m);
        }

        return [
            'enabled' => $this->enabled(),
            'models' => $models,
            'modelNames' => array_combine($models, array_map(self::label(...), $models)),
            // Preço herdado da família, à espera de alguém conferir.
            'estimatedPrices' => array_values(array_filter($models, static fn (string $m) => ! isset(self::DEFAULT_PRICES[$m]) && ! isset($own[$m]))),
            'modelSources' => array_map(static fn (array $s) => ['at' => $s['at'], 'models' => array_column($s['models'], 'id')], $this->catalog()) ?: new \stdClass,
            'efforts' => self::EFFORTS,
            'routes' => $routes,
            'prices' => $prices,
            'credit' => $this->credit(),
            'defaultCredits' => $this->defaultCredits(),
            'defaultDocuments' => $this->defaultDocuments(),
            'defaultAssistants' => $this->defaultAssistants(),
            'plans' => $plans->map(fn (Plan $p) => ['id' => $p->id, 'code' => $p->code, 'name' => $p->name, 'isActive' => (bool) $p->isActive, ...$this->forPlan($p->id)])->values()->all(),
        ];
    }

    /**
     * @param  array<string, mixed>  $input
     * @return list<string> os campos alterados (para a auditoria)
     */
    public function save(array $input, ?string $by): array
    {
        $raw = $this->raw();
        $changed = [];
        foreach (['enabled', 'defaultCredits', 'defaultDocuments', 'defaultAssistants'] as $k) {
            if (array_key_exists($k, $input)) {
                $raw[$k] = $input[$k];
                $changed[] = $k;
            }
        }
        if (isset($input['routes']) && is_array($input['routes'])) {
            $routes = is_array($raw['routes'] ?? null) ? $raw['routes'] : [];
            foreach (self::ROUTES as $name) {
                if (! array_key_exists($name, $input['routes'])) {
                    continue;
                }
                $r = $input['routes'][$name];
                $routes[$name] = $r === null && $name === self::FALLBACK ? null : ['model' => $r['model'], 'effort' => $r['effort'] ?? null];
            }
            $raw['routes'] = $routes;
            $changed[] = 'routes';
        }
        if (isset($input['prices']) && is_array($input['prices'])) {
            $prices = is_array($raw['prices'] ?? null) ? $raw['prices'] : [];
            foreach ($input['prices'] as $model => $p) {
                $prices[$model] = array_map('floatval', $p);
            }
            $raw['prices'] = $prices;
            $changed[] = 'prices';
        }
        if (isset($input['credit']) && is_array($input['credit'])) {
            $raw['credit'] = [...$this->credit(), ...$input['credit']];
            $changed[] = 'credit';
        }
        if (isset($input['plans']) && is_array($input['plans'])) {
            $plans = is_array($raw['plans'] ?? null) ? $raw['plans'] : [];
            foreach ($input['plans'] as $p) {
                $plans[$p['id']] = [
                    'enabled' => (bool) $p['enabled'],
                    'credits' => (int) $p['credits'],
                    'documents' => (int) ($p['documents'] ?? $this->defaultDocuments()),
                    'assistants' => (int) ($p['assistants'] ?? $this->defaultAssistants()),
                ];
            }
            $raw['plans'] = $plans;
            $changed[] = 'plans';
        }
        $this->settings->set(self::KEY, $raw, $by);

        return $changed;
    }
}
