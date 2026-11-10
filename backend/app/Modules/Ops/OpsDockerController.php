<?php

namespace App\Modules\Ops;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\SessionService;
use Illuminate\Http\Request;

/** Docker Manager: espelha /v1/docker do agente com validação, proteção, OpsOperation e AuditLog (docker.controller.ts). */
#[RequirePlatformAreas('OPERATIONS')]
class OpsDockerController extends Controller
{
    private const R = 'platform.ops.read';

    private const W = 'platform.ops.write';

    public function __construct(private OpsDockerService $docker, private OpsServersService $servers, private SessionService $sessions) {}

    private static function idem(Request $request): ?string
    {
        return $request->header('idempotency-key');
    }

    #[RequirePlatform(self::R)]
    public function info(string $serverId)
    {
        return $this->docker->call($serverId, 'GET', '/v1/docker/info');
    }

    #[RequirePlatform(self::R)]
    public function containers(Request $request, string $serverId)
    {
        return $this->docker->call($serverId, 'GET', '/v1/docker/containers', ['all' => $request->query('all') === 'false' ? 'false' : 'true']);
    }

    #[RequirePlatform(self::R)]
    public function stats(string $serverId)
    {
        return $this->docker->call($serverId, 'GET', '/v1/docker/stats');
    }

    #[RequirePlatform(self::R)]
    #[HttpCode(200)]
    public function validateSpec(string $serverId)
    {
        return $this->docker->validateContainer($serverId, $this->body(Schemas::specBody())['spec']);
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function create(Request $request, string $serverId)
    {
        return $this->docker->createContainer($serverId, $this->body(Schemas::specBody())['spec'], self::idem($request));
    }

    #[RequirePlatform(self::R)]
    public function inspect(string $serverId, string $id)
    {
        return $this->docker->inspect($serverId, $id);
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function recreate(Request $request, string $serverId, string $id)
    {
        return $this->docker->recreateContainer($serverId, $id, $this->body(Schemas::recreateBody()), self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function updateImage(Request $request, string $serverId, string $id)
    {
        return $this->docker->recreateContainer($serverId, $id, $this->body(Schemas::confirm()), self::idem($request), true);
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function start(Request $request, string $serverId, string $id)
    {
        return $this->docker->containerAction($serverId, $id, 'start', $this->body(Schemas::confirm()), self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function stop(Request $request, string $serverId, string $id)
    {
        return $this->docker->containerAction($serverId, $id, 'stop', $this->body(Schemas::confirm()), self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function restart(Request $request, string $serverId, string $id)
    {
        return $this->docker->containerAction($serverId, $id, 'restart', $this->body(Schemas::confirm()), self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function remove(Request $request, string $serverId, string $id)
    {
        $b = $this->body(Schemas::confirm());
        $b['force'] = $b['force'] ?? ($request->query('force') === 'true');

        return $this->docker->removeContainer($serverId, $id, $b, self::idem($request));
    }

    #[RequirePlatform(self::R)]
    public function logs(string $serverId, string $id)
    {
        return $this->docker->call($serverId, 'GET', '/v1/docker/containers/'.rawurlencode($id).'/logs', $this->query(Schemas::dockerLogsQuery()));
    }

    #[RequirePlatform(self::R)]
    public function logStream(string $serverId, string $id)
    {
        $q = $this->query(Schemas::dockerLogsQuery());
        $context = Ctx::get();
        $userId = Ctx::userId();
        $sessionId = (string) $context->sessionId;
        $release = Sse::acquireStream($userId);
        try {
            $upstream = $this->servers->raw($serverId, 'GET', '/v1/docker/containers/'.rawurlencode($id).'/logs/stream', ['query' => $q, 'timeoutMs' => 0, 'stream' => true]);

            return Sse::pipeSse($upstream, $release, fn () => $this->sessions->canPlatformStream($sessionId, $userId, self::R, ['OPERATIONS']));
        } catch (\Throwable $e) {
            $release();
            throw $e;
        }
    }

    #[RequirePlatform(self::R)]
    public function containerStats(string $serverId, string $id)
    {
        return $this->docker->call($serverId, 'GET', '/v1/docker/containers/'.rawurlencode($id).'/stats');
    }

    #[RequirePlatform(self::R)]
    public function images(string $serverId)
    {
        return $this->docker->call($serverId, 'GET', '/v1/docker/images');
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function pull(Request $request, string $serverId)
    {
        $b = $this->body(Schemas::imagePull());

        return $this->docker->pullImage($serverId, $b['image'], $b['tag'] ?? null, self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function pruneImages(Request $request, string $serverId)
    {
        return $this->docker->pruneImages($serverId, $this->body(Schemas::imagePrune())['mode'], self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function removeImage(Request $request, string $serverId, string $id)
    {
        return $this->docker->removeImage($serverId, $id, self::idem($request));
    }

    #[RequirePlatform(self::R)]
    public function volumes(string $serverId)
    {
        return $this->docker->call($serverId, 'GET', '/v1/docker/volumes');
    }

    #[RequirePlatform(self::W)]
    public function createVolume(Request $request, string $serverId)
    {
        return $this->docker->createVolume($serverId, $this->body(Schemas::volumeCreate()), self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function removeVolume(Request $request, string $serverId, string $name)
    {
        return $this->docker->removeVolume($serverId, $name, self::idem($request));
    }

    #[RequirePlatform(self::R)]
    public function networks(string $serverId)
    {
        return $this->docker->call($serverId, 'GET', '/v1/docker/networks');
    }

    #[RequirePlatform(self::W)]
    public function createNetwork(Request $request, string $serverId)
    {
        return $this->docker->createNetwork($serverId, $this->body(Schemas::networkCreate()), self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(200)]
    public function removeNetwork(Request $request, string $serverId, string $id)
    {
        return $this->docker->removeNetwork($serverId, $id, self::idem($request));
    }

    #[RequirePlatform(self::R)]
    public function stacks(string $serverId)
    {
        return $this->docker->listStacks($serverId);
    }

    #[RequirePlatform(self::R)]
    #[HttpCode(200)]
    public function validateStack(string $serverId)
    {
        $b = $this->body(Schemas::stackValidate());

        return $this->docker->validateStack($serverId, $b['project'], $b['yaml']);
    }

    #[RequirePlatform(self::R)]
    public function stack(string $serverId, string $project)
    {
        return $this->docker->getStack($serverId, $project);
    }

    #[RequirePlatform(self::R)]
    public function versions(string $serverId, string $project)
    {
        return $this->docker->stackVersions($serverId, $project);
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function deploy(Request $request, string $serverId, string $project)
    {
        return $this->docker->deployStack($serverId, $project, $this->body(Schemas::stackYaml())['yaml'], self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function rollback(Request $request, string $serverId, string $project)
    {
        return $this->docker->rollbackStack($serverId, $project, $this->body(Schemas::stackRollback())['version'], self::idem($request));
    }

    #[RequirePlatform(self::W)]
    #[HttpCode(202)]
    public function down(Request $request, string $serverId, string $project)
    {
        return $this->docker->downStack($serverId, $project, self::idem($request));
    }
}
