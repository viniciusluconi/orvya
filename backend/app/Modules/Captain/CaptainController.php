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
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficeLlmException;

/**
 * Super Admin › Captain › Configurações: a chave de API do Claude que todo o Captain usa. Área Clientes.
 * Ler: `platform.read`. Alterar: `platform.write`.
 */
#[RequirePlatformAreas('CLIENTS')]
class CaptainController extends Controller
{
    public function __construct(
        private CaptainSettings $settings,
        private OfficeLlm $llm,
        private RateLimitService $rate,
        private AuditService $audit,
    ) {}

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

            return ['ok' => false, 'message' => 'A Anthropic recusou esta chave. Confira no Console da Anthropic e salve de novo.', 'settings' => $this->settings->view()];
        }
        $this->settings->clearFailure();

        return ['ok' => true, 'message' => 'A chave está válida: o Captain pode responder.', 'settings' => $this->settings->view()];
    }
}
