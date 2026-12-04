<?php

namespace App\Modules\Captain\Office;

use App\Core\Services\SettingsService;
use App\Models\Plan;
use App\Models\Subscription;

/**
 * Política do Captain nos escritórios (Super Admin › Captain › App dos escritórios), em GlobalSetting
 * `captain.office`:
 *
 * - `enabled`: o Captain aparece no app dos escritórios (desligado por padrão).
 * - `providers`: quais contas de IA o escritório pode escolher (Captain, ChatGPT pela assinatura, Claude por chave).
 * - `plans`: por plano, se libera o Captain e quantas ações do Captain (a IA do Orvya) estão incluídas por mês.
 *   Plano sem entrada usa `defaultIncludedActions` e fica liberado.
 * - `extraActionCents`: preço de cada ação além da franquia, em centavos de real (0: sem ações extras, a franquia é
 *   o teto).
 * - `model`: o modelo Claude do Captain (chave da plataforma).
 *
 * Com ChatGPT e Claude, o custo é da conta do escritório: a franquia não se aplica, só o teto do escritório.
 */
class OfficePolicy
{
    public const KEY = 'captain.office';

    public const PROVIDERS = ['CAPTAIN', 'CHATGPT', 'CLAUDE'];

    public const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];

    public const DEFAULT_MODEL = 'claude-opus-5-5';

    public const DEFAULT_INCLUDED = 100;

    public function __construct(private SettingsService $settings) {}

    /** @return array<string, mixed> */
    private function raw(): array
    {
        $v = $this->settings->get(self::KEY, []);

        return is_array($v) ? $v : [];
    }

    public function enabled(): bool
    {
        return (bool) ($this->raw()['enabled'] ?? false);
    }

    /** @return array{CAPTAIN: bool, CHATGPT: bool, CLAUDE: bool} */
    public function providers(): array
    {
        $p = is_array($this->raw()['providers'] ?? null) ? $this->raw()['providers'] : [];

        return ['CAPTAIN' => (bool) ($p['CAPTAIN'] ?? true), 'CHATGPT' => (bool) ($p['CHATGPT'] ?? true), 'CLAUDE' => (bool) ($p['CLAUDE'] ?? true)];
    }

    public function model(): string
    {
        $m = $this->raw()['model'] ?? null;

        return is_string($m) && in_array($m, self::CLAUDE_MODELS, true) ? $m : self::DEFAULT_MODEL;
    }

    public function extraActionCents(): int
    {
        return max(0, (int) ($this->raw()['extraActionCents'] ?? 0));
    }

    public function defaultIncluded(): int
    {
        return max(0, (int) ($this->raw()['defaultIncludedActions'] ?? self::DEFAULT_INCLUDED));
    }

    /** @return array{enabled: bool, includedActions: int} */
    public function forPlan(?string $planId): array
    {
        $plans = is_array($this->raw()['plans'] ?? null) ? $this->raw()['plans'] : [];
        $p = $planId !== null && is_array($plans[$planId] ?? null) ? $plans[$planId] : [];

        return ['enabled' => (bool) ($p['enabled'] ?? true), 'includedActions' => max(0, (int) ($p['includedActions'] ?? $this->defaultIncluded()))];
    }

    public static function planOf(string $tenantId): ?string
    {
        return Subscription::admin()->where('tenantId', $tenantId)->value('planId');
    }

    /** O Captain está disponível para o escritório (ligado na plataforma e no plano)? */
    public function availableFor(string $tenantId): bool
    {
        return $this->enabled() && $this->forPlan(self::planOf($tenantId))['enabled'];
    }

    /** @return array<string, mixed> */
    public function view(): array
    {
        $plans = Plan::admin()->orderBy('sortOrder')->orderBy('name')->get(['id', 'code', 'name', 'isActive']);

        return [
            'enabled' => $this->enabled(),
            'providers' => $this->providers(),
            'model' => $this->model(),
            'models' => self::CLAUDE_MODELS,
            'extraActionCents' => $this->extraActionCents(),
            'defaultIncludedActions' => $this->defaultIncluded(),
            'plans' => $plans->map(fn (Plan $p) => ['id' => $p->id, 'code' => $p->code, 'name' => $p->name, 'isActive' => (bool) $p->isActive, ...$this->forPlan($p->id)])->values()->all(),
            'chatgptReady' => ChatGptOAuth::configured(),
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
        foreach (['enabled', 'model', 'extraActionCents', 'defaultIncludedActions'] as $k) {
            if (array_key_exists($k, $input)) {
                $raw[$k] = $input[$k];
                $changed[] = $k;
            }
        }
        if (isset($input['providers']) && is_array($input['providers'])) {
            $raw['providers'] = [...$this->providers(), ...array_intersect_key($input['providers'], array_flip(self::PROVIDERS))];
            $changed[] = 'providers';
        }
        if (isset($input['plans']) && is_array($input['plans'])) {
            $plans = is_array($raw['plans'] ?? null) ? $raw['plans'] : [];
            foreach ($input['plans'] as $p) {
                $plans[$p['id']] = ['enabled' => (bool) $p['enabled'], 'includedActions' => (int) $p['includedActions']];
            }
            $raw['plans'] = $plans;
            $changed[] = 'plans';
        }
        $this->settings->set(self::KEY, $raw, $by);

        return $changed;
    }
}
