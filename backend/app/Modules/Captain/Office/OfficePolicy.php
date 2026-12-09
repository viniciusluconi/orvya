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
 * - `plans`: por plano, se libera o Captain, quantas respostas estão incluídas por mês e quantos documentos e
 *   assistentes a base de conhecimento aceita. Plano sem entrada usa os padrões (`defaultIncludedActions`,
 *   `defaultDocuments`, `defaultAssistants`) e fica liberado.
 * - `extraActionCents`: preço de cada resposta além da franquia, em centavos de real (0: sem respostas extras, a
 *   franquia é o teto).
 * - `model` e `effort`: o modelo do Claude e quanto ele raciocina antes de responder, iguais para todos os escritórios
 *   (a chave de API é uma só, da plataforma).
 */
class OfficePolicy
{
    public const KEY = 'captain.office';

    public const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];

    public const DEFAULT_MODEL = 'claude-opus-5-5';

    public const DEFAULT_INCLUDED = 100;

    /** Documentos na base de conhecimento de todo o escritório, quando o plano não diz outro número. */
    public const DEFAULT_DOCUMENTS = 50;

    /** Assistentes do Captain por escritório, quando o plano não diz outro número. */
    public const DEFAULT_ASSISTANTS = 3;

    /** Inteligência (effort) do modelo: quanto ele raciocina antes de responder. */
    public const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

    /** Padrão do Claude Opus 5.5 na API. */
    public const DEFAULT_EFFORT = 'medium';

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

    public function effort(): string
    {
        $e = $this->raw()['effort'] ?? null;

        return is_string($e) && in_array($e, self::EFFORTS, true) ? $e : self::DEFAULT_EFFORT;
    }

    public function model(): string
    {
        $m = $this->raw()['model'] ?? null;

        return is_string($m) && in_array($m, self::MODELS, true) ? $m : self::DEFAULT_MODEL;
    }

    public function extraActionCents(): int
    {
        return max(0, (int) ($this->raw()['extraActionCents'] ?? 0));
    }

    public function defaultIncluded(): int
    {
        return max(0, (int) ($this->raw()['defaultIncludedActions'] ?? self::DEFAULT_INCLUDED));
    }

    public function defaultDocuments(): int
    {
        return max(1, (int) ($this->raw()['defaultDocuments'] ?? self::DEFAULT_DOCUMENTS));
    }

    public function defaultAssistants(): int
    {
        return max(1, (int) ($this->raw()['defaultAssistants'] ?? self::DEFAULT_ASSISTANTS));
    }

    /** @return array{enabled: bool, includedActions: int, documents: int, assistants: int} */
    public function forPlan(?string $planId): array
    {
        $plans = is_array($this->raw()['plans'] ?? null) ? $this->raw()['plans'] : [];
        $p = $planId !== null && is_array($plans[$planId] ?? null) ? $plans[$planId] : [];

        return [
            'enabled' => (bool) ($p['enabled'] ?? true),
            'includedActions' => max(0, (int) ($p['includedActions'] ?? $this->defaultIncluded())),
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
            'model' => $this->model(),
            'models' => self::MODELS,
            'effort' => $this->effort(),
            'efforts' => self::EFFORTS,
            'extraActionCents' => $this->extraActionCents(),
            'defaultIncludedActions' => $this->defaultIncluded(),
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
        foreach (['enabled', 'model', 'effort', 'extraActionCents', 'defaultIncludedActions', 'defaultDocuments', 'defaultAssistants'] as $k) {
            if (array_key_exists($k, $input)) {
                $raw[$k] = $input[$k];
                $changed[] = $k;
            }
        }
        if (isset($input['plans']) && is_array($input['plans'])) {
            $plans = is_array($raw['plans'] ?? null) ? $raw['plans'] : [];
            foreach ($input['plans'] as $p) {
                $plans[$p['id']] = [
                    'enabled' => (bool) $p['enabled'],
                    'includedActions' => (int) $p['includedActions'],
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
