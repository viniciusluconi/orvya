<?php

namespace App\Modules\Reviews;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\AdminTask;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\CodexCli;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Reviews\Git\GitHubService;
use App\Modules\Reviews\Tasks\AdminTaskService;
use App\Modules\Reviews\Tasks\ExecutorStatus;
use Illuminate\Support\Carbon;

/**
 * Integrações › Anthropic, Integrações › OpenAI e Integrações › GitHub: configuração (segredos cifrados e mascarados),
 * ligar e desligar sem apagar a configuração, e testes. O teste do modo Claude Code, o login e o teste do Codex CLI e o
 * do GitHub rodam no executor de revisões (onde estão o Claude Code, o Codex CLI e o repositório) como tarefas; os das
 * chaves de API rodam aqui, pela Models API, sem consumir tokens.
 */
class AiIntegrationsService
{
    public function __construct(
        protected SettingsService $settings,
        protected AnthropicService $ai,
        protected OpenAiService $openai,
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

    // ------------------------------------------------------------------ OpenAI

    /** Integrações › OpenAI: as duas conexões (abas Assinatura do ChatGPT e Chave de API), sem nenhum segredo. */
    public function openai(): array
    {
        $s = $this->openai->stored();
        $keySource = $this->openai->apiKeySource();
        $executor = $this->executor->get();

        return [
            'enabled' => $this->openai->enabled(),
            'configured' => $keySource !== null || $this->openai->codexConnected(),
            // O Codex CLI roda no executor de revisões: só existe com as revisões ligadas (fora da produção).
            'reviewsEnabled' => (bool) config('orvya.reviews_enabled'),
            'api' => [
                'configured' => $keySource !== null,
                'keyMasked' => $keySource === 'env' ? 'Definida no servidor' : self::mask($s['apiKeyLast4'] ?? null),
                'keySource' => $keySource,
                'lastTest' => $this->settings->get(OpenAiService::LAST_TEST),
            ],
            'codex' => [
                'connected' => $this->openai->codexConnected(),
                'account' => $this->openai->codexAccount(),
                'connectedAt' => $s['codexConnectedAt'] ?? null,
                'refreshedAt' => $s['codexRefreshedAt'] ?? null,
                'login' => $this->codexLoginState(),
                'lastTest' => $this->settings->get(OpenAiService::CODEX_LAST_TEST),
            ],
            'models' => array_map(static fn ($id, $m) => ['id' => $id, 'label' => $m['label'], 'efforts' => $m['efforts'], 'api' => $m['api'], 'codex' => $m['codex']], array_keys(OpenAiService::MODELS), OpenAiService::MODELS),
            'efforts' => array_map(static fn ($id, $label) => ['id' => $id, 'label' => $label], array_keys(AnthropicService::EFFORTS), AnthropicService::EFFORTS),
            'modelsCheckedAt' => OpenAiService::MODELS_CHECKED_AT,
            'executor' => ['available' => $executor['available'], 'codexCli' => $executor['codexCli'] ?? null, 'checkedAt' => $executor['checkedAt'], 'task' => $executor['task']],
        ];
    }

    /**
     * Login por código de dispositivo: o que a tela mostra (aguardando o executor, o endereço e o código, ou a falha).
     * Sem tarefa viva por trás (executor reiniciou, código vencido), o estado some.
     *
     * @return array{taskId: string, status: string, url: ?string, code: ?string, expiresAt: ?string, error: ?string}|null
     */
    protected function codexLoginState(): ?array
    {
        $this->settings->invalidate(OpenAiService::CODEX_LOGIN);
        $state = $this->settings->get(OpenAiService::CODEX_LOGIN);
        if (! is_array($state) || ! is_string($state['taskId'] ?? null)) {
            return null;
        }
        $status = (string) ($state['status'] ?? 'starting');
        if ($status === 'canceled') {
            return null;
        }
        if ($status !== 'failed') {
            $task = AdminTask::admin()->find($state['taskId'], ['id', 'status', 'error']);
            $old = isset($state['at']) && Carbon::parse((string) $state['at'])->lt(now()->subMinutes(CodexCli::LOGIN_MINUTES + 15));
            if (! $task || $old || $task->status === 'DONE') {
                return null;
            }
            if ($task->status === 'FAILED') {
                $status = 'failed';
                $state['error'] ??= $task->error;
            }
        }

        return [
            'taskId' => $state['taskId'],
            'status' => $status,
            'url' => $status === 'waiting' ? ($state['url'] ?? null) : null,
            'code' => $status === 'waiting' ? ($state['code'] ?? null) : null,
            'expiresAt' => $status === 'waiting' ? ($state['expiresAt'] ?? null) : null,
            'error' => $status === 'failed' ? mb_strimwidth((string) ($state['error'] ?? 'A conexão com o ChatGPT não foi concluída.'), 0, 500, '…') : null,
        ];
    }

    public function saveOpenAiKey(string $apiKey): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        if (OpenAiService::envApiKey()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'A chave da API está definida no servidor (OPENAI_API_KEY).');
        }
        $key = (string) AnthropicService::compact($apiKey);
        if (str_starts_with($key, 'sk-ant-')) {
            throw Errors::field('apiKey', 'Esta é uma chave da Anthropic: cadastre-a em Integrações › Anthropic.');
        }
        if (! preg_match('/^sk-[A-Za-z0-9_-]{20,}$/', $key)) {
            throw Errors::field('apiKey', 'Chave da API inválida: as chaves da OpenAI começam com sk- (sk-proj-… ou sk-svcacct-…).');
        }
        if (str_starts_with($key, 'sk-admin-')) {
            throw Errors::field('apiKey', 'Use uma chave de projeto (sk-proj-…), não uma chave de administrador da organização.');
        }
        $cur = $this->openai->stored();
        $this->settings->set(OpenAiService::SETTING, array_merge($cur, ['enabled' => (bool) ($cur['enabled'] ?? false), 'apiKeyEnc' => Crypto::encrypt($key), 'apiKeyLast4' => substr($key, -4)]), Ctx::userId());
        $this->settings->remove(OpenAiService::LAST_TEST);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => OpenAiService::SETTING, 'tenantId' => null, 'before' => ['apiKey' => ! empty($cur['apiKeyEnc'])], 'after' => ['apiKey' => '[REDACTED]']]);

        return $this->openai();
    }

    public function removeOpenAiKey(): array
    {
        if (OpenAiService::envApiKey()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'A chave da API está definida no servidor (OPENAI_API_KEY).');
        }
        $cur = $this->openai->stored();
        $this->settings->set(OpenAiService::SETTING, array_diff_key($cur, ['apiKeyEnc' => 1, 'apiKeyLast4' => 1]) ?: new \stdClass, Ctx::userId());
        $this->settings->remove(OpenAiService::LAST_TEST);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => OpenAiService::SETTING, 'tenantId' => null, 'before' => ['apiKey' => true], 'after' => ['apiKey' => false]]);

        return $this->openai();
    }

    public function setOpenAiEnabled(bool $enabled): array
    {
        $cur = $this->openai->stored();
        $this->settings->set(OpenAiService::SETTING, array_merge($cur, ['enabled' => $enabled]), Ctx::userId());
        $this->audit->log(['action' => 'integration.toggle', 'entity' => 'GlobalSetting', 'entityId' => OpenAiService::SETTING, 'tenantId' => null, 'before' => ['enabled' => (bool) ($cur['enabled'] ?? false)], 'after' => ['enabled' => $enabled]]);

        return $this->openai();
    }

    /**
     * Teste de uma das conexões: a chave pela Models API (aqui, sem consumir tokens) ou a assinatura por uma resposta
     * curta do Codex CLI (tarefa do executor). Sem conexão indicada, testa a chave e, sem ela, a assinatura.
     *
     * @param  'api'|'codex'|null  $connection
     * @return array{ok: bool, error?: ?string, detail?: ?string, taskId?: string}
     */
    public function testOpenAi(?string $connection = null): array
    {
        $this->rate->hit('sa:integration-test:'.Ctx::userId(), 20, 600);
        $connection ??= $this->openai->apiKeySource() !== null ? 'api' : ($this->openai->codexConnected() ? 'codex' : 'api');
        if ($connection === 'codex') {
            if (! $this->openai->codexConnected()) {
                return ['ok' => false, 'error' => 'Conecte a assinatura do ChatGPT antes de testar.'];
            }
            $task = $this->tasks->enqueue('codex.test');

            return ['ok' => true, 'taskId' => $task['id']];
        }
        if ($this->openai->apiKeySource() === null) {
            return ['ok' => false, 'error' => 'Informe a chave de API da OpenAI antes de testar.'];
        }
        $r = $this->openai->testApi();
        $this->settings->set(OpenAiService::LAST_TEST, ['ok' => $r['ok'], 'at' => now()->utc()->format('Y-m-d\TH:i:s.v\Z')] + ($r['ok'] ? ['detail' => $r['detail'] ?? null] : ['error' => $r['error'] ?? null]));

        return $r;
    }

    /** Começa a conexão da assinatura do ChatGPT: o executor roda `codex login --device-auth` e devolve o código. */
    public function startCodexLogin(): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $current = $this->codexLoginState();
        if ($current && $current['status'] !== 'failed') {
            throw Errors::conflict('CODEX_LOGIN_ACTIVE', 'Já há uma conexão com o ChatGPT em andamento. Conclua no navegador ou cancele antes de começar outra.');
        }
        $task = $this->tasks->enqueue('codex.login');
        // O executor pode ter pegado a tarefa e já mostrado o código: não volta para "aguardando o executor".
        $this->settings->invalidate(OpenAiService::CODEX_LOGIN);
        if (($this->settings->get(OpenAiService::CODEX_LOGIN)['taskId'] ?? null) !== $task['id']) {
            $this->settings->set(OpenAiService::CODEX_LOGIN, ['taskId' => $task['id'], 'status' => 'starting', 'at' => now()->utc()->format('Y-m-d\TH:i:s.v\Z')], Ctx::userId());
        }
        $this->audit->log(['action' => 'integration.connect.start', 'entity' => 'GlobalSetting', 'entityId' => OpenAiService::SETTING, 'tenantId' => null, 'after' => ['codex' => 'device-auth']]);

        return $this->openai();
    }

    /** Cancela o login em andamento (o executor para o Codex CLI) ou dispensa o aviso de uma falha. */
    public function cancelCodexLogin(): array
    {
        $this->settings->invalidate(OpenAiService::CODEX_LOGIN);
        $state = $this->settings->get(OpenAiService::CODEX_LOGIN);
        if (is_array($state) && in_array($state['status'] ?? null, ['starting', 'waiting'], true)) {
            $this->settings->set(OpenAiService::CODEX_LOGIN, ['status' => 'canceled', 'at' => now()->utc()->format('Y-m-d\TH:i:s.v\Z')] + $state, Ctx::userId());
            $this->audit->log(['action' => 'integration.connect.cancel', 'entity' => 'GlobalSetting', 'entityId' => OpenAiService::SETTING, 'tenantId' => null, 'after' => ['codex' => 'canceled']]);
        } else {
            $this->settings->remove(OpenAiService::CODEX_LOGIN);
        }

        return $this->openai();
    }

    /** Remove a conexão com a assinatura do ChatGPT (o executor apaga a cópia do auth.json na próxima volta). */
    public function disconnectCodex(): array
    {
        $was = $this->openai->codexAccount();
        $this->openai->removeCodexAuth(Ctx::userId());
        $this->settings->remove(OpenAiService::CODEX_LOGIN);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => OpenAiService::SETTING, 'tenantId' => null, 'before' => ['codex' => 'connected', 'account' => $was['email'] ?? null], 'after' => ['codex' => 'disconnected']]);

        return $this->openai();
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
