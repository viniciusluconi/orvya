<?php

namespace App\Modules\Captain;

use App\Core\Errors\Errors;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Modules\Captain\Office\ChatGptOAuth;
use App\Modules\Captain\Office\OfficeLlmException;
use Illuminate\Support\Carbon;

/**
 * Configurações do motor do Amicus em GlobalSetting (`captain`): as contas de IA da plataforma. A da Anthropic é a chave
 * de API do Console ou o token do Claude Code (`claude setup-token`), cifrada, só com os 4 últimos caracteres na tela;
 * sem ela, vale `ANTHROPIC_API_KEY` do ambiente (config `orvya.captain.anthropic_key`). A do ChatGPT é o login do Codex
 * CLI (`codex login`), cifrado em `chatgpt`. `officeProvider` escolhe a conta do Amicus no app do escritório.
 */
class CaptainSettings
{
    public const KEY = 'captain';

    /** Contas do motor: ANTHROPIC (chave de API ou token do Claude Code) e CHATGPT (login do Codex). */
    public const PROVIDERS = ['ANTHROPIC', 'CHATGPT'];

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

    /** Remove o login do Codex; o Amicus dos escritórios volta para a Anthropic. */
    public function removeChatgpt(?string $by): void
    {
        $raw = $this->raw();
        unset($raw['chatgpt']);
        if (($raw['officeProvider'] ?? null) === 'CHATGPT') {
            $raw['officeProvider'] = 'ANTHROPIC';
        }
        $this->settings->set(self::KEY, $raw, $by);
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

    /** @return array<string, mixed> */
    public function view(): array
    {
        $raw = $this->raw();
        $own = is_string($raw['apiKeyEnc'] ?? null) && $raw['apiKeyEnc'] !== '';
        $env = ! $own && is_string(config('orvya.captain.anthropic_key')) && config('orvya.captain.anthropic_key') !== '';

        $c = $this->chatgpt();
        $key = $this->apiKey();

        return [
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
            'ready' => ['ANTHROPIC' => $this->ready('ANTHROPIC'), 'CHATGPT' => $this->ready('CHATGPT')],
        ];
    }

    /**
     * @param  array{apiKey?: string|null, removeKey?: bool, officeProvider?: string}  $input
     * @return list<string> campos alterados (para a auditoria, sem valores)
     */
    public function save(array $input, ?string $by): array
    {
        $raw = $this->raw();
        $changed = [];
        if (! empty($input['removeKey'])) {
            unset($raw['apiKeyEnc'], $raw['apiKeyLast4']);
            $changed[] = 'apiKey';
        } elseif (is_string($input['apiKey'] ?? null) && trim($input['apiKey']) !== '') {
            $key = trim($input['apiKey']);
            if (AnthropicClient::isClaudeCodeToken($key) && ! config('orvya.captain.claude_code_token')) {
                throw Errors::field('apiKey', 'A conexão pelo token do Claude Code está desligada. Use uma chave de API do Console da Anthropic.');
            }
            $raw['apiKeyEnc'] = Crypto::encrypt($key);
            $raw['apiKeyLast4'] = substr($key, -4);
            $changed[] = 'apiKey';
        }
        if (isset($input['officeProvider'])) {
            if ($input['officeProvider'] === 'CHATGPT' && ! $this->chatgptConnected()) {
                throw Errors::field('officeProvider', 'Conecte o ChatGPT antes de escolher essa conta.');
            }
            $raw['officeProvider'] = $input['officeProvider'];
            $changed[] = 'officeProvider';
        }
        $this->settings->set(self::KEY, $raw, $by);

        return $changed;
    }
}
