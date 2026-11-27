<?php

namespace App\Modules\Reviews;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Shared\Permissions;
use App\Modules\Reviews\Tasks\AdminTaskService;

/**
 * Integrações › Anthropic, Integrações › OpenAI e Revisões por IA › Repositório (área Operação). Alterar exige a permissão de
 * escrita da operação.
 */
#[RequirePlatformAreas('OPERATIONS')]
class AiIntegrationsController extends Controller
{
    public function __construct(private AiIntegrationsService $svc, private AdminTaskService $tasks) {}

    #[RequirePlatform('platform.ops.read')]
    public function openai()
    {
        return $this->svc->openai();
    }

    #[RequirePlatform('platform.ops.write')]
    public function saveOpenAiKey()
    {
        return $this->svc->saveOpenAiKey($this->body(Schemas::openaiKey())['apiKey']);
    }

    #[RequirePlatform('platform.ops.write')]
    public function removeOpenAiKey()
    {
        return $this->svc->removeOpenAiKey();
    }

    #[RequirePlatform('platform.ops.write')]
    public function openaiEnabled()
    {
        return $this->svc->setOpenAiEnabled($this->body(Schemas::enabled())['enabled']);
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function testOpenAi()
    {
        return $this->svc->testOpenAi($this->body(Schemas::openaiTest())['connection'] ?? null);
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function startCodexLogin()
    {
        return $this->svc->startCodexLogin();
    }

    #[RequirePlatform('platform.ops.write')]
    public function cancelCodexLogin()
    {
        return $this->svc->cancelCodexLogin();
    }

    #[RequirePlatform('platform.ops.write')]
    public function disconnectCodex()
    {
        return $this->svc->disconnectCodex();
    }

    #[RequirePlatform('platform.ops.read')]
    public function anthropic()
    {
        return $this->svc->anthropic();
    }

    #[RequirePlatform('platform.ops.write')]
    public function saveAnthropic()
    {
        return $this->svc->saveAnthropic($this->body(Schemas::anthropic()));
    }

    #[RequirePlatform('platform.ops.write')]
    public function removeAnthropic()
    {
        return $this->svc->removeAnthropic();
    }

    #[RequirePlatform('platform.ops.write')]
    public function anthropicEnabled()
    {
        return $this->svc->setAnthropicEnabled($this->body(Schemas::enabled())['enabled']);
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function testAnthropic()
    {
        return $this->svc->testAnthropic();
    }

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
        $data = array_filter(['message' => $input['message'] ?? null, 'useAi' => $input['useAi'] ?? null], static fn ($v) => $v !== null && $v !== '');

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
