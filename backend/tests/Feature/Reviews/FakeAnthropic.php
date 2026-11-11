<?php

namespace Tests\Feature\Reviews;

use App\Core\Services\SettingsService;
use App\Modules\Reviews\Ai\AnthropicService;

/** Anthropic configurada sem rede: o modelo é roteirizado no agente. */
class FakeAnthropic extends AnthropicService
{
    public function __construct(public string $fakeMode = 'api', public ?string $fakeEffort = 'low')
    {
        parent::__construct(app(SettingsService::class));
    }

    public function mode(): string
    {
        return $this->fakeMode;
    }

    public function effort(): string
    {
        return $this->fakeEffort ?? parent::effort();
    }

    public function apiKey(): ?string
    {
        return 'sk-ant-teste-falso';
    }

    public function oauthToken(): ?string
    {
        return 'sk-ant-oat-token-falso-123';
    }

    public function enabled(): bool
    {
        return true;
    }
}
