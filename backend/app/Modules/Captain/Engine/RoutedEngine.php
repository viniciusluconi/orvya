<?php

namespace App\Modules\Captain\Engine;

use App\Modules\Captain\CaptainSettings;

/**
 * Motor do Atendimento conforme a conta escolhida no Motor do Amicus: Anthropic ({@see ManagedAgentsEngine}, com a
 * chave de API ou o token do Claude Code) ou ChatGPT ({@see ChatGptEngine}, com o login do Codex). As sessões e os
 * agentes já criados vão para o motor que os criou (pelo prefixo do id); a troca de conta republica os assistentes
 * ({@see CaptainSettings::save()}).
 */
class RoutedEngine implements CaptainEngine
{
    public function __construct(
        private CaptainSettings $settings,
        private ManagedAgentsEngine $anthropic,
        private ChatGptEngine $chatgpt,
    ) {}

    private function current(): CaptainEngine
    {
        return $this->settings->supportProvider() === 'CHATGPT' ? $this->chatgpt : $this->anthropic;
    }

    private static function isChatgpt(?string $id): bool
    {
        return $id !== null && (str_starts_with($id, ChatGptEngine::AGENT_PREFIX) || str_starts_with($id, ChatGptEngine::SESSION_PREFIX));
    }

    public function syncAgent(array $spec, ?string $agentId, ?int $version): array
    {
        $engine = $this->current();
        // Agente do outro motor (a conta mudou): publica um novo no motor atual.
        $own = $agentId !== null && self::isChatgpt($agentId) === ($engine === $this->chatgpt);

        return $engine->syncAgent($spec, $own ? $agentId : null, $own ? $version : null);
    }

    public function environment(?string $current): string
    {
        if ($this->current() === $this->chatgpt) {
            return $this->chatgpt->environment($current);
        }

        return $this->anthropic->environment($current === ChatGptEngine::ENVIRONMENT ? null : $current);
    }

    public function createSession(string $agentId, int $version, string $environmentId, array $opts): string
    {
        return self::isChatgpt($agentId)
            ? $this->chatgpt->createSession($agentId, $version, $environmentId, $opts)
            : $this->anthropic->createSession($agentId, $version, $environmentId, $opts);
    }

    public function run(string $sessionId, array $events, callable $tool, int $timeoutSeconds = 180): array
    {
        return (self::isChatgpt($sessionId) ? $this->chatgpt : $this->anthropic)->run($sessionId, $events, $tool, $timeoutSeconds);
    }

    public function mcpCredential(string $name, string $url, string $token, ?string $vaultId): array
    {
        return $this->current()->mcpCredential($name, $url, $token, $vaultId);
    }

    public function archiveVault(string $vaultId): void
    {
        if ($vaultId !== '' && $vaultId !== ChatGptEngine::ENVIRONMENT) {
            $this->anthropic->archiveVault($vaultId);
        }
    }

    public function archiveAgent(string $agentId): void
    {
        (self::isChatgpt($agentId) ? $this->chatgpt : $this->anthropic)->archiveAgent($agentId);
    }

    public function complete(string $model, string $system, array $messages, int $maxTokens = 2000): array
    {
        return $this->current()->complete($model, $system, $messages, $maxTokens);
    }
}
