<?php

namespace App\Modules\Reviews;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Git\GitHubService;
use App\Modules\Reviews\Tasks\AdminTaskService;
use App\Modules\Reviews\Tasks\ExecutorStatus;

/**
 * Integrações › Anthropic e Integrações › GitHub: configuração (segredos cifrados e mascarados), ligar e desligar sem
 * apagar a configuração, e testes. O teste do modo Claude Code e o do GitHub rodam no executor de revisões (onde
 * estão o Claude Code e o repositório) como tarefas; o do modo API roda aqui, pela Models API, sem consumir tokens.
 */
class AiIntegrationsService
{
    public function __construct(
        protected SettingsService $settings,
        protected AnthropicService $ai,
        protected GitHubService $github,
        protected ExecutorStatus $executor,
        protected AdminTaskService $tasks,
        protected AuditService $audit,
        protected RateLimitService $rate,
    ) {}

    private static function mask(?string $last4): ?string
    {
        return $last4 ? '••••'.$last4 : null;
    }

    // ------------------------------------------------------------------ Anthropic

    public function anthropic(): array
    {
        $s = $this->ai->stored();
        $executor = $this->executor->get();
        $keySource = $this->ai->apiKeySource();
        $tokenSource = $this->ai->oauthTokenSource();

        return [
            'enabled' => $this->ai->enabled(),
            'configured' => $this->ai->configured(),
            'mode' => $this->ai->mode(),
            'model' => $this->ai->model(),
            'effort' => $this->ai->effort(),
            'apiKeyMasked' => $keySource === 'env' ? 'Definida no servidor' : self::mask($s['apiKeyLast4'] ?? null),
            'oauthTokenMasked' => $tokenSource === 'env' ? 'Definido no servidor' : self::mask($s['oauthTokenLast4'] ?? null),
            'apiKeySource' => $keySource,
            'oauthTokenSource' => $tokenSource,
            'models' => array_map(static fn ($id, $m) => ['id' => $id, 'label' => $m['label'], 'efforts' => $m['efforts'], 'fallback' => $m['fallback']], array_keys(AnthropicService::MODELS), AnthropicService::MODELS),
            'efforts' => array_map(static fn ($id, $label) => ['id' => $id, 'label' => $label], array_keys(AnthropicService::EFFORTS), AnthropicService::EFFORTS),
            'modes' => array_map(static fn ($id, $m) => ['id' => $id, 'label' => $m['label'], 'description' => $m['description']], array_keys(AnthropicService::MODES), AnthropicService::MODES),
            'lastTest' => $this->settings->get(AnthropicService::LAST_TEST),
            'executor' => ['available' => $executor['available'], 'claudeCli' => $executor['claudeCli'], 'checkedAt' => $executor['checkedAt'], 'task' => $executor['task']],
        ];
    }

    /** @param  array{mode: string, model: string, effort: string, apiKey?: ?string, oauthToken?: ?string}  $input */
    public function saveAnthropic(array $input): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        if (! AnthropicService::accepts($input['model'], $input['effort'])) {
            throw Errors::field('effort', 'Este modelo não aceita o esforço escolhido.');
        }
        $apiKey = AnthropicService::compact($input['apiKey'] ?? null);
        $oauthToken = AnthropicService::compact($input['oauthToken'] ?? null);
        if ($apiKey && AnthropicService::envApiKey()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'A chave da API está definida no servidor (ANTHROPIC_API_KEY).');
        }
        if ($oauthToken && AnthropicService::envOauthToken()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O token do Claude Code está definido no servidor (CLAUDE_CODE_OAUTH_TOKEN).');
        }
        if ($apiKey && ! str_starts_with($apiKey, 'sk-ant-')) {
            throw Errors::field('apiKey', 'Chave da API inválida: as chaves da Anthropic começam com sk-ant-.');
        }
        if ($oauthToken && ! str_starts_with($oauthToken, 'sk-ant-')) {
            throw Errors::field('oauthToken', 'Token inválido: gere com claude setup-token (começa com sk-ant-).');
        }
        $cur = $this->ai->stored();
        if ($input['mode'] === 'api' && ! $apiKey && ! AnthropicService::envApiKey() && empty($cur['apiKeyEnc'])) {
            throw Errors::field('apiKey', 'Informe a chave da API.');
        }
        if ($input['mode'] === 'claude_code' && ! $oauthToken && ! AnthropicService::envOauthToken() && empty($cur['oauthTokenEnc'])) {
            throw Errors::field('oauthToken', 'Informe o token do Claude Code.');
        }
        $value = array_merge($cur, [
            'enabled' => (bool) ($cur['enabled'] ?? true),
            'mode' => $input['mode'],
            'model' => $input['model'],
            'effort' => $input['effort'],
        ]);
        if ($apiKey) {
            $value['apiKeyEnc'] = Crypto::encrypt($apiKey);
            $value['apiKeyLast4'] = substr($apiKey, -4);
        }
        if ($oauthToken) {
            $value['oauthTokenEnc'] = Crypto::encrypt($oauthToken);
            $value['oauthTokenLast4'] = substr($oauthToken, -4);
        }
        $this->settings->set(AnthropicService::SETTING, $value, Ctx::userId());
        $changed = $apiKey || $oauthToken || ($cur['mode'] ?? null) !== $value['mode'] || ($cur['model'] ?? null) !== $value['model'] || ($cur['effort'] ?? null) !== $value['effort'];
        if ($changed) {
            // O teste anterior não vale para a nova configuração.
            $this->settings->remove(AnthropicService::LAST_TEST);
        }
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => AnthropicService::SETTING, 'tenantId' => null,
            'before' => array_intersect_key($cur, ['mode' => 1, 'model' => 1, 'effort' => 1, 'enabled' => 1]),
            'after' => ['mode' => $value['mode'], 'model' => $value['model'], 'effort' => $value['effort']] + ($apiKey ? ['apiKey' => '[REDACTED]'] : []) + ($oauthToken ? ['oauthToken' => '[REDACTED]'] : [])]);

        return $this->anthropic();
    }

    public function removeAnthropic(): array
    {
        if (AnthropicService::envApiKey() && AnthropicService::envOauthToken()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'As credenciais da Anthropic estão definidas no servidor.');
        }
        $cur = $this->ai->stored();
        $value = array_diff_key($cur, ['apiKeyEnc' => 1, 'apiKeyLast4' => 1, 'oauthTokenEnc' => 1, 'oauthTokenLast4' => 1]);
        $this->settings->set(AnthropicService::SETTING, $value ?: new \stdClass, Ctx::userId());
        $this->settings->remove(AnthropicService::LAST_TEST);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => AnthropicService::SETTING, 'tenantId' => null, 'before' => ['credentials' => true], 'after' => ['credentials' => false]]);

        return $this->anthropic();
    }

    public function setAnthropicEnabled(bool $enabled): array
    {
        $cur = $this->ai->stored();
        $this->settings->set(AnthropicService::SETTING, array_merge($cur, ['enabled' => $enabled]), Ctx::userId());
        $this->audit->log(['action' => 'integration.toggle', 'entity' => 'GlobalSetting', 'entityId' => AnthropicService::SETTING, 'tenantId' => null, 'before' => ['enabled' => (bool) ($cur['enabled'] ?? true)], 'after' => ['enabled' => $enabled]]);

        return $this->anthropic();
    }

    /** @return array{ok: bool, error?: ?string, detail?: ?string, taskId?: string} */
    public function testAnthropic(): array
    {
        $this->rate->hit('sa:integration-test:'.Ctx::userId(), 20, 600);
        if (! $this->ai->configured()) {
            return ['ok' => false, 'error' => 'Informe a credencial do modo escolhido antes de testar.'];
        }
        if ($this->ai->mode() === 'claude_code') {
            $task = $this->tasks->enqueue('anthropic.test');

            return ['ok' => true, 'taskId' => $task['id']];
        }
        $r = $this->ai->testApi();
        $this->settings->set(AnthropicService::LAST_TEST, ['ok' => $r['ok'], 'at' => now()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'mode' => 'api'] + ($r['ok'] ? ['detail' => $r['detail'] ?? null] : ['error' => $r['error'] ?? null]));

        return $r;
    }

    // ------------------------------------------------------------------ GitHub

    public function github(): array
    {
        $s = $this->github->stored();
        $source = $this->github->tokenSource();

        return [
            'enabled' => $this->github->enabled(),
            'configured' => $this->github->configured(),
            'tokenMasked' => $source === 'env' ? 'Definido no servidor' : self::mask($s['tokenLast4'] ?? null),
            'tokenSource' => $source,
            'lastTest' => $this->settings->get(GitHubService::LAST_TEST),
            'repository' => $this->settings->get(GitHubService::STATUS),
            'executor' => array_intersect_key($this->executor->get(), ['available' => 1, 'task' => 1]),
        ];
    }

    public function saveGitHub(string $token): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        if (GitHubService::envToken()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O token do GitHub está definido no servidor (GITHUB_TOKEN).');
        }
        $token = (string) preg_replace('/\s+/u', '', $token);
        if (! preg_match('/^(github_pat_|ghp_|gho_|ghs_)[A-Za-z0-9_]{20,}$/', $token)) {
            throw Errors::field('token', 'Token inválido: use um token de acesso do GitHub (github_pat_… ou ghp_…).');
        }
        $cur = $this->github->stored();
        $this->settings->set(GitHubService::SETTING, array_merge($cur, ['enabled' => (bool) ($cur['enabled'] ?? true), 'tokenEnc' => Crypto::encrypt($token), 'tokenLast4' => substr($token, -4)]), Ctx::userId());
        $this->settings->remove(GitHubService::LAST_TEST);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => GitHubService::SETTING, 'tenantId' => null, 'before' => ['configured' => ! empty($cur['tokenEnc'])], 'after' => ['token' => '[REDACTED]']]);

        return $this->github();
    }

    public function removeGitHub(): array
    {
        if (GitHubService::envToken()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O token do GitHub está definido no servidor (GITHUB_TOKEN).');
        }
        $cur = $this->github->stored();
        $this->settings->set(GitHubService::SETTING, array_diff_key($cur, ['tokenEnc' => 1, 'tokenLast4' => 1]) ?: new \stdClass, Ctx::userId());
        $this->settings->remove(GitHubService::LAST_TEST);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => GitHubService::SETTING, 'tenantId' => null, 'before' => ['configured' => true], 'after' => ['configured' => false]]);

        return $this->github();
    }

    public function setGitHubEnabled(bool $enabled): array
    {
        $cur = $this->github->stored();
        $this->settings->set(GitHubService::SETTING, array_merge($cur, ['enabled' => $enabled]), Ctx::userId());
        $this->audit->log(['action' => 'integration.toggle', 'entity' => 'GlobalSetting', 'entityId' => GitHubService::SETTING, 'tenantId' => null, 'before' => ['enabled' => (bool) ($cur['enabled'] ?? true)], 'after' => ['enabled' => $enabled]]);

        return $this->github();
    }

    /** @return array{ok: bool, error?: ?string, taskId?: string} */
    public function testGitHub(): array
    {
        $this->rate->hit('sa:integration-test:'.Ctx::userId(), 20, 600);
        if (! $this->github->configured()) {
            return ['ok' => false, 'error' => 'Informe o token do GitHub antes de testar.'];
        }
        $task = $this->tasks->enqueue('github.test');

        return ['ok' => true, 'taskId' => $task['id']];
    }
}
