<?php

namespace App\Modules\AiAnalysis\Credits;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Modules\AiAnalysis\AiAnalysisService;

/**
 * Configurações › Escritório › Créditos de IA (docs/modulos/creditos-ia.md): o saldo, os custos e o extrato para a
 * equipe; a compra de pacote para quem gere o plano. Sem a funcionalidade `aiCredits`, responde `active: false`.
 */
class AiCreditsController extends Controller
{
    public function __construct(private AiCreditsService $svc, private AiAnalysisService $analysis) {}

    public function summary()
    {
        $tenantId = Ctx::tenantId();
        if (! AiCreditsService::active($tenantId) || ! $this->analysis->offeredTo($tenantId)) {
            return ['active' => false];
        }

        return $this->svc->summary();
    }

    #[RequireOffice('plan.manage')]
    #[HttpCode(200)]
    public function purchase()
    {
        $tenantId = Ctx::tenantId();
        if (! AiCreditsService::active($tenantId) || ! $this->analysis->offeredTo($tenantId)) {
            throw Errors::forbidden('A compra de créditos de IA ainda não está disponível para este escritório.', 'FEATURE_DISABLED');
        }

        return ['invoice' => $this->svc->purchase($this->body(Schemas::purchase())['packId']), 'summary' => $this->svc->summary()];
    }
}
