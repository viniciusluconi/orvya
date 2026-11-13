<?php

namespace App\Modules\WhatsApp;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;

/**
 * Super Admin › Integrações › WhatsApp (área Plataforma): conexão (credenciais, ligar e desligar, testar), Visão geral
 * (números, conta e webhook) e Modelos. Ler: `platform.read`; alterar: `platform.write`.
 */
#[RequirePlatformAreas('PLATFORM')]
class WhatsAppIntegrationController extends Controller
{
    public function __construct(private WhatsAppIntegrationService $svc, private WhatsAppTemplatesService $templates) {}

    #[RequirePlatform('platform.read')]
    public function get()
    {
        return $this->svc->get();
    }

    #[RequirePlatform('platform.write')]
    public function save()
    {
        return $this->svc->save($this->body(Schemas::credentials()));
    }

    #[RequirePlatform('platform.write')]
    public function remove()
    {
        return $this->svc->remove();
    }

    #[RequirePlatform('platform.write')]
    public function enabled()
    {
        return $this->svc->setEnabled($this->body(Schemas::enabled())['enabled']);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function test()
    {
        return $this->svc->test();
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function verifyToken()
    {
        return $this->svc->revealVerifyToken();
    }

    #[RequirePlatform('platform.read')]
    public function overview()
    {
        return $this->svc->overview();
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function refresh()
    {
        return $this->svc->refresh();
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function webhook()
    {
        return $this->svc->configureWebhook($this->body(Schemas::webhook())['mode']);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function useNumber(string $id)
    {
        return $this->svc->useNumber($id);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function registerNumber(string $id)
    {
        return $this->svc->registerNumber($id, $this->body(Schemas::register())['pin']);
    }

    // ---------------------------------------------------------------- modelos

    #[RequirePlatform('platform.read')]
    public function templates()
    {
        return $this->templates->catalog();
    }

    #[RequirePlatform('platform.write')]
    public function createTemplate()
    {
        return $this->templates->row($this->templates->create($this->body(Schemas::template()), Ctx::userId()));
    }

    #[RequirePlatform('platform.write')]
    public function updateTemplate(string $id)
    {
        return $this->templates->row($this->templates->update($this->templates->find($id), $this->body(Schemas::template(true))));
    }

    #[RequirePlatform('platform.write')]
    public function deleteTemplate(string $id)
    {
        $this->templates->delete($this->templates->find($id));

        return null;
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function syncTemplates()
    {
        return ['synced' => $this->svc->refresh()['templates']] + $this->templates->catalog();
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function recommended()
    {
        $names = $this->body(Schemas::recommended())['names'] ?? null;

        return $this->templates->createRecommended(Ctx::userId(), $names) + $this->templates->catalog();
    }
}
