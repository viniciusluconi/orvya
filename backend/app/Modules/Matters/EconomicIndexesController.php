<?php

namespace App\Modules\Matters;

use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Support\Js;

/** Super Admin: séries históricas de índices econômicos, para a correção monetária dos valores (demands.controller.ts). */
#[RequirePlatformAreas('PLATFORM')]
class EconomicIndexesController extends Controller
{
    public function __construct(private DemandsService $svc) {}

    #[NoTenant]
    #[RequirePlatform('platform.read')]
    public function list()
    {
        return $this->svc->listIndexes();
    }

    /** CSV `indice;competencia(AAAA-MM);valor`: multipart (`file`) ou JSON `{ csv }`. */
    #[NoTenant]
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function import()
    {
        $file = $this->uploaded('file', 5 * 1024 * 1024);
        $body = Controller::rawBody(request());
        $csv = $file ? MattersUtil::utf8($file->buffer) : (is_array($body) && is_string($body['csv'] ?? null) ? $body['csv'] : '');
        if (Js::trim($csv) === '') {
            throw Errors::field('file', 'Envie o arquivo CSV');
        }

        return $this->svc->importIndexes($csv);
    }
}
