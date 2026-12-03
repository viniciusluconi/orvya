<?php

namespace App\Modules\Captain;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;

/**
 * Configurações do Captain em GlobalSetting (`captain`): a chave da API da Anthropic da plataforma (cifrada, só os 4
 * últimos caracteres aparecem na tela), o ambiente dos Managed Agents (criado na primeira sessão), o teto de gasto
 * de cada conversa (o `budget` da sessão, em centavos de dólar) e o teto do mês (somado das sessões; ao chegar nele,
 * as conversas novas vão para a equipe).
 *
 * Sem a chave na tela, vale `ANTHROPIC_API_KEY` do ambiente (config `orvya.captain.anthropic_key`).
 */
class CaptainSettings
{
    public const KEY = 'captain';

    public const DEFAULT_SESSION_BUDGET_CENTS = 100;

    public const DEFAULT_MONTHLY_LIMIT_CENTS = 20000;

    public const DEFAULT_MODEL = 'claude-opus-5-5';

    /** Modelos aceitos no assistente (os que aceitam `system.message`, usado no contexto da conversa). */
    public const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];

    public function __construct(private SettingsService $settings) {}

    /** @return array<string, mixed> */
    private function raw(): array
    {
        $v = $this->settings->get(self::KEY, []);

        return is_array($v) ? $v : [];
    }

    public function apiKey(): ?string
    {
        $enc = $this->raw()['apiKeyEnc'] ?? null;
        if (is_string($enc) && $enc !== '') {
            return Crypto::decrypt($enc);
        }
        $env = config('orvya.captain.anthropic_key');

        return is_string($env) && $env !== '' ? $env : null;
    }

    public function configured(): bool
    {
        return $this->enabled() && $this->apiKey() !== null;
    }

    public function enabled(): bool
    {
        return (bool) ($this->raw()['enabled'] ?? true);
    }

    public function environmentId(): ?string
    {
        $v = $this->raw()['environmentId'] ?? null;

        return is_string($v) && $v !== '' ? $v : null;
    }

    public function saveEnvironmentId(string $id): void
    {
        $this->settings->set(self::KEY, ['environmentId' => $id] + $this->raw());
    }

    public function sessionBudgetCents(): int
    {
        $v = $this->raw()['sessionBudgetCents'] ?? null;

        return is_int($v) && $v >= 10 ? $v : self::DEFAULT_SESSION_BUDGET_CENTS;
    }

    public function monthlyLimitCents(): int
    {
        $v = $this->raw()['monthlyLimitCents'] ?? null;

        return is_int($v) && $v >= 0 ? $v : self::DEFAULT_MONTHLY_LIMIT_CENTS;
    }

    /** @return array{enabled: bool, configured: bool, keySource: 'settings'|'env'|null, keyLast4: string|null, environmentId: string|null, sessionBudgetCents: int, monthlyLimitCents: int, models: list<string>} */
    public function view(): array
    {
        $raw = $this->raw();
        $own = is_string($raw['apiKeyEnc'] ?? null) && $raw['apiKeyEnc'] !== '';
        $env = ! $own && is_string(config('orvya.captain.anthropic_key')) && config('orvya.captain.anthropic_key') !== '';

        return [
            'enabled' => $this->enabled(),
            'configured' => $this->configured(),
            'keySource' => $own ? 'settings' : ($env ? 'env' : null),
            'keyLast4' => $own ? ($raw['apiKeyLast4'] ?? null) : null,
            'environmentId' => $this->environmentId(),
            'sessionBudgetCents' => $this->sessionBudgetCents(),
            'monthlyLimitCents' => $this->monthlyLimitCents(),
            'models' => self::MODELS,
        ];
    }

    /**
     * @param  array{enabled?: bool, apiKey?: string|null, removeKey?: bool, sessionBudgetCents?: int, monthlyLimitCents?: int}  $input
     * @return list<string> campos alterados (para a auditoria, sem valores)
     */
    public function save(array $input, ?string $by): array
    {
        $raw = $this->raw();
        $changed = [];
        if (array_key_exists('enabled', $input)) {
            $raw['enabled'] = (bool) $input['enabled'];
            $changed[] = 'enabled';
        }
        if (! empty($input['removeKey'])) {
            unset($raw['apiKeyEnc'], $raw['apiKeyLast4'], $raw['environmentId']);
            $changed[] = 'apiKey';
        } elseif (is_string($input['apiKey'] ?? null) && trim($input['apiKey']) !== '') {
            $key = trim($input['apiKey']);
            $raw['apiKeyEnc'] = Crypto::encrypt($key);
            $raw['apiKeyLast4'] = substr($key, -4);
            // Outra chave pode ser de outra organização: o ambiente é recriado na próxima sessão.
            unset($raw['environmentId']);
            $changed[] = 'apiKey';
        }
        foreach (['sessionBudgetCents', 'monthlyLimitCents'] as $f) {
            if (isset($input[$f])) {
                $raw[$f] = (int) $input[$f];
                $changed[] = $f;
            }
        }
        $this->settings->set(self::KEY, $raw, $by);

        return $changed;
    }
}
