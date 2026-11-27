<?php

namespace App\Modules\Reviews\Git;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use RuntimeException;
use Throwable;

/**
 * Configuração do GitHub (Revisões por IA › Repositório): token cifrado em GlobalSetting "integrations.github", com
 * GITHUB_TOKEN no servidor tendo prioridade. Serve só às operações administrativas do repositório (estado, commit e
 * envio, sempre por ação explícita); as revisões por IA não usam o GitHub.
 */
class GitHubService
{
    public const SETTING = 'integrations.github';

    public const LAST_TEST = 'integrations.github.lastTest';

    /** Último estado do repositório lido pelo executor. */
    public const STATUS = 'integrations.github.repository';

    public function __construct(protected SettingsService $settings) {}

    /** @return array<string, mixed> */
    public function stored(): array
    {
        return (array) ($this->settings->get(self::SETTING, []) ?? []);
    }

    public static function envToken(): ?string
    {
        $token = preg_replace('/\s+/u', '', (string) config('reviews.github.token'));

        return $token !== '' ? $token : null;
    }

    /** @return 'env'|'db'|null */
    public function tokenSource(): ?string
    {
        return self::envToken() ? 'env' : (! empty($this->stored()['tokenEnc']) ? 'db' : null);
    }

    public function token(): ?string
    {
        if ($env = self::envToken()) {
            return $env;
        }
        $enc = $this->stored()['tokenEnc'] ?? null;
        if (! is_string($enc) || $enc === '') {
            return null;
        }
        try {
            return Crypto::decrypt($enc);
        } catch (Throwable) {
            throw new RuntimeException('Não foi possível decifrar o token do GitHub salvo no painel. Informe-o de novo.');
        }
    }

    public function enabled(): bool
    {
        return (bool) ($this->stored()['enabled'] ?? true);
    }

    public function configured(): bool
    {
        return $this->tokenSource() !== null;
    }

    /** Repositório do executor, com o token quando a integração está ligada. */
    public function repository(): GitRepository
    {
        return new GitRepository((string) config('reviews.workspace'), $this->enabled() ? $this->token() : null);
    }
}
