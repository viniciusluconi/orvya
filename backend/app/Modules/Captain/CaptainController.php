<?php

namespace App\Modules\Captain;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Models\Membership;
use App\Models\Tenant;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficeLlmCli;
use App\Modules\Captain\Office\OfficeLlmException;

/**
 * Super Admin › Assistente › Configurações: a chave de API do Claude que todo o Assistente usa. Área Clientes.
 * Ler: `platform.read`. Alterar: `platform.write`.
 */
#[RequirePlatformAreas('CLIENTS')]
class CaptainController extends Controller
{
    public function __construct(
        private CaptainSettings $settings,
        private OfficeLlm $llm,
        private OfficeLlmCli $cli,
        private RateLimitService $rate,
        private AuditService $audit,
    ) {}

    /**
     * As configurações e, para a conexão por assinatura, os escritórios de quem está no Super Admin (para a escolha de
     * um único escritório), além da opção de todos os escritórios.
     *
     * @return array<string, mixed>
     */
    private function settingsPayload(): array
    {
        $view = $this->settings->view();
        $ids = Membership::admin()->where('userId', Ctx::userId())->where('status', 'ACTIVE')->pluck('tenantId')->all();
        $current = $view['subscription']['tenantId'];
        if (is_string($current) && $current !== '' && ! in_array($current, $ids, true)) {
            $ids[] = $current;
        }
        $names = $ids !== [] ? Tenant::admin()->whereIn('id', $ids)->orderBy('name')->pluck('name', 'id')->all() : [];
        $view['subscription']['tenantName'] = is_string($current) ? ($names[$current] ?? null) : null;
        $view['subscription']['offices'] = array_map(static fn ($id, $name) => ['id' => $id, 'name' => $name], array_keys($names), array_values($names));

        return ['settings' => $view];
    }

    #[RequirePlatform('platform.read')]
    public function settingsView()
    {
        return $this->settingsPayload();
    }

    #[RequirePlatform('platform.write')]
    public function saveSettings()
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $changed = $this->settings->save($this->body(Schemas::settings()), Ctx::userId());
        $this->audit->log(['action' => 'captain.settings', 'entity' => 'GlobalSetting', 'entityId' => CaptainSettings::KEY, 'tenantId' => null, 'after' => ['campos' => $changed]]);

        return $this->settingsPayload();
    }

    /** POST /superadmin/captain/settings/test: o botão "Testar" confere a chave guardada com a Anthropic. */
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function testSettings()
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $key = $this->settings->apiKey() ?? throw Errors::rule('CAPTAIN_NOT_CONFIGURED', 'Salve a chave de API antes de testar.');
        try {
            $ok = $this->llm->validateKey($key);
        } catch (OfficeLlmException $e) {
            throw Errors::upstream($e->getMessage());
        }
        if (! $ok) {
            $this->settings->recordFailure('A Anthropic recusou esta chave de API.');

            return ['ok' => false, 'message' => 'A Anthropic recusou esta chave. Confira no Console da Anthropic e salve de novo.', ...$this->settingsPayload()];
        }
        $this->settings->clearFailure();

        return ['ok' => true, 'message' => 'A chave está válida: o Assistente pode responder.', ...$this->settingsPayload()];
    }

    /** POST /superadmin/captain/settings/subscription/test: confere o token da assinatura com uma pergunta curta pelo Claude Code. */
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function testSubscription()
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $token = $this->settings->subscriptionToken() ?? throw Errors::rule('CAPTAIN_NOT_CONFIGURED', 'Salve o token da assinatura antes de testar.');
        try {
            $ok = $this->cli->validateKey($token);
        } catch (OfficeLlmException $e) {
            throw Errors::upstream($e->getMessage());
        }
        if (! $ok) {
            $this->settings->recordFailure('A Anthropic recusou este token da assinatura.', true);

            return ['ok' => false, 'message' => 'A Anthropic recusou este token. Gere outro com claude setup-token e salve de novo.', ...$this->settingsPayload()];
        }
        $this->settings->clearFailure(true);

        $scope = match ($this->settings->subscriptionTenantId()) {
            CaptainSettings::ALL_TENANTS => 'todos os escritórios respondem pela assinatura',
            null => 'escolha o escritório para usá-la',
            default => 'o escritório escolhido responde pela assinatura',
        };

        return ['ok' => true, 'message' => "O token está válido: {$scope}.", ...$this->settingsPayload()];
    }
}
