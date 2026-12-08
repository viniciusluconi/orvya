<?php

namespace App\Modules\Captain;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Modules\Captain\Office\ChatGptOAuth;
use App\Modules\Captain\Office\Schemas as OfficeSchemas;

/**
 * Super Admin › Amicus › Motor: as contas de IA da plataforma (Claude e ChatGPT) e a que o Amicus usa no app dos
 * escritórios. Área Clientes. Ler: `platform.read`. Alterar: `platform.write`.
 */
#[RequirePlatformAreas('CLIENTS')]
class CaptainController extends Controller
{
    public function __construct(
        private CaptainSettings $settings,
        private RateLimitService $rate,
        private AuditService $audit,
        private CliLogin $logins,
    ) {}

    // ---------------------------------------------------------------- configurações

    #[RequirePlatform('platform.read')]
    public function settingsView()
    {
        return ['settings' => $this->settings->view()];
    }

    #[RequirePlatform('platform.write')]
    public function saveSettings()
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $changed = $this->settings->save($this->body(Schemas::settings()), Ctx::userId());
        $this->audit->log(['action' => 'captain.settings', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null, 'after' => ['campos' => $changed]]);

        return ['settings' => $this->settings->view()];
    }

    /** PUT /superadmin/captain/settings/chatgpt: conecta o ChatGPT do motor pelo auth.json do `codex login`. */
    #[RequirePlatform('platform.write')]
    public function saveChatgpt()
    {
        $oauth = app(ChatGptOAuth::class);
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        if (! ChatGptOAuth::codexEnabled()) {
            throw Errors::rule('CAPTAIN_CHATGPT_UNAVAILABLE', 'A conexão pelo Codex está desligada.');
        }
        $auth = $this->body(OfficeSchemas::chatgptCodex())['auth'];
        $this->settings->saveChatgpt($oauth->fromCodexAuth($auth), Ctx::userId());
        $this->audit->log(['action' => 'captain.settings.chatgpt', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null]);

        return ['settings' => $this->settings->view()];
    }

    /** POST /superadmin/captain/settings/cli-login: gera o link de login do Claude (setup-token) ou do Codex (device code). */
    #[RequirePlatform('platform.write')]
    #[HttpCode(201)]
    public function cliLoginStart()
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $provider = $this->body(OfficeSchemas::cliLogin())['provider'];
        if ($provider === 'CLAUDE' && ! config('orvya.captain.claude_code_token')) {
            throw Errors::rule('CAPTAIN_PROVIDER_OFF', 'A conexão pelo Claude Code está desligada.');
        }
        if ($provider === 'CODEX' && ! ChatGptOAuth::codexEnabled()) {
            throw Errors::rule('CAPTAIN_CHATGPT_UNAVAILABLE', 'A conexão pelo Codex está desligada.');
        }

        return ['login' => $this->logins->start('platform:'.Ctx::userId(), $provider)];
    }

    /** GET /superadmin/captain/settings/cli-login/{id}: a situação do login; ao concluir, guarda a credencial no Motor. */
    #[RequirePlatform('platform.write')]
    public function cliLoginStatus(string $id)
    {
        $login = $this->logins->status('platform:'.Ctx::userId(), $id);
        $credential = $login['credential'] ?? null;
        unset($login['credential']);
        if (! is_string($credential)) {
            return ['login' => $login];
        }
        if ($login['provider'] === 'CODEX') {
            try {
                $tokens = app(ChatGptOAuth::class)->fromCodexAuth($credential);
            } catch (AppError $e) {
                return ['login' => ['status' => 'error', 'error' => (string) ($e->details['fieldErrors'][0]['message'] ?? $e->getMessage())] + $login];
            }
            $this->settings->saveChatgpt($tokens, Ctx::userId());
            $this->audit->log(['action' => 'captain.settings.chatgpt', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null, 'after' => ['via' => 'servidor']]);
        } else {
            $this->settings->save(['apiKey' => $credential], Ctx::userId());
            $this->audit->log(['action' => 'captain.settings', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null, 'after' => ['campos' => ['apiKey'], 'via' => 'servidor']]);
        }

        return ['login' => $login, 'settings' => $this->settings->view()];
    }

    /** POST /superadmin/captain/settings/cli-login/{id}/code: o código que o claude.ai mostra depois do login. */
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function cliLoginCode(string $id)
    {
        return ['login' => $this->logins->code('platform:'.Ctx::userId(), $id, $this->body(OfficeSchemas::cliLoginCode())['code'])];
    }

    #[RequirePlatform('platform.write')]
    public function cliLoginCancel(string $id)
    {
        $this->logins->cancel('platform:'.Ctx::userId(), $id);

        return ['ok' => true];
    }

    /** DELETE /superadmin/captain/settings/chatgpt: desconecta o ChatGPT do motor (as contas que o usavam voltam à Anthropic). */
    #[RequirePlatform('platform.write')]
    public function removeChatgpt()
    {
        $this->settings->removeChatgpt(Ctx::userId());
        $this->audit->log(['action' => 'captain.settings.chatgpt.remove', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null]);

        return ['settings' => $this->settings->view()];
    }
}
