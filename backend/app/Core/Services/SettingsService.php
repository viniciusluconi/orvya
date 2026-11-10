<?php

namespace App\Core\Services;

use App\Core\Support\Crypto;
use App\Models\GlobalSetting;

/** Configurações globais (chave/valor JSON). */
class SettingsService
{
    public const APP_VERSION_SETTING_KEY = 'app.version';

    /** @var array<string, array{at: float, value: mixed}> */
    private array $memo = [];

    public function get(string $key, mixed $fallback = null): mixed
    {
        $memo = $key === self::APP_VERSION_SETTING_KEY ? null : ($this->memo[$key] ?? null);
        if ($memo && microtime(true) - $memo['at'] < 10.0) {
            return $memo['value'] ?? $fallback;
        }
        $row = GlobalSetting::admin()->find($key);
        $value = $row?->value ?? $fallback;
        if ($key !== self::APP_VERSION_SETTING_KEY) {
            $this->memo[$key] = ['at' => microtime(true), 'value' => $value];
        }

        return $value;
    }

    public function invalidate(string ...$keys): void
    {
        foreach ($keys as $key) {
            unset($this->memo[$key]);
        }
    }

    /** IPs autorizados a enviar notificações do provedor (asaas ou efi). */
    public function webhookAllowlist(string $provider): mixed
    {
        $saved = $this->get('billing.webhookIps');
        if (is_array($saved) && array_key_exists($provider, $saved)) {
            return $saved[$provider];
        }

        return $this->get("billing.$provider.webhookIpAllowlist", []);
    }

    public function set(string $key, mixed $value, ?string $updatedBy = null): void
    {
        unset($this->memo[$key]);
        GlobalSetting::upsertOne(['key' => $key], ['value' => $value, 'updatedBy' => $updatedBy], ['value' => $value, 'updatedBy' => $updatedBy], 'admin');
    }

    public function remove(string $key): void
    {
        unset($this->memo[$key]);
        GlobalSetting::admin()->where('key', $key)->delete();
    }

    /** @return array<string, mixed> */
    public function all(): array
    {
        return GlobalSetting::admin()->get()->mapWithKeys(fn ($r) => [$r->key => $r->value])->all();
    }

    public function enc(string $value): string
    {
        return Crypto::encrypt($value);
    }

    public function dec(string $value): string
    {
        return Crypto::decrypt($value);
    }
}
