<?php

namespace App\Modules\Repository;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Shared\Permissions;
use App\Modules\Repository\Tasks\AdminTaskService;

/**
 * Super Admin › Repositório (área Operação): token do GitHub e operações de Git. Alterar exige a permissão de escrita da
 * operação.
 */
#[RequirePlatformAreas('OPERATIONS')]
class GitHubController extends Controller
{
    public function __construct(private GitHubSettingsService $svc, private AdminTaskService $tasks) {}

    #[RequirePlatform('platform.ops.read')]
    public function github()
    {
        return $this->svc->github();
    }

    #[RequirePlatform('platform.ops.write')]
    public function saveGitHub()
    {
        return $this->svc->saveGitHub($this->body(Schemas::github())['token']);
    }

    #[RequirePlatform('platform.ops.write')]
    public function removeGitHub()
    {
        return $this->svc->removeGitHub();
    }

    #[RequirePlatform('platform.ops.write')]
    public function githubEnabled()
    {
        return $this->svc->setGitHubEnabled($this->body(Schemas::enabled())['enabled']);
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function testGitHub()
    {
        return $this->svc->testGitHub();
    }

    /** Estado do repositório (leitura) ou commit, envio e pull (escrita: Super Admin com acesso à área Operação). */
    #[RequirePlatform('platform.ops.read')]
    public function createTask()
    {
        $input = $this->body(Schemas::gitTask());
        if ($input['kind'] !== 'git.status') {
            $c = Ctx::get();
            $access = ['platformAreas' => $c->platformAreas ?? [], 'isPrimarySuperAdmin' => (bool) $c->isPrimarySuperAdmin];
            if (! Permissions::hasPlatformPermission($c->platformRole, 'platform.ops.write', $access) || ! Permissions::hasPlatformPermission($c->platformRole, 'platform.write', $access)) {
                throw Errors::forbidden('Commit, envio e pull do GitHub exigem permissão de escrita na área Operação.');
            }
        }
        $data = array_filter(['message' => $input['message'] ?? null], static fn ($v) => $v !== null && $v !== '');

        return $this->tasks->enqueue($input['kind'], $data);
    }

    #[RequirePlatform('platform.ops.read')]
    public function task(string $id)
    {
        $task = $this->tasks->get($id);
        if (! str_starts_with($task['kind'], 'git.') && ! str_ends_with($task['kind'], '.test')) {
            throw Errors::notFound();
        }

        return $task;
    }
}
