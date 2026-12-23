<?php

namespace App\Modules\Repository;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Repository\Git\GitHubService;
use App\Modules\Repository\Tasks\AdminTaskService;
use App\Modules\Repository\Tasks\ExecutorStatus;

/**
 * Super Admin › Repositório: token do GitHub (cifrado e mascarado), ligar e desligar sem apagar a configuração e o
 * teste do token, que roda no executor (onde está o repositório) como tarefa.
 */
class GitHubSettingsService
{
    public function __construct(
        protected SettingsService $settings,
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
            // Com a Anthropic conectada, o painel mostra o botão que escreve a mensagem do commit.
            'commitMessageAi' => app(CaptainSettings::class)->ready() || app(CaptainSettings::class)->subscriptionToken() !== null,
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
