<?php

namespace App\Modules\Ops;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\SessionService;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/** Infraestrutura (VPS): servidores, métricas, serviços, logs, operações, checagens e alertas (ops.controller.ts). */
#[RequirePlatformAreas('OPERATIONS')]
class OpsController extends Controller
{
    private const R = 'platform.ops.read';

    private const W = 'platform.ops.write';

    public function __construct(
        private OpsServersService $servers,
        private OpsMetricsService $metrics,
        private OpsHostService $host,
        private OpsOperationsService $operations,
        private OpsHttpChecksService $checks,
        private OpsAlertsService $alerts,
        private SessionService $sessions,
    ) {}

    private static function idem(Request $request): ?string
    {
        return $request->header('idempotency-key');
    }

    #[RequirePlatform(self::R)]
    public function listServers()
    {
        return $this->servers->list();
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function testServer()
    {
        return $this->servers->test($this->body(Schemas::serverTest()));
    }

    #[RequirePlatform(self::W)]
    public function createServer()
    {
        return $this->servers->create($this->body(Schemas::serverCreate()));
    }

    #[RequirePlatform(self::W)]
    public function updateServer(string $id)
    {
        return $this->servers->update($id, $this->body(Schemas::serverUpdate()));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(204)]
    public function removeServer(string $id)
    {
        $this->servers->remove($id);
    }

    #[RequirePlatform(self::R)]
    public function info(string $id)
    {
        return $this->servers->info($id);
    }

    #[RequirePlatform(self::R)]
    public function current(string $id)
    {
        return $this->metrics->current($id);
    }

    #[RequirePlatform(self::R)]
    public function history(string $id)
    {
        return $this->metrics->history($id, $this->query(Schemas::metricsQuery()));
    }

    #[RequirePlatform(self::R)]
    public function processes(string $id)
    {
        return $this->servers->call($id, 'GET', '/v1/processes', ['query' => $this->query(Schemas::processesQuery())]);
    }

    #[RequirePlatform(self::R)]
    public function services(string $id)
    {
        return $this->servers->call($id, 'GET', '/v1/services');
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function restartService(Request $request, string $id, string $unit)
    {
        $b = $this->body(Schemas::confirm());

        return $this->host->restartService($id, $unit, $b['confirmName'] ?? $b['confirm'] ?? null, self::idem($request));
    }

    #[RequirePlatform(self::R)]
    public function logSources(string $id)
    {
        return $this->servers->call($id, 'GET', '/v1/logs/sources');
    }

    #[RequirePlatform(self::R)]
    public function logs(string $id)
    {
        return $this->servers->call($id, 'GET', '/v1/logs', ['query' => $this->query(Schemas::logsQuery())]);
    }

    #[RequirePlatform(self::R)]
    public function logStream(string $id)
    {
        $q = $this->query(Schemas::logsQuery()->pick(['source', 'q']));
        $context = Ctx::get();
        $userId = Ctx::userId();
        $sessionId = (string) $context->sessionId;
        $release = Sse::acquireStream($userId);
        try {
            $upstream = $this->servers->raw($id, 'GET', '/v1/logs/stream', ['query' => $q, 'timeoutMs' => 0, 'stream' => true]);

            return Sse::pipeSse($upstream, $release, fn () => $this->sessions->canPlatformStream($sessionId, $userId, self::R, ['OPERATIONS']));
        } catch (\Throwable $e) {
            $release();
            throw $e;
        }
    }

    #[RequirePlatform(self::R)]
    public function logDownload(string $id)
    {
        $q = $this->query(Schemas::logsQuery()->pick(['source', 'since', 'until']));
        $text = $this->servers->text($id, '/v1/logs/download', ['query' => $q, 'timeoutMs' => 60000]);
        if (strlen($text) > 10 * 1024 * 1024) {
            throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'O log excede 10 MB; reduza o período.');
        }
        $name = 'orvya-log-'.preg_replace('/[^\w.-]+/', '_', $q['source']).'-'.Carbon::now()->utc()->format('YmdHi').'.log';

        return response($text, 200, [
            'Content-Type' => 'text/plain; charset=utf-8',
            'Content-Disposition' => "attachment; filename*=UTF-8''".rawurlencode($name),
        ]);
    }

    #[RequirePlatform(self::R)]
    public function backups(string $id)
    {
        return $this->servers->call($id, 'GET', '/v1/backups');
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function dockerPrune(Request $request, string $id)
    {
        $b = $this->body(Schemas::dockerPrune());
        if (($b['images'] ?? null) === null) {
            unset($b['images']);
        }

        return $this->host->dockerPrune($id, $b, self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function logrotate(Request $request, string $id)
    {
        return $this->host->logrotate($id, self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function backup(Request $request, string $id)
    {
        return $this->host->backup($id, self::idem($request));
    }

    #[RequirePlatform(self::R)]
    public function listOperations()
    {
        return $this->operations->list($this->query(Schemas::operationsQuery()));
    }

    #[RequirePlatform(self::R)]
    public function getOperation(string $id)
    {
        return $this->operations->get($id);
    }

    #[RequirePlatform(self::R)]
    public function listChecks()
    {
        return $this->checks->list();
    }

    #[RequirePlatform(self::W)]
    public function createCheck()
    {
        return $this->checks->create($this->body(Schemas::httpCheck()));
    }

    #[RequirePlatform(self::W)]
    public function updateCheck(string $id)
    {
        return $this->checks->update($id, $this->body(Schemas::httpCheckUpdate()));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(204)]
    public function removeCheck(string $id)
    {
        $this->checks->remove($id);
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function runCheck(string $id)
    {
        return $this->checks->runOne($this->checks->get($id));
    }

    #[RequirePlatform(self::R)]
    public function checkResults(string $id)
    {
        return $this->checks->results($id, $this->query(Schemas::rangeQuery()));
    }

    #[RequirePlatform(self::R)]
    public function listRules()
    {
        return $this->alerts->list();
    }

    #[RequirePlatform(self::W)]
    public function createRule()
    {
        return $this->alerts->create($this->body(Schemas::alertRule()));
    }

    #[RequirePlatform(self::W)]
    public function updateRule(string $id)
    {
        return $this->alerts->update($id, $this->body(Schemas::alertRule()));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(204)]
    public function removeRule(string $id)
    {
        $this->alerts->remove($id);
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function silence(string $id)
    {
        return $this->alerts->silence($id, $this->body(Schemas::alertSilence())['until']);
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function testRule(string $id)
    {
        return $this->alerts->test($id);
    }

    #[RequirePlatform(self::R)]
    public function firing()
    {
        return $this->alerts->firing();
    }

    #[RequirePlatform(self::R)]
    public function events()
    {
        return $this->alerts->events($this->query(Schemas::alertEventsQuery()));
    }
}
