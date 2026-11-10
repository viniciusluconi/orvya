<?php

namespace App\Modules\Health;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Jobs\JobsService;

/** Acompanhamento de ações assíncronas (ações em lote, exportações): `GET /jobs/:id`. */
class JobsController extends Controller
{
    public function __construct(private JobsService $jobs) {}

    public function status(string $id)
    {
        $job = $this->jobs->find($id);
        if (! $job || ($job['data']['__tenantId'] ?? null) !== Ctx::tenantId() || ($job['data']['__userId'] ?? null) !== Ctx::userId()) {
            throw Errors::notFound('Tarefa não encontrada.');
        }
        // A retenção pode remover o job entre a autorização e a leitura do estado.
        $status = $this->jobs->status($id);
        if (! $status) {
            throw Errors::notFound('Tarefa não encontrada.');
        }

        return $status;
    }
}
