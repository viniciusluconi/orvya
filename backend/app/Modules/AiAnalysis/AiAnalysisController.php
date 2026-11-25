<?php

namespace App\Modules\AiAnalysis;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;

/**
 * Análise com IA no escritório: pedir, acompanhar, avaliar, salvar a minuta como documento do processo e, na explicação
 * de andamento, revisar e publicar no Portal do Cliente. Configurações › Escritório liga e desliga a análise (administrador). A permissão de cada item é conferida
 * no serviço.
 */
class AiAnalysisController extends Controller
{
    public function __construct(private AiAnalysisService $svc) {}

    #[HttpCode(200)]
    public function request()
    {
        return $this->svc->request($this->body(Schemas::request()));
    }

    public function latest()
    {
        $q = $this->query(Schemas::latestQuery());

        return $this->svc->latest($q['kind'], $q['id']);
    }

    public function get(string $id)
    {
        return $this->svc->get($id);
    }

    public function feedback(string $id)
    {
        return $this->svc->feedback($id, $this->body(Schemas::feedback())['value']);
    }

    public function clientText(string $id)
    {
        $b = $this->body(Schemas::clientText());

        return $this->svc->saveClientText($id, $b['text'], (bool) ($b['publish'] ?? false));
    }

    public function unpublish(string $id)
    {
        return $this->svc->unpublish($id);
    }

    #[HttpCode(200)]
    public function saveDocument(string $id)
    {
        return $this->svc->saveDraftDocument($id);
    }

    public function office()
    {
        return $this->svc->officeSettings();
    }

    public function saveOffice()
    {
        return $this->svc->saveOfficeSettings($this->body(Schemas::office())['enabled']);
    }
}
