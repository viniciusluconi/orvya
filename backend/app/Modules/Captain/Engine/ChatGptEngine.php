<?php

namespace App\Modules\Captain\Engine;

use App\Core\Errors\Errors;
use App\Core\Services\SettingsService;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Office\ChatGptOAuth;
use App\Modules\Captain\Office\OfficeLlm;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

/**
 * Atendimento do Amicus pelo ChatGPT (o login do Codex do motor): sem Managed Agents, o próprio Orvya guarda o
 * agente (a configuração publicada de cada assistente, em GlobalSetting `captain_chatgpt_agents`) e a sessão (as
 * mensagens da conversa, 30 dias no cache) e chama a API Responses do ChatGPT pelo {@see OfficeLlm}, com as mesmas
 * ferramentas próprias do Amicus rodando no servidor. Os servidores MCP não entram por aqui: só valem nos Managed
 * Agents da Anthropic.
 */
class ChatGptEngine implements CaptainEngine
{
    public const AGENT_PREFIX = 'gpt_agent_';

    public const SESSION_PREFIX = 'gpt_sess_';

    public const ENVIRONMENT = 'chatgpt';

    private const AGENTS_KEY = 'captain_chatgpt_agents';

    private const SESSION_TTL = 2_592_000;

    /** Mensagens guardadas por conversa (as mais recentes). */
    private const MAX_HISTORY = 40;

    public function __construct(
        private CaptainSettings $settings,
        private SettingsService $store,
        private OfficeLlm $llm,
        private ChatGptOAuth $oauth,
    ) {}

    /** @return array<string, array{version: int, spec: array<string, mixed>}> */
    private function agents(): array
    {
        $v = $this->store->get(self::AGENTS_KEY, []);

        return is_array($v) ? $v : [];
    }

    public function syncAgent(array $spec, ?string $agentId, ?int $version): array
    {
        $agents = $this->agents();
        $id = $agentId !== null && isset($agents[$agentId]) ? $agentId : self::AGENT_PREFIX.Str::lower((string) Str::ulid());
        $next = (int) ($agents[$id]['version'] ?? 0) + 1;
        $agents[$id] = ['version' => $next, 'spec' => ['system' => $spec['system'], 'tools' => $spec['tools'], 'name' => $spec['name']]];
        $this->store->set(self::AGENTS_KEY, $agents);

        return ['id' => $id, 'version' => $next];
    }

    public function environment(?string $current): string
    {
        return $current ?? self::ENVIRONMENT;
    }

    public function createSession(string $agentId, int $version, string $environmentId, array $opts): string
    {
        $id = self::SESSION_PREFIX.Str::lower((string) Str::ulid());
        Cache::put(self::sessionKey($id), ['agentId' => $agentId, 'notes' => [], 'history' => []], self::SESSION_TTL);

        return $id;
    }

    public function run(string $sessionId, array $events, callable $tool, int $timeoutSeconds = 180): array
    {
        $session = Cache::get(self::sessionKey($sessionId));
        if (! is_array($session)) {
            throw Errors::rule('CAPTAIN_SESSION_EXPIRED', 'A sessão do Amicus expirou. A próxima mensagem abre outra.');
        }
        $agent = $this->agents()[$session['agentId']] ?? null;
        if (! is_array($agent)) {
            throw Errors::rule('CAPTAIN_NOT_CONFIGURED', 'O assistente ainda não foi publicado para o ChatGPT.');
        }
        foreach ($events as $e) {
            $text = trim(implode("\n", array_map(static fn (array $b) => (string) ($b['text'] ?? ''), $e['content'] ?? [])));
            if ($text === '') {
                continue;
            }
            if (($e['type'] ?? '') === 'system.message') {
                $session['notes'][] = $text;
            } elseif (($e['type'] ?? '') === 'user.message') {
                $session['history'][] = ['role' => 'user', 'content' => $text];
            }
        }
        $system = (string) $agent['spec']['system'];
        if ($session['notes'] !== []) {
            $system .= "\n\n".implode("\n\n", array_slice($session['notes'], -3));
        }
        $tools = array_map(static fn (array $t) => ['name' => $t['name'], 'description' => $t['description'], 'schema' => $t['input_schema']], $agent['spec']['tools']);
        $out = ['messages' => [], 'tools' => [], 'costCents' => null, 'inputTokens' => 0, 'outputTokens' => 0, 'stop' => 'end_turn', 'error' => null];
        $r = $this->llm->run(
            $this->settings->chatgptCredential($this->oauth),
            (string) config('orvya.captain.chatgpt_model'),
            $system,
            array_slice($session['history'], -self::MAX_HISTORY),
            $tools,
            static function (string $name, array $input) use ($tool): array {
                [$text, $error] = $tool($name, $input);

                return $error ? ['erro' => $text] : ['resultado' => $text];
            },
            4000,
        );
        $text = trim($r['text']);
        if ($text !== '') {
            $out['messages'][] = $text;
            $session['history'][] = ['role' => 'assistant', 'content' => $text];
        }
        $session['history'] = array_slice($session['history'], -self::MAX_HISTORY);
        Cache::put(self::sessionKey($sessionId), $session, self::SESSION_TTL);
        $out['tools'] = $r['tools'];
        $out['inputTokens'] = $r['inputTokens'];
        $out['outputTokens'] = $r['outputTokens'];

        return $out;
    }

    /**
     * Os servidores MCP só valem nos Managed Agents: com o ChatGPT nada é criado (o cofre que houver fica como está e a
     * credencial vazia faz a próxima publicação nos Managed Agents criar a dela).
     *
     * @return array{vaultId: ?string, credentialId: string}
     */
    public function mcpCredential(string $name, string $url, string $token, ?string $vaultId): array
    {
        return ['vaultId' => $vaultId, 'credentialId' => ''];
    }

    public function archiveVault(string $vaultId): void {}

    public function archiveAgent(string $agentId): void
    {
        $agents = $this->agents();
        unset($agents[$agentId]);
        $this->store->set(self::AGENTS_KEY, $agents);
    }

    public function complete(string $model, string $system, array $messages, int $maxTokens = 2000): array
    {
        $r = $this->llm->run($this->settings->chatgptCredential($this->oauth), (string) config('orvya.captain.chatgpt_model'), $system, $messages, [], null, $maxTokens);

        return ['text' => trim($r['text']), 'inputTokens' => $r['inputTokens'], 'outputTokens' => $r['outputTokens']];
    }

    private static function sessionKey(string $id): string
    {
        return 'captain:chatgpt-session:'.$id;
    }
}
