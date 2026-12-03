<?php

namespace App\Modules\Captain\Engine;

/**
 * Motor do Captain. Em produção são os Managed Agents da Anthropic (`ManagedAgentsEngine`): cada assistente vira um
 * agente versionado, cada conversa uma sessão, e as ferramentas do Captain (FAQ, passar para a equipe, notas,
 * etiquetas, ferramentas HTTP) rodam no servidor do Orvya como ferramentas próprias. As tarefas curtas (reescrever,
 * resumir, sugerir resposta, FAQ a partir da conversa) usam a API de mensagens (`complete`). Nos testes, `FakeEngine`.
 */
interface CaptainEngine
{
    /**
     * Cria ou atualiza o agente. $spec: name, description, model, system, tools (ferramentas próprias: name,
     * description, input_schema), mcpServers (name, url).
     *
     * @param  array{name: string, description: string, model: string, system: string, tools: list<array{name: string, description: string, input_schema: array<string, mixed>}>, mcpServers: list<array{name: string, url: string}>, metadata: array<string, string>}  $spec
     * @return array{id: string, version: int}
     */
    public function syncAgent(array $spec, ?string $agentId, ?int $version): array;

    /** Ambiente dos Managed Agents (o de $current ou um novo, com a rede limitada aos servidores MCP). */
    public function environment(?string $current): string;

    /**
     * @param  array{budgetCents: int, vaultIds: list<string>, title: string, metadata: array<string, string>}  $opts
     */
    public function createSession(string $agentId, int $version, string $environmentId, array $opts): string;

    /**
     * Manda os eventos (user.message, system.message) e acompanha a sessão até ela parar. Cada ferramenta própria
     * chamada pelo agente passa por $tool(name, input), que devolve [texto, erro?]; o resultado volta à sessão.
     *
     * @param  list<array<string, mixed>>  $events
     * @param  callable(string, array<string, mixed>): array{0: string, 1: bool}  $tool
     * @return array{messages: list<string>, tools: list<string>, costCents: int|null, inputTokens: int, outputTokens: int, stop: string, error: string|null}
     */
    public function run(string $sessionId, array $events, callable $tool, int $timeoutSeconds = 180): array;

    /**
     * Cofre com o token de um servidor MCP (`static_bearer`, pela URL). Sem $vaultId, cria o cofre.
     *
     * @return array{vaultId: string, credentialId: string}
     */
    public function mcpCredential(string $name, string $url, string $token, ?string $vaultId): array;

    public function archiveVault(string $vaultId): void;

    public function archiveAgent(string $agentId): void;

    /**
     * Uma chamada à API de mensagens (tarefas curtas do editor e do Copilot).
     *
     * @param  list<array{role: 'user'|'assistant', content: string}>  $messages
     * @return array{text: string, inputTokens: int, outputTokens: int}
     */
    public function complete(string $model, string $system, array $messages, int $maxTokens = 2000): array;
}
