<?php

namespace App\Modules\Captain;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use Illuminate\Support\Carbon;

/**
 * Configurações do Captain em GlobalSetting (`captain`): a chave de API única do Claude, cifrada, da qual a tela só vê
 * os 4 últimos caracteres. Sem ela, vale `ANTHROPIC_API_KEY` do ambiente (config `orvya.captain.anthropic_key`).
 *
 * Quando a Anthropic recusa a chave, o erro fica guardado aqui ({@see recordFailure()}) e aparece em
 * Super Admin › Captain › Configurações, que é onde alguém pode trocá-la.
 */
class CaptainSettings
{
    public const KEY = 'captain';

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

    public function ready(): bool
    {
        return $this->apiKey() !== null;
    }

    /** @return array<string, mixed> */
    public function view(): array
    {
        $raw = $this->raw();
        $own = is_string($raw['apiKeyEnc'] ?? null) && $raw['apiKeyEnc'] !== '';
        $env = ! $own && is_string(config('orvya.captain.anthropic_key')) && config('orvya.captain.anthropic_key') !== '';

        return [
            'keySource' => $own ? 'settings' : ($env ? 'env' : null),
            'keyLast4' => $own ? ($raw['apiKeyLast4'] ?? null) : null,
            'ready' => $this->ready(),
            'lastError' => $raw['lastError'] ?? null,
            'lastErrorAt' => $raw['lastErrorAt'] ?? null,
        ];
    }

    /**
     * @param  array{apiKey?: string|null, removeKey?: bool}  $input
     * @return list<string> campos alterados (para a auditoria, sem valores)
     */
    public function save(array $input, ?string $by): array
    {
        $raw = $this->raw();
        $changed = [];
        if (! empty($input['removeKey'])) {
            unset($raw['apiKeyEnc'], $raw['apiKeyLast4'], $raw['lastError'], $raw['lastErrorAt']);
            $changed[] = 'apiKey';
        } elseif (is_string($input['apiKey'] ?? null) && trim($input['apiKey']) !== '') {
            $key = trim($input['apiKey']);
            $raw['apiKeyEnc'] = Crypto::encrypt($key);
            $raw['apiKeyLast4'] = substr($key, -4);
            unset($raw['lastError'], $raw['lastErrorAt']);
            $changed[] = 'apiKey';
        }
        $this->settings->set(self::KEY, $raw, $by);

        return $changed;
    }

    /** A Anthropic recusou a chave: fica registrado para quem cuida da plataforma. */
    public function recordFailure(string $message): void
    {
        $raw = $this->raw();
        $raw['lastError'] = mb_substr($message, 0, 500);
        $raw['lastErrorAt'] = Carbon::now()->toIso8601String();
        $this->settings->set(self::KEY, $raw, null);
    }

    public function clearFailure(): void
    {
        $raw = $this->raw();
        if (! isset($raw['lastError'])) {
            return;
        }
        unset($raw['lastError'], $raw['lastErrorAt']);
        $this->settings->set(self::KEY, $raw, null);
    }
}
