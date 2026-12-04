<?php

namespace App\Modules\Captain\Engine;

use Anthropic\Beta\Agents\BetaManagedAgentsAlwaysAllowPolicy;
use Anthropic\Beta\Agents\BetaManagedAgentsCustomToolInputSchema;
use Anthropic\Beta\Agents\BetaManagedAgentsCustomToolParams;
use Anthropic\Beta\Agents\BetaManagedAgentsMCPToolsetDefaultConfigParams;
use Anthropic\Beta\Agents\BetaManagedAgentsMCPToolsetParams;
use Anthropic\Beta\Agents\BetaManagedAgentsURLMCPServerParams;
use Anthropic\Beta\Vaults\Credentials\ManagedAgentsStaticBearerCreateParams;
use Anthropic\Client;
use App\Core\Errors\Errors;
use App\Modules\Captain\AnthropicClient;
use App\Modules\Captain\CaptainSettings;
use GuzzleHttp\Client as GuzzleClient;
use Throwable;

/**
 * Amicus pelos Managed Agents da Anthropic (SDK anthropic-ai/sdk). O agente não recebe o toolset de sandbox
 * (bash, arquivos, web): só as ferramentas próprias do Amicus e os servidores MCP da caixa, com permissão liberada
 * (foram cadastrados pelo Super Admin). O stream da sessão usa um transporte Guzzle com `stream` ligado, como pede o SDK.
 */
class ManagedAgentsEngine implements CaptainEngine
{
    private ?Client $client = null;

    public function __construct(private CaptainSettings $settings) {}

    private function client(): Client
    {
        if ($this->client) {
            return $this->client;
        }
        $key = $this->settings->apiKey();
        if ($key === null) {
            throw Errors::rule('CAPTAIN_NOT_CONFIGURED', 'Salve a chave da API da Anthropic ou conecte o Claude em Amicus › Motor.');
        }

        // Chave de API ou token do Claude Code (Bearer + beta de OAuth junto ao beta dos Managed Agents).
        return $this->client = AnthropicClient::for($key);
    }

    public function syncAgent(array $spec, ?string $agentId, ?int $version): array
    {
        $tools = array_map(static fn (array $t) => BetaManagedAgentsCustomToolParams::with(
            description: $t['description'],
            inputSchema: BetaManagedAgentsCustomToolInputSchema::with(properties: $t['input_schema']['properties'] ?? [], required: $t['input_schema']['required'] ?? []),
            name: $t['name'],
        ), $spec['tools']);
        $mcp = [];
        foreach ($spec['mcpServers'] as $s) {
            $mcp[] = BetaManagedAgentsURLMCPServerParams::with(name: $s['name'], url: $s['url']);
            $tools[] = BetaManagedAgentsMCPToolsetParams::with(
                mcpServerName: $s['name'],
                defaultConfig: BetaManagedAgentsMCPToolsetDefaultConfigParams::with(permissionPolicy: BetaManagedAgentsAlwaysAllowPolicy::with()),
            );
        }
        $agents = $this->client()->beta->agents;
        if ($agentId !== null && $version !== null) {
            $agent = $agents->update($agentId, description: $spec['description'], mcpServers: $mcp, metadata: $spec['metadata'], model: $spec['model'], name: $spec['name'], system: $spec['system'], tools: $tools, version: $version);
        } else {
            $agent = $agents->create(model: $spec['model'], name: $spec['name'], description: $spec['description'], mcpServers: $mcp, metadata: $spec['metadata'], system: $spec['system'], tools: $tools);
        }

        return ['id' => $agent->id, 'version' => (int) $agent->version];
    }

    public function environment(?string $current): string
    {
        if ($current !== null) {
            return $current;
        }
        $env = $this->client()->beta->environments->create(
            name: 'orvya-captain',
            config: ['type' => 'cloud', 'networking' => ['type' => 'limited', 'allow_package_managers' => false, 'allow_mcp_servers' => true]],
        );

        return $env->id;
    }

    public function createSession(string $agentId, int $version, string $environmentId, array $opts): string
    {
        $session = $this->client()->beta->sessions->create(
            agent: ['type' => 'agent', 'id' => $agentId, 'version' => $version],
            environmentID: $environmentId,
            budget: ['type' => 'limit', 'max_list_cost' => ['amount' => (string) max(1, $opts['budgetCents']), 'currency' => 'USD']],
            metadata: $opts['metadata'],
            title: mb_substr($opts['title'], 0, 120),
            vaultIDs: $opts['vaultIds'] ?: null,
        );

        return $session->id;
    }

    public function run(string $sessionId, array $events, callable $tool, int $timeoutSeconds = 180): array
    {
        $out = ['messages' => [], 'tools' => [], 'costCents' => null, 'inputTokens' => 0, 'outputTokens' => 0, 'stop' => 'end_turn', 'error' => null];
        $sessions = $this->client()->beta->sessions;
        $transport = new GuzzleClient(['stream' => true, 'read_timeout' => $timeoutSeconds, 'connect_timeout' => 10]);
        // O stream abre antes do envio: nenhum evento da resposta se perde.
        $stream = $sessions->events->streamStream($sessionId, requestOptions: ['transporter' => $transport]);
        $deadline = microtime(true) + $timeoutSeconds;
        try {
            $sessions->events->send($sessionId, events: $events);
            foreach ($stream as $event) {
                $e = json_decode((string) json_encode($event), true);
                if (! is_array($e)) {
                    continue;
                }
                $type = (string) ($e['type'] ?? '');
                if ($type === 'agent.message') {
                    $text = trim(implode('', array_map(static fn ($b) => is_array($b) && ($b['type'] ?? '') === 'text' ? (string) ($b['text'] ?? '') : '', (array) ($e['content'] ?? []))));
                    if ($text !== '') {
                        $out['messages'][] = $text;
                    }
                } elseif ($type === 'agent.custom_tool_use') {
                    $name = (string) ($e['name'] ?? '');
                    $out['tools'][] = $name;
                    try {
                        [$result, $isError] = $tool($name, is_array($e['input'] ?? null) ? $e['input'] : []);
                    } catch (Throwable $t) {
                        [$result, $isError] = ['Falha na ferramenta: '.mb_substr($t->getMessage(), 0, 200), true];
                    }
                    $sessions->events->send($sessionId, events: [[
                        'type' => 'user.custom_tool_result',
                        'custom_tool_use_id' => (string) $e['id'],
                        'content' => [['type' => 'text', 'text' => $result === '' ? 'ok' : $result]],
                        'is_error' => $isError,
                    ]]);
                } elseif ($type === 'span.model_request_end') {
                    $u = (array) ($e['model_usage'] ?? []);
                    $out['inputTokens'] += (int) ($u['input_tokens'] ?? 0) + (int) ($u['cache_read_input_tokens'] ?? 0) + (int) ($u['cache_creation_input_tokens'] ?? 0);
                    $out['outputTokens'] += (int) ($u['output_tokens'] ?? 0);
                } elseif ($type === 'session.usage') {
                    $amount = $e['usage']['list_cost']['amount'] ?? null;
                    if (is_numeric($amount)) {
                        $out['costCents'] = (int) round((float) $amount);
                    }
                } elseif ($type === 'session.error') {
                    $out['error'] = mb_substr((string) ($e['error']['message'] ?? 'Erro na sessão do Amicus.'), 0, 500);
                } elseif ($type === 'session.status_terminated') {
                    $out['stop'] = 'terminated';
                    break;
                } elseif ($type === 'session.status_idle') {
                    $reason = (string) ($e['stop_reason']['type'] ?? 'end_turn');
                    if ($reason !== 'requires_action') {
                        $out['stop'] = $reason;
                        break;
                    }
                }
                if (microtime(true) > $deadline) {
                    $sessions->events->send($sessionId, events: [['type' => 'user.interrupt']]);
                    $out['stop'] = 'timeout';
                    break;
                }
            }
        } finally {
            $stream->close();
        }

        return $out;
    }

    public function mcpCredential(string $name, string $url, string $token, ?string $vaultId): array
    {
        $vaults = $this->client()->beta->vaults;
        $vaultId ??= $vaults->create(displayName: 'Amicus · '.mb_substr($name, 0, 60), metadata: ['app' => 'orvya-captain'])->id;
        $cred = $vaults->credentials->create(vaultID: $vaultId, auth: ManagedAgentsStaticBearerCreateParams::with(token: $token, mcpServerURL: $url), displayName: mb_substr($name, 0, 60));

        return ['vaultId' => $vaultId, 'credentialId' => $cred->id];
    }

    public function archiveVault(string $vaultId): void
    {
        $this->client()->beta->vaults->archive($vaultId);
    }

    public function archiveAgent(string $agentId): void
    {
        $this->client()->beta->agents->archive($agentId);
    }

    public function complete(string $model, string $system, array $messages, int $maxTokens = 2000): array
    {
        $m = $this->client()->messages->create(maxTokens: $maxTokens, messages: $messages, model: $model, system: $system, thinking: ['type' => 'adaptive']);
        $text = '';
        foreach ($m->content as $block) {
            if (($block->type ?? null) === 'text') {
                $text .= $block->text;
            }
        }

        return ['text' => trim($text), 'inputTokens' => (int) $m->usage->inputTokens, 'outputTokens' => (int) $m->usage->outputTokens];
    }
}
