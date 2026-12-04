<?php

namespace App\Modules\Captain\Engine;

/**
 * Motor de testes: guarda o que foi pedido e responde com o roteiro de `$script` (uma entrada por `run`). Cada
 * entrada pode chamar ferramentas (`tools`: [name, input]) antes das mensagens; o resultado de cada ferramenta fica
 * em `$toolResults`.
 */
class FakeEngine implements CaptainEngine
{
    /** @var list<array{messages?: list<string>, tools?: list<array{0: string, 1: array<string, mixed>}>, costCents?: int, stop?: string, error?: string, throw?: string}> */
    public array $script = [];

    /** @var list<array<string, mixed>> */
    public array $agents = [];

    /** @var list<array<string, mixed>> */
    public array $sessions = [];

    /** @var list<array{sessionId: string, events: list<array<string, mixed>>}> */
    public array $runs = [];

    /** @var list<array{0: string, 1: string, 2: bool}> */
    public array $toolResults = [];

    /** @var list<array<string, mixed>> */
    public array $completions = [];

    public string $completion = 'Texto do Captain.';

    public array $archived = [];

    private int $seq = 0;

    public function syncAgent(array $spec, ?string $agentId, ?int $version): array
    {
        $this->agents[] = $spec + ['agentId' => $agentId, 'version' => $version];

        return ['id' => $agentId ?? 'agent_'.(++$this->seq), 'version' => ($version ?? 0) + 1];
    }

    public function environment(?string $current): string
    {
        return $current ?? 'env_fake';
    }

    public function createSession(string $agentId, int $version, string $environmentId, array $opts): string
    {
        $id = 'sesn_'.(++$this->seq);
        $this->sessions[] = ['id' => $id, 'agentId' => $agentId, 'version' => $version, 'environmentId' => $environmentId] + $opts;

        return $id;
    }

    public function run(string $sessionId, array $events, callable $tool, int $timeoutSeconds = 180): array
    {
        $this->runs[] = ['sessionId' => $sessionId, 'events' => $events];
        $step = array_shift($this->script) ?? ['messages' => ['Olá! Como posso ajudar?']];
        if (isset($step['throw'])) {
            throw new \RuntimeException($step['throw']);
        }
        $names = [];
        foreach ($step['tools'] ?? [] as [$name, $input]) {
            [$text, $isError] = $tool($name, $input);
            $this->toolResults[] = [$name, $text, $isError];
            $names[] = $name;
        }

        return [
            'messages' => $step['messages'] ?? [],
            'tools' => $names,
            'costCents' => $step['costCents'] ?? 3,
            'inputTokens' => 100,
            'outputTokens' => 20,
            'stop' => $step['stop'] ?? 'end_turn',
            'error' => $step['error'] ?? null,
        ];
    }

    public function mcpCredential(string $name, string $url, string $token, ?string $vaultId): array
    {
        return ['vaultId' => $vaultId ?? 'vlt_'.(++$this->seq), 'credentialId' => 'cred_'.(++$this->seq)];
    }

    public function archiveVault(string $vaultId): void
    {
        $this->archived[] = $vaultId;
    }

    public function archiveAgent(string $agentId): void
    {
        $this->archived[] = $agentId;
    }

    public function complete(string $model, string $system, array $messages, int $maxTokens = 2000): array
    {
        $this->completions[] = ['model' => $model, 'system' => $system, 'messages' => $messages];

        return ['text' => $this->completion, 'inputTokens' => 50, 'outputTokens' => 10];
    }
}
