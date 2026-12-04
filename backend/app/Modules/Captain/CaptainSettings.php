<?php

namespace App\Modules\Captain;

use App\Core\Errors\Errors;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\CaptainAssistant;
use App\Models\CaptainSession;
use App\Modules\Captain\Office\ChatGptOAuth;
use App\Modules\Captain\Office\OfficeLlmException;
use Illuminate\Support\Carbon;

/**
 * Configurações do Amicus em GlobalSetting (`captain`): a chave da API da Anthropic da plataforma (cifrada, só os 4
 * últimos caracteres aparecem na tela), o ambiente dos Managed Agents (criado na primeira sessão), o teto de gasto
 * de cada conversa (o `budget` da sessão, em centavos de dólar) e o teto do mês (somado das sessões; ao chegar nele,
 * as conversas novas vão para a equipe).
 *
 * Sem a chave na tela, vale `ANTHROPIC_API_KEY` do ambiente (config `orvya.captain.anthropic_key`).
 *
 * Contas do motor: a da Anthropic (a chave de API do Console ou o token do Claude Code, `claude setup-token`, no mesmo
 * lugar) e a do ChatGPT (o login do Codex CLI, `codex login`, cifrado em `chatgpt`). `officeProvider` escolhe a conta
 * do Amicus no app do escritório; `supportProvider`, a do Atendimento (com a Anthropic, os Managed Agents; com o
 * ChatGPT, o motor próprio {@see Engine\ChatGptEngine}).
 */
class CaptainSettings
{
    public const KEY = 'captain';

    public const DEFAULT_SESSION_BUDGET_CENTS = 100;

    public const DEFAULT_MONTHLY_LIMIT_CENTS = 20000;

    public const DEFAULT_MODEL = 'claude-opus-5-5';

    /** Contas do motor: ANTHROPIC (chave de API ou token do Claude Code) e CHATGPT (login do Codex). */
    public const PROVIDERS = ['ANTHROPIC', 'CHATGPT'];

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
        return $this->enabled() && $this->ready($this->supportProvider());
    }

    /** A conta tem credencial: ANTHROPIC, a chave ou o token; CHATGPT, o login do Codex. */
    public function ready(string $provider): bool
    {
        return $provider === 'CHATGPT' ? $this->chatgptConnected() : $this->apiKey() !== null;
    }

    /** Conta do Amicus no app do escritório (a opção "Amicus" da conta de IA de cada escritório). */
    public function officeProvider(): string
    {
        return self::provider($this->raw()['officeProvider'] ?? null);
    }

    /** Conta do Atendimento (os assistentes das caixas de entrada). */
    public function supportProvider(): string
    {
        return self::provider($this->raw()['supportProvider'] ?? null);
    }

    private static function provider(mixed $v): string
    {
        return is_string($v) && in_array($v, self::PROVIDERS, true) ? $v : 'ANTHROPIC';
    }

    /** @return array<string, mixed> */
    private function chatgpt(): array
    {
        $v = $this->raw()['chatgpt'] ?? null;

        return is_array($v) ? $v : [];
    }

    public function chatgptConnected(): bool
    {
        return is_string($this->chatgpt()['accessEnc'] ?? null);
    }

    /** @param  array{accessToken: string, refreshToken: ?string, expiresAt: int, accountId: ?string, email: ?string, plan: ?string}  $t */
    public function saveChatgpt(array $t, ?string $by): void
    {
        $this->settings->set(self::KEY, ['chatgpt' => [
            'accessEnc' => Crypto::encrypt($t['accessToken']),
            'refreshEnc' => $t['refreshToken'] !== null ? Crypto::encrypt($t['refreshToken']) : null,
            'expiresAt' => $t['expiresAt'],
            'accountId' => $t['accountId'],
            'email' => $t['email'],
            'plan' => $t['plan'],
            'connectedAt' => Carbon::now()->toIso8601String(),
        ]] + $this->raw(), $by);
    }

    /** Remove o login do Codex; as contas que usavam o ChatGPT voltam para a Anthropic. */
    public function removeChatgpt(?string $by): void
    {
        $raw = $this->raw();
        $support = $this->supportProvider();
        unset($raw['chatgpt']);
        if (($raw['officeProvider'] ?? null) === 'CHATGPT') {
            $raw['officeProvider'] = 'ANTHROPIC';
        }
        if ($support === 'CHATGPT') {
            $raw['supportProvider'] = 'ANTHROPIC';
        }
        $this->settings->set(self::KEY, $raw, $by);
        if ($support === 'CHATGPT') {
            self::resetAgents();
        }
    }

    /**
     * Credencial do ChatGPT para o OfficeLlmClient (provider CHATGPT), renovando o token do Codex perto de vencer.
     *
     * @return array{provider: 'CHATGPT', accessToken: string, accountId: ?string}
     */
    public function chatgptCredential(ChatGptOAuth $oauth): array
    {
        $c = $this->chatgpt();
        if (! is_string($c['accessEnc'] ?? null)) {
            throw Errors::rule('CAPTAIN_NOT_CONFIGURED', 'Conecte o ChatGPT em Amicus › Motor.');
        }
        $access = Crypto::decrypt($c['accessEnc']);
        if ((int) ($c['expiresAt'] ?? 0) > 0 && (int) $c['expiresAt'] < time() + 120) {
            if (! is_string($c['refreshEnc'] ?? null)) {
                throw new OfficeLlmException('AUTH', 'O login do Codex do motor venceu. Conecte o ChatGPT de novo em Amicus › Motor.');
            }
            $t = $oauth->refresh(Crypto::decrypt($c['refreshEnc']));
            $access = $t['accessToken'];
            $this->saveChatgpt([
                'accessToken' => $t['accessToken'],
                'refreshToken' => $t['refreshToken'] ?? Crypto::decrypt($c['refreshEnc']),
                'expiresAt' => $t['expiresAt'],
                'accountId' => $t['accountId'] ?? ($c['accountId'] ?? null),
                'email' => $c['email'] ?? null,
                'plan' => $c['plan'] ?? null,
            ], null);
            $c['accountId'] = $t['accountId'] ?? ($c['accountId'] ?? null);
        }

        return ['provider' => 'CHATGPT', 'accessToken' => $access, 'accountId' => is_string($c['accountId'] ?? null) ? $c['accountId'] : null];
    }

    /**
     * Troca da conta do Atendimento: os agentes e as sessões são de um motor só, então os assistentes voltam a ser
     * publicados no motor novo e cada conversa abre uma sessão nova na próxima mensagem.
     */
    private static function resetAgents(): void
    {
        CaptainAssistant::admin()->update(['anthropicAgentId' => null, 'anthropicAgentVersion' => null, 'syncedAt' => null]);
        CaptainSession::admin()->update(['agentVersion' => null]);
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

    /** @return array<string, mixed> */
    public function view(): array
    {
        $raw = $this->raw();
        $own = is_string($raw['apiKeyEnc'] ?? null) && $raw['apiKeyEnc'] !== '';
        $env = ! $own && is_string(config('orvya.captain.anthropic_key')) && config('orvya.captain.anthropic_key') !== '';

        $c = $this->chatgpt();
        $key = $this->apiKey();

        return [
            'enabled' => $this->enabled(),
            'configured' => $this->configured(),
            'keySource' => $own ? 'settings' : ($env ? 'env' : null),
            'keyLast4' => $own ? ($raw['apiKeyLast4'] ?? null) : null,
            // Credencial da Anthropic: chave de API do Console ou token do Claude Code.
            'keyKind' => $key === null ? null : (AnthropicClient::isClaudeCodeToken($key) ? 'CLAUDE_CODE' : 'API_KEY'),
            'codeTokenAvailable' => (bool) config('orvya.captain.claude_code_token'),
            // Login pelo servidor (popup com o link); sem ele, o token/auth.json é colado.
            'serverLogin' => CliLogin::configured(),
            'chatgpt' => [
                'connected' => $this->chatgptConnected(),
                'email' => $c['email'] ?? null,
                'plan' => $c['plan'] ?? null,
                'connectedAt' => $c['connectedAt'] ?? null,
                'codexAvailable' => ChatGptOAuth::codexEnabled(),
            ],
            'officeProvider' => $this->officeProvider(),
            'supportProvider' => $this->supportProvider(),
            'ready' => ['ANTHROPIC' => $this->ready('ANTHROPIC'), 'CHATGPT' => $this->ready('CHATGPT')],
            'environmentId' => $this->environmentId(),
            'sessionBudgetCents' => $this->sessionBudgetCents(),
            'monthlyLimitCents' => $this->monthlyLimitCents(),
            'models' => self::MODELS,
        ];
    }

    /**
     * @param  array{enabled?: bool, apiKey?: string|null, removeKey?: bool, sessionBudgetCents?: int, monthlyLimitCents?: int, officeProvider?: string, supportProvider?: string}  $input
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
            if (AnthropicClient::isClaudeCodeToken($key) && ! config('orvya.captain.claude_code_token')) {
                throw Errors::field('apiKey', 'A conexão pelo token do Claude Code está desligada. Use uma chave de API do Console da Anthropic.');
            }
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
        $supportBefore = $this->supportProvider();
        foreach (['officeProvider', 'supportProvider'] as $f) {
            if (isset($input[$f])) {
                if ($input[$f] === 'CHATGPT' && ! $this->chatgptConnected()) {
                    throw Errors::field($f, 'Conecte o ChatGPT antes de escolher essa conta.');
                }
                $raw[$f] = $input[$f];
                $changed[] = $f;
            }
        }
        $this->settings->set(self::KEY, $raw, $by);
        if ($this->supportProvider() !== $supportBefore) {
            self::resetAgents();
        }

        return $changed;
    }
}
