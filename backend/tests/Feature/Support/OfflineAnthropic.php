<?php

namespace Tests\Feature\Support;

use Anthropic\Client;
use App\Core\Services\SettingsService;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\ClaudeCodeCli;
use RuntimeException;

/**
 * Integração Anthropic sem rede: chave, modo e liga/desliga configuráveis. Nenhum cliente real é criado (`client`
 * falha) e o Claude Code nunca roda (`cli` conta a tentativa e falha). `complete` devolve as respostas roteirizadas da
 * geração da referência.
 */
class OfflineAnthropic extends AnthropicService
{
    public int $cliCalls = 0;

    public int $clientCalls = 0;

    /** @var list<string> */
    public array $completions = [];

    /** @var list<array{system: string, prompt: string}> */
    public array $prompts = [];

    public function __construct(public ?string $key = 'sk-ant-teste-falso', public string $fakeMode = 'api', public bool $on = true)
    {
        parent::__construct(app(SettingsService::class));
    }

    public function apiKey(): ?string
    {
        return $this->key;
    }

    public function oauthToken(): ?string
    {
        return 'sk-ant-oat-token-falso-123';
    }

    public function enabled(): bool
    {
        return $this->on;
    }

    public function mode(): string
    {
        return $this->fakeMode;
    }

    public function client(int $timeout = 180): Client
    {
        $this->clientCalls++;
        throw new RuntimeException('Sem rede nos testes: a chamada à Anthropic é simulada.');
    }

    public function cli(): ClaudeCodeCli
    {
        $this->cliCalls++;
        throw new RuntimeException('O Claude Code não pode ser usado nos testes do Atendimento.');
    }

    public function complete(string $system, string $prompt, int $maxTokens = 16000): string
    {
        $this->prompts[] = ['system' => $system, 'prompt' => $prompt];

        return array_shift($this->completions) ?? throw new RuntimeException('Sem resposta roteirizada para a geração.');
    }
}
