<?php

namespace App\Modules\Repository\Tasks;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Models\AdminTask;
use App\Models\User;
use App\Modules\Repository\Git\CommitMessageWriter;
use App\Modules\Repository\Git\GitAssistant;
use App\Modules\Repository\Git\GitHubService;
use App\Modules\Repository\Git\GitRepository;
use App\Modules\Superadmin\System\ReleaseChangelog;
use App\Modules\Superadmin\System\ReleaseService;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Tarefas pedidas por um administrador e executadas pelo executor (serviço reviewer), que tem o repositório: estado do
 * repositório, mensagem do commit escrita pela IA, commit, envio ao GitHub e pull do GitHub (sempre por ação explícita), teste do token do GitHub e
 * salvamento das notas de versão no CHANGELOG.md.
 */
class AdminTaskService
{
    public const KINDS = ['git.status', 'git.message', 'git.commit', 'git.push', 'git.pull', 'github.test', 'release.changelog'];

    /** Tarefas que alteram o repositório. */
    public const WRITES = ['git.commit', 'git.push', 'git.pull'];

    public function __construct(
        protected ExecutorStatus $executor,
        protected AuditService $audit,
        protected RateLimitService $rate,
        protected SettingsService $settings,
        protected GitHubService $github,
    ) {}

    private static function iso(mixed $at): ?string
    {
        return $at ? Carbon::parse($at)->utc()->format('Y-m-d\TH:i:s.v\Z') : null;
    }

    /** @param  array<string, mixed>  $input */
    public function enqueue(string $kind, array $input = []): array
    {
        if (! in_array($kind, self::KINDS, true)) {
            throw Errors::field('kind', 'Operação desconhecida.');
        }
        $this->rate->hit('sa:admintask:'.Ctx::userId(), 20, 600);
        $this->reapStale();
        $executor = $this->executor->get();
        if (! $executor['available']) {
            throw Errors::conflict('EXECUTOR_OFFLINE', 'O executor do repositório não está em execução. Suba o serviço reviewer (perfil review do Docker Compose).');
        }
        if (str_starts_with($kind, 'git.') && $kind !== 'git.status' && ! $this->github->enabled()) {
            throw Errors::rule('GITHUB_DISABLED', 'A integração com o GitHub está desligada.');
        }
        try {
            $task = Db::adminTx(fn () => AdminTask::admin()->create(['kind' => $kind, 'status' => 'QUEUED', 'input' => $input ?: null, 'requestedById' => Ctx::userId()]));
        } catch (QueryException $e) {
            if (($e->errorInfo[0] ?? null) === '23505') {
                throw Errors::conflict('GIT_TASK_ACTIVE', 'Já há uma operação de Git em andamento. Aguarde terminar.');
            }
            throw $e;
        }
        if (in_array($kind, self::WRITES, true)) {
            $this->audit->log(['action' => $kind.'.request', 'entity' => 'AdminTask', 'entityId' => $task->id, 'tenantId' => null, 'after' => array_intersect_key($input, ['message' => 1])]);
        }

        return $this->present($task);
    }

    /** Tarefas que o executor não atendeu (fora do ar desde o pedido) deixam de bloquear novas operações. */
    public function reapStale(): int
    {
        return AdminTask::admin()->where('status', 'QUEUED')->where('createdAt', '<', now()->subMinutes(30))
            ->update(['status' => 'FAILED', 'error' => 'O executor do repositório não atendeu a operação em 30 minutos.', 'finishedAt' => now()]);
    }

    public function get(string $id): array
    {
        $this->reapStale();
        $task = AdminTask::admin()->find($id) ?? throw Errors::notFound('Operação não encontrada.');

        return $this->present($task);
    }

    public function present(AdminTask $t): array
    {
        return [
            'id' => $t->id,
            'kind' => $t->kind,
            'status' => $t->status,
            'result' => is_array($t->result) ? $t->result : null,
            'error' => $t->error,
            'createdAt' => self::iso($t->createdAt),
            'finishedAt' => self::iso($t->finishedAt),
        ];
    }

    /** Executor: reserva a próxima tarefa da fila (atômico). */
    public function claimNext(): ?AdminTask
    {
        $row = Db::admin()->selectOne(<<<'SQL'
            UPDATE "AdminTask" SET "status" = 'RUNNING', "startedAt" = now()
            WHERE "id" = (SELECT "id" FROM "AdminTask" WHERE "status" = 'QUEUED' ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED)
            RETURNING "id"
            SQL);

        return $row ? AdminTask::admin()->find($row->id) : null;
    }

    /** Executor: tarefas que ficaram "em andamento" de uma execução anterior do executor. */
    public function abandonRunning(): int
    {
        return AdminTask::admin()->where('status', 'RUNNING')->update(['status' => 'FAILED', 'error' => 'O executor reiniciou durante a operação. Confira o estado do repositório e tente de novo.', 'finishedAt' => now()]);
    }

    /**
     * Executor: encerra como falha uma tarefa ainda "em andamento" cujo processo parou (travou além do teto, caiu ou o
     * executor foi encerrado). Devolve quantas mudaram: zero quando o processo já tinha registrado o desfecho.
     */
    public function abandon(string $id, string $message): int
    {
        $task = AdminTask::admin()->find($id, ['id', 'kind', 'requestedById']);
        $changed = AdminTask::admin()->whereKey($id)->where('status', 'RUNNING')->update(['status' => 'FAILED', 'error' => mb_strimwidth($message, 0, 1000, '…'), 'finishedAt' => now()]);
        if ($changed && $task && in_array($task->kind, self::WRITES, true)) {
            $ctx = new RequestCtx('task-'.$id);
            $ctx->userId = $task->requestedById;
            Ctx::run($ctx, fn () => $this->audit->log(['action' => $task->kind.'.failed', 'entity' => 'AdminTask', 'entityId' => $id, 'tenantId' => null, 'after' => ['error' => mb_strimwidth($message, 0, 1000, '…')]]));
        }

        return $changed;
    }

    /** Executor: roda a tarefa no contexto de quem pediu (para a auditoria). */
    public function run(AdminTask $task): AdminTask
    {
        $user = $task->requestedById ? User::admin()->find($task->requestedById, ['id', 'name', 'email', 'platformRole']) : null;
        $ctx = new RequestCtx('task-'.$task->id);
        $ctx->userId = $user?->id;
        $ctx->userName = $user?->name;
        $ctx->platformRole = $user?->platformRole;
        $author = ['name' => $user?->name ?: 'Orvya', 'email' => $user?->email ?: 'superadmin@orvya.local'];

        try {
            $result = Ctx::run($ctx, fn () => $this->execute($task, $author));
            AdminTask::admin()->whereKey($task->id)->update(['status' => 'DONE', 'result' => json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'finishedAt' => now()]);
        } catch (Throwable $e) {
            $message = mb_strimwidth($e->getMessage(), 0, 1000, '…');
            AdminTask::admin()->whereKey($task->id)->update(['status' => 'FAILED', 'error' => $message, 'finishedAt' => now()]);
            if (in_array($task->kind, self::WRITES, true)) {
                Ctx::run($ctx, fn () => $this->audit->log(['action' => $task->kind.'.failed', 'entity' => 'AdminTask', 'entityId' => $task->id, 'tenantId' => null, 'after' => ['error' => $message]]));
            }
        }

        return $task->refresh();
    }

    /**
     * @param  array{name: string, email: string}  $author
     * @return array<string, mixed>
     */
    protected function execute(AdminTask $task, array $author): array
    {
        $input = is_array($task->input) ? $task->input : [];
        $repo = $this->github->repository();

        return match ($task->kind) {
            'git.status' => $this->refreshStatus($repo) + ['message' => 'Estado do repositório atualizado.'],
            'git.message' => app(CommitMessageWriter::class)->write($repo),
            'git.commit' => $this->afterWrite($task, (new GitAssistant($repo))->commit($author, (string) ($input['message'] ?? '')), $repo),
            'git.push' => $this->afterWrite($task, (new GitAssistant($repo))->sync($author), $repo),
            'git.pull' => $this->afterWrite($task, (new GitAssistant($repo))->pull($author), $repo),
            'github.test' => $this->testGitHub($repo),
            'release.changelog' => $this->saveReleaseNotes($task, $repo, $input),
            default => throw new \RuntimeException('Operação desconhecida.'),
        };
    }

    /** @return array<string, mixed> */
    protected function refreshStatus(GitRepository $repo): array
    {
        $status = $repo->status(fetch: $repo->hasToken());
        $this->settings->set(GitHubService::STATUS, $status);

        return ['status' => $status];
    }

    /**
     * @param  array<string, mixed>  $result
     * @return array<string, mixed>
     */
    protected function afterWrite(AdminTask $task, array $result, GitRepository $repo): array
    {
        $this->audit->log(['action' => $task->kind, 'entity' => 'AdminTask', 'entityId' => $task->id, 'tenantId' => null, 'after' => array_intersect_key($result, ['commits' => 1, 'merged' => 1, 'pushed' => 1, 'message' => 1])]);
        try {
            $this->refreshStatus($repo);
        } catch (Throwable) {
            // O resultado da operação vale mesmo se a releitura do estado falhar.
        }

        return $result;
    }

    /**
     * Salva as notas no CHANGELOG.md e no rascunho da próxima versão.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    protected function saveReleaseNotes(AdminTask $task, GitRepository $repo, array $input): array
    {
        $releases = app(ReleaseService::class);
        $version = trim((string) ($input['version'] ?? ''));
        $notes = trim((string) ($input['notes'] ?? ''));
        if (! preg_match(ReleaseService::SEMVER, $version) || $notes === '') {
            throw new \RuntimeException('Informe a nova versão e as notas.');
        }
        if (! $releases->unpublished($version)) {
            throw new \RuntimeException("A versão {$version} já foi publicada. Informe uma versão maior que a atual.");
        }
        $previous = $releases->notesDraft()['version'] ?? null;
        (new ReleaseChangelog($repo->path()))->save($version, $notes, now(), $previous !== $version ? $previous : null);
        $releases->saveNotesDraft($version, $notes);
        $this->audit->log(['action' => 'system.release.notes', 'entity' => 'AdminTask', 'entityId' => $task->id, 'tenantId' => null, 'after' => ['version' => $version, 'replaced' => $previous !== $version ? $previous : null]]);
        try {
            // O CHANGELOG.md passa a constar das alterações sem commit.
            $this->refreshStatus($repo);
        } catch (Throwable) {
            // As notas valem mesmo se a releitura do estado falhar.
        }

        return ['version' => $version, 'notes' => $notes, 'message' => "Notas da versão {$version} salvas no CHANGELOG.md."];
    }

    /** @return array<string, mixed> */
    protected function testGitHub(GitRepository $repo): array
    {
        $at = now()->utc()->format('Y-m-d\TH:i:s.v\Z');
        try {
            if (! $repo->hasToken()) {
                throw new \RuntimeException('Sem token do GitHub configurado e ligado.');
            }
            if (! $repo->isRepo() || ! $repo->remoteUrl()) {
                throw new \RuntimeException('O repositório do executor não tem remote "origin" para testar o acesso.');
            }
            $repo->run(['ls-remote', '--heads', 'origin'], auth: true, timeout: 30);
            $this->settings->set(GitHubService::LAST_TEST, ['ok' => true, 'at' => $at]);

            return ['ok' => true, 'message' => 'Token aceito pelo GitHub para '.$repo->remoteUrl().'.'];
        } catch (Throwable $e) {
            $this->settings->set(GitHubService::LAST_TEST, ['ok' => false, 'at' => $at, 'error' => $repo->clean($e->getMessage())]);
            throw new \RuntimeException($repo->clean($e->getMessage()));
        }
    }
}
