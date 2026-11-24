<?php

namespace App\Modules\Rgps;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;

/** Super Admin › Integrações › Fábrica de Cálculos (área Plataforma): chave de API, liga e desliga e teste. */
#[RequirePlatformAreas('PLATFORM')]
class RgpsAdminController extends Controller
{
    public function __construct(private FabricaSettings $settings) {}

    #[RequirePlatform('platform.read')]
    public function view()
    {
        return $this->settings->view();
    }

    #[RequirePlatform('platform.write')]
    public function save()
    {
        return $this->settings->save($this->body(Schemas::apiKey())['apiKey']);
    }

    #[RequirePlatform('platform.write')]
    public function remove()
    {
        return $this->settings->remove();
    }

    #[RequirePlatform('platform.write')]
    public function enabled()
    {
        return $this->settings->setEnabled($this->body(Schemas::enabled())['enabled']);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function test()
    {
        return $this->settings->test();
    }
}
