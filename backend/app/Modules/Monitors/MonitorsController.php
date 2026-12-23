<?php

namespace App\Modules\Monitors;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Schemas\Auth;
use App\Core\Support\Js;
use App\Modules\Publications\PublicationsService;
use Illuminate\Http\Request;

/** Busca automática de processos e monitoramento (monitors.controller.ts). */
class MonitorsController extends Controller
{
    public function __construct(private MonitorsService $svc, private PublicationsService $publications) {}

    /** Disponibilidade do módulo no plano do escritório. */
    private function ensureFlag(): void
    {
        if (! FeatureAccess::enabled('lawsuitSearch', Ctx::tenantId())) {
            throw Errors::forbidden('A busca automática de processos está desativada para o seu escritório.', 'FEATURE_DISABLED');
        }
    }

    public function list()
    {
        return $this->svc->list($this->query(Schemas::listQuery()));
    }

    public function quota()
    {
        return $this->svc->credits();
    }

    #[RequireOffice('records.create')]
    #[HttpCode(202)]
    public function create(Request $request)
    {
        $body = $this->body(Schemas::create());
        $this->ensureFlag();

        return $this->svc->create($body, $request->header('idempotency-key'));
    }

    public function welcomeStatus()
    {
        return ['search' => $this->svc->welcomeOabStatus()];
    }

    #[RequireOffice('records.create')]
    #[HttpCode(202)]
    public function welcomeOab()
    {
        $body = $this->body(Auth::welcomeOab());
        $this->ensureFlag();
        $started = $this->svc->startWelcomeOab($body);
        // Depois da busca: a OAB passa a ser acompanhada no DJEN, sem carência, e a primeira captura traz os últimos 15 dias.
        $this->publications->followWelcomeOab((string) $body['oabNumber'], (string) $body['oabUf']);

        return $started;
    }

    /** "Não tenho OAB": encerra o lembrete das boas-vindas sem criar busca. */
    #[HttpCode(204)]
    public function declineWelcomeOab()
    {
        $this->svc->declineWelcomeOab();
    }

    public function detail(Request $request, string $id)
    {
        $limit = $request->query('limit');

        return $this->svc->detail($id, $request->query('cursor'), Js::truthy($limit) ? Js::number($limit) : null);
    }

    #[RequireOffice('records.create')]
    #[HttpCode(200)]
    public function pause(string $id)
    {
        return $this->svc->pause($id);
    }

    #[RequireOffice('records.create')]
    #[HttpCode(202)]
    public function resume(string $id)
    {
        $this->ensureFlag();

        return $this->svc->resume($id);
    }

    #[RequireOffice('records.create')]
    #[HttpCode(202)]
    public function retry(string $id)
    {
        $this->ensureFlag();

        return $this->svc->retry($id);
    }

    #[RequireOffice('records.create')]
    #[HttpCode(202)]
    public function retryAutoImports(string $id)
    {
        $this->ensureFlag();

        return $this->svc->retryAutoImports($id);
    }

    #[RequireOffice('records.create')]
    #[HttpCode(202)]
    public function importBatch(string $id)
    {
        $body = $this->body(Schemas::importBatch());
        $this->ensureFlag();

        return $this->svc->enqueueImportBatch($id, $body);
    }

    #[RequireOffice('records.create')]
    #[HttpCode(200)]
    public function import(string $id)
    {
        $body = $this->body(Schemas::import());
        $this->ensureFlag();

        return $this->svc->importResult($id, $body['resultIndex'], $body['monitor'], skipMonitoring: $body['skipMonitoring'] ?? false);
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        return $this->svc->remove($id);
    }
}
