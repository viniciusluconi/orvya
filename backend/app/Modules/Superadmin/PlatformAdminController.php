<?php

namespace App\Modules\Superadmin;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Shared\Schemas\Common;
use App\Modules\Odsign\OdsignPlatform;
use Illuminate\Http\Request;

/** Dashboard, configurações, integrações, flags, limites, auditoria e sistema. */
#[RequirePlatformAreas('PLATFORM')]
class PlatformAdminController extends Controller
{
    public function __construct(private OverviewService $o, private PlatformConfigService $cfg) {}

    private function q(): array
    {
        return (array) $this->query(Common::flatQuerySchema());
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas]
    public function evaluationPolicy()
    {
        return $this->cfg->getSetting('signup')['value'];
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas]
    public function planOptions()
    {
        return $this->o->planOptions($this->q());
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas]
    public function flagOptions()
    {
        return $this->o->flagOptions();
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas]
    public function tenantOptions()
    {
        return $this->o->tenantOptions($this->q()['q'] ?? null);
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas]
    public function userOptions()
    {
        return $this->o->userOptions($this->q()['q'] ?? null);
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas]
    public function billingMode()
    {
        return $this->o->billingMode();
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas]
    public function dashboard()
    {
        return $this->o->dashboard();
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas('CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS')]
    public function search()
    {
        return $this->o->search($this->q()['q'] ?? null);
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas]
    public function settings()
    {
        return $this->cfg->getSettings();
    }

    #[RequirePlatform('platform.write')]
    #[RequirePlatformAreas]
    public function putSetting(Request $request, string $key)
    {
        return $this->cfg->putSetting($key, $this->body(Schemas::settingValue())['value'] ?? null, $request->ip());
    }

    #[RequirePlatform('platform.read')]
    public function integrations()
    {
        return $this->cfg->integrations();
    }

    /** Visão geral: cada item aparece conforme a área de quem consulta (Plataforma ou Operação). */
    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas]
    public function integrationsOverview()
    {
        return app(IntegrationsOverviewService::class)->overview();
    }

    #[RequirePlatform('platform.write')]
    public function odsignEnabled()
    {
        return app(OdsignPlatform::class)->setEnabled($this->body(\App\Modules\Reviews\Schemas::enabled())['enabled']);
    }

    #[RequirePlatform('platform.write')]
    public function saveOdsign()
    {
        return app(OdsignPlatform::class)->save($this->body(Schemas::odsignSettings()));
    }

    #[RequirePlatform('platform.write')]
    public function removeOdsign()
    {
        return app(OdsignPlatform::class)->remove();
    }

    #[RequirePlatform('platform.read')]
    #[HttpCode(200)]
    public function testOdsign()
    {
        return app(OdsignPlatform::class)->test();
    }

    #[RequirePlatform('platform.write')]
    public function googleEnabled()
    {
        return $this->cfg->setGoogleEnabled($this->body(\App\Modules\Reviews\Schemas::enabled())['enabled']);
    }

    #[RequirePlatform('platform.billing.write')]
    public function saveAsaas()
    {
        return $this->cfg->saveAsaas($this->body(Schemas::asaasPlatform()));
    }

    #[RequirePlatform('platform.billing.write')]
    public function removeAsaas()
    {
        return $this->cfg->removeAsaas();
    }

    #[RequirePlatform('platform.read')]
    #[HttpCode(200)]
    public function testAsaas()
    {
        return $this->cfg->testAsaas();
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function registerWebhook()
    {
        return $this->cfg->registerPlatformWebhook();
    }

    /** Contas de cobrança dos escritórios (Asaas e Efí). No original, `@R()` vem antes do comentário e vale igual. */
    #[RequirePlatform('platform.read')]
    public function tenantChargeAccounts()
    {
        return $this->cfg->tenantChargeAccounts($this->q());
    }

    #[RequirePlatform('platform.write')]
    public function smtp()
    {
        return $this->cfg->saveSmtp($this->body(Schemas::smtpSettings()));
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function smtpTest()
    {
        return $this->cfg->testSmtp($this->body(Schemas::smtpTest())['to']);
    }

    #[RequirePlatform('platform.write')]
    public function saveGoogle()
    {
        return $this->cfg->saveGoogle($this->body(Schemas::googleLoginSettings()));
    }

    #[RequirePlatform('platform.write')]
    public function removeGoogle()
    {
        return $this->cfg->removeGoogle();
    }

    #[RequirePlatform('platform.read')]
    #[HttpCode(200)]
    public function testGoogle()
    {
        return $this->cfg->testGoogle();
    }

    #[RequirePlatform('platform.write')]
    public function smsEnabled()
    {
        return $this->cfg->setSmsEnabled($this->body(\App\Modules\Reviews\Schemas::enabled())['enabled']);
    }

    #[RequirePlatform('platform.write')]
    public function saveSms()
    {
        return $this->cfg->saveSms($this->body(Schemas::smsSettings()));
    }

    #[RequirePlatform('platform.write')]
    public function removeSms()
    {
        return $this->cfg->removeSms();
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function testSms()
    {
        return $this->cfg->testSms($this->body(Schemas::smsTest())['phone'] ?? null);
    }

    #[RequirePlatform('platform.write')]
    #[RequirePlatformAreas('OPERATIONS')]
    public function saveStorage()
    {
        return $this->cfg->saveStorage($this->body(Schemas::storageS3Settings()));
    }

    #[RequirePlatform('platform.write')]
    #[RequirePlatformAreas('OPERATIONS')]
    public function removeStorage()
    {
        return $this->cfg->removeStorage();
    }

    #[RequirePlatform('platform.write')]
    #[RequirePlatformAreas('OPERATIONS')]
    #[HttpCode(200)]
    public function copyStorage()
    {
        return $this->cfg->startStorageCopy();
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function storageTest()
    {
        return $this->cfg->testStorage();
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas('OPERATIONS')]
    public function flags()
    {
        return $this->cfg->flags();
    }

    /** Catálogo de funcionalidades: regra efetiva, onde é aplicada, planos e exceções. */
    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas('OPERATIONS')]
    public function features()
    {
        return app(FeatureCatalogService::class)->catalog();
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas('OPERATIONS')]
    public function tenantFeatures(string $tenantId)
    {
        return app(FeatureCatalogService::class)->forTenant($tenantId);
    }

    #[RequirePlatform('platform.write')]
    #[RequirePlatformAreas('OPERATIONS')]
    public function createFlag()
    {
        return $this->cfg->createFlag($this->body(Schemas::featureFlagCreate()));
    }

    #[RequirePlatform('platform.write')]
    #[RequirePlatformAreas('OPERATIONS')]
    public function updateFlag(string $key)
    {
        return $this->cfg->updateFlag($key, $this->body(Schemas::featureFlagUpdate()));
    }

    #[RequirePlatform('platform.write')]
    #[RequirePlatformAreas('OPERATIONS')]
    public function override(string $key, string $tenantId)
    {
        return $this->cfg->overrideFlag($key, $tenantId, $this->body(Schemas::featureFlagOverride())['enabled']);
    }

    #[RequirePlatform('platform.write')]
    #[RequirePlatformAreas('OPERATIONS')]
    #[HttpCode(204)]
    public function deleteFlag(string $key)
    {
        $this->cfg->deleteFlag($key);
    }

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas('CLIENTS')]
    public function limits()
    {
        return $this->o->limitsList($this->q());
    }

    #[RequirePlatform('platform.read')]
    public function auditLogs()
    {
        return $this->o->auditLogs($this->q());
    }

    #[RequirePlatform('platform.read')]
    public function auditStats()
    {
        return $this->o->auditStats();
    }

    #[RequirePlatform('platform.read')]
    public function auditCsv()
    {
        return Http::sendFile($this->o->auditCsv($this->q()), 'orvya-auditoria-'.Http::stamp().'.csv', Http::CSV);
    }

    #[RequirePlatform('platform.read')]
    public function auditLog(string $id)
    {
        return $this->o->auditLog($id);
    }

    #[RequirePlatform('platform.write')]
    #[RequirePlatformAreas('OPERATIONS')]
    #[HttpCode(200)]
    public function retry(string $name)
    {
        return $this->o->retryFailed($name);
    }

    /** Mensagens da integração de e-mail (sem o conteúdo), com o reenvio das que falharam. */
    #[RequirePlatform('platform.read')]
    public function mail()
    {
        return $this->o->mailLog($this->q());
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function retryMail(string $id)
    {
        return $this->o->retryMail($id);
    }
}
