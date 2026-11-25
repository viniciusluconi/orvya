<?php

namespace App\Modules\Reviews\Tasks;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Models\AdminTask;
use App\Models\ModuleReview;
use App\Models\User;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\CodexCli;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Reviews\Git\GitAssistant;
use App\Modules\Reviews\Git\GitHubService;
use App\Modules\Reviews\Git\GitRepository;
use App\Modules\Superadmin\System\ReleaseChangelog;
use App\Modules\Superadmin\System\ReleaseNotesGenerator;
use App\Modules\Superadmin\System\ReleaseService;
use App\Modules\Support\Reference\ProductReference;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Tarefas pedidas por um administrador e executadas pelo executor de revisões, que tem o repositório, o Claude Code e o
 * Codex CLI: estado do repositório, commit, envio ao GitHub e pull do GitHub (sempre por ação explícita), teste do token do GitHub,
 * teste do modo Claude Code, conexão e teste da assinatura do ChatGPT pelo Codex CLI e as notas da troca de versão
 * (release.notes, geradas a partir do histórico do repositório, e release.changelog, que as grava no CHANGELOG.md antes
 * do commit). Uma operação de Git por vez (índice único parcial em "AdminTask"); commit e envio esperam a revisão em
 * andamento terminar.
 */
class AdminTaskService
{
    public const KINDS = ['git.status', 'git.commit', 'git.push', 'git.pull', 'github.test', 'anthropic.test', 'codex.login', 'codex.test', 'release.notes', 'release.changelog', 'assistant.reference'];

    /** Tarefas que alteram o repositório. */
    public const WRITES = ['git.commit', 'git.push', 'git.pull'];

    public function __construct(
        protected ExecutorStatus $executor,
        protected AuditService $audit,
        protected RateLimitService $rate,
        protected SettingsService $settings,
        protected GitHubService $github,
        protected AnthropicService $ai,
        protected ?OpenAiService $openai = null,
    ) {
        $this->openai ??= app(OpenAiService::class);
    }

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
            throw Errors::conflict('EXECUTOR_OFFLINE', 'O executor de revisões não está em execução. Suba o serviço reviewer (perfil review do Docker Compose).');
        }
        if (str_starts_with($kind, 'codex.') && ! ($executor['codexCli'] ?? null)) {
            throw Errors::rule('CODEX_UNAVAILABLE', 'O executor de revisões não tem o Codex CLI instalado. Reconstrua o serviço reviewer (docker compose --profile review build reviewer).');
        }
        if ($kind === 'codex.test' && ! $this->openai->codexConnected()) {
            throw Errors::rule('CODEX_NOT_CONNECTED', CodexCli::NOT_CONNECTED);
        }
        if ($kind === 'codex.login' && AdminTask::admin()->where('kind', 'codex.login')->whereIn('status', ['QUEUED', 'RUNNING'])->exists()) {
            throw Errors::conflict('CODEX_LOGIN_ACTIVE', 'Já há uma conexão com o ChatGPT em andamento. Conclua no navegador ou cancele antes de começar outra.');
        }
        if (in_array($kind, self::WRITES, true) && ModuleReview::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->exists()) {
            throw Errors::conflict('REVIEW_ACTIVE', 'Há uma revisão por IA na fila ou em andamento. Aguarde terminar para commitar, enviar ou trazer do GitHub.');
        }
        if (in_array($kind, ['release.notes', 'assistant.reference'], true) && ! $this->ai->usable()) {
            throw Errors::rule('ANTHROPIC_UNAVAILABLE', 'Configure e ligue a integração com a Anthropic em Integrações para gerar os textos.');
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
            $this->audit->log(['action' => $kind.'.request', 'entity' => 'AdminTask', 'entityId' => $task->id, 'tenantId' => null, 'after' => array_intersect_key($input, ['message' => 1, 'useAi' => 1])]);
        }

        return $this->present($task);
    }

    /** Tarefas que o executor não atendeu (fora do ar desde o pedido) deixam de bloquear novas operações. */
    public function reapStale(): int
    {
        return AdminTask::admin()->where('status', 'QUEUED')->where('createdAt', '<', now()->subMinutes(30))
            ->update(['status' => 'FAILED', 'error' => 'O executor de revisões não atendeu a operação em 30 minutos.', 'finishedAt' => now()]);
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
            'git.commit' => $this->afterWrite($task, (new GitAssistant($repo, $this->ai))->commit($author, isset($input['message']) ? (string) $input['message'] : null, (bool) ($input['useAi'] ?? false)), $repo),
            'git.push' => $this->afterWrite($task, (new GitAssistant($repo, $this->ai))->sync($author), $repo),
            'git.pull' => $this->afterWrite($task, (new GitAssistant($repo, $this->ai))->pull($author), $repo),
            'github.test' => $this->testGitHub($repo),
            'anthropic.test' => $this->testClaudeCode(),
            'codex.login' => $this->codexLogin($task),
            'codex.test' => $this->testCodex(),
            'release.notes' => $this->releaseNotes($repo, $input),
            'release.changelog' => $this->saveReleaseNotes($task, $repo, $input),
            'assistant.reference' => $this->assistantReference($repo, $input),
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
        $this->audit->log(['action' => $task->kind, 'entity' => 'AdminTask', 'entityId' => $task->id, 'tenantId' => null, 'after' => array_intersect_key($result, ['commits' => 1, 'merged' => 1, 'pushed' => 1, 'resolved' => 1, 'message' => 1])]);
        try {
            $this->refreshStatus($repo);
        } catch (Throwable) {
            // O resultado da operação vale mesmo se a releitura do estado falhar.
        }

        return $result;
    }

    /**
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    protected function releaseNotes(GitRepository $repo, array $input): array
    {
        $releases = app(ReleaseService::class);
        $text = (new ReleaseNotesGenerator($this->ai, $repo->path(), $releases->lastSuccessAt()))->generate([
            'version' => $input['version'] ?? null,
            'current' => $releases->currentVersion(),
        ]);

        return ['text' => $text, 'model' => $this->ai->modelLabel(), 'message' => 'Notas da versão geradas. Revise e salve antes do commit.'];
    }

    /**
     * Grava as notas da próxima versão no CHANGELOG.md da instalação (Super Admin › Alterar versão), antes do commit, do
     * envio e da publicação, e as guarda para o pedido de troca. A entrada salva antes para outra versão ainda não
     * publicada sai do arquivo.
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

        return ['version' => $version, 'notes' => $notes, 'message' => "Notas da versão {$version} salvas no CHANGELOG.md. Agora faça o commit e o envio ao GitHub."];
    }

    /**
     * Referência do produto do assistente do Atendimento, gerada do código do repositório (só as áreas que mudaram,
     * ou as pedidas). As páginas ficam no repositório, para revisar e commitar.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    protected function assistantReference(GitRepository $repo, array $input): array
    {
        $areas = array_values(array_filter((array) ($input['areas'] ?? []), 'is_string')) ?: null;
        $done = ProductReference::forRoot($repo->path())->build($this->ai, $areas, (bool) ($input['force'] ?? false));

        return ['areas' => $done, 'message' => $done ? 'Referência do produto atualizada: '.implode(', ', $done).'.' : 'Referência do produto em dia.'];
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

    /**
     * Conexão da assinatura do ChatGPT: `codex login --device-auth` no executor, com o endereço e o código publicados
     * para a tela (CODEX_LOGIN) assim que o Codex os mostra. Concluída, o auth.json vai cifrado para o painel; cancelada
     * pela tela (o estado some ou passa a ser de outra tarefa), o Codex é interrompido.
     *
     * @return array<string, mixed>
     */
    protected function codexLogin(AdminTask $task): array
    {
        $iso = static fn ($at) => $at->utc()->format('Y-m-d\TH:i:s.v\Z');
        $state = function (): ?array {
            $this->settings->invalidate(OpenAiService::CODEX_LOGIN);
            $s = $this->settings->get(OpenAiService::CODEX_LOGIN);

            return is_array($s) ? $s : null;
        };
        $mine = fn (): bool => ($state()['taskId'] ?? null) === $task->id;
        // A tela grava o estado logo depois de pedir a tarefa; se o executor chegou antes, o estado nasce aqui. Depois,
        // estado de outra tarefa, cancelado ou apagado (desconectar) quer dizer que este login foi cancelado.
        $current = $state();
        if (($current['status'] ?? null) === 'canceled' && ($current['taskId'] ?? null) === $task->id) {
            throw new \RuntimeException(CodexCli::LOGIN_CANCELED);
        }
        if (! $current) {
            $this->settings->set(OpenAiService::CODEX_LOGIN, ['taskId' => $task->id, 'status' => 'starting', 'at' => $iso(now())]);
        }
        try {
            $auth = (new CodexCli)->login(
                function (string $url, string $code) use ($task, $iso) {
                    $this->settings->set(OpenAiService::CODEX_LOGIN, ['taskId' => $task->id, 'status' => 'waiting', 'url' => $url, 'code' => $code, 'at' => $iso(now()), 'expiresAt' => $iso(now()->addMinutes(CodexCli::LOGIN_MINUTES))]);
                },
                function () use ($state, $task): bool {
                    $s = $state();

                    return ! $s || ($s['taskId'] ?? null) !== $task->id || ($s['status'] ?? null) === 'canceled';
                },
            );
        } catch (Throwable $e) {
            if ($mine()) {
                $this->settings->set(OpenAiService::CODEX_LOGIN, ['taskId' => $task->id, 'status' => 'failed', 'error' => mb_strimwidth($e->getMessage(), 0, 500, '…'), 'at' => $iso(now())]);
            }
            throw $e;
        }
        $account = $this->openai->saveCodexAuth($auth, $task->requestedById);
        // A cópia do executor já fica pronta para as revisões (a do painel é a que vale).
        $home = CodexCli::home();
        file_put_contents($home.'/auth.json', $auth);
        @chmod($home.'/auth.json', 0600);
        if ($mine()) {
            $this->settings->remove(OpenAiService::CODEX_LOGIN);
        }
        $this->audit->log(['action' => 'integration.connect', 'entity' => 'GlobalSetting', 'entityId' => OpenAiService::SETTING, 'tenantId' => null, 'after' => ['codex' => 'connected', 'account' => $account['email'], 'plan' => $account['plan']]]);
        $who = trim(($account['email'] ? ' como '.$account['email'] : '').($account['plan'] ? ' (plano '.$account['plan'].')' : ''));

        return ['ok' => true, 'account' => $account, 'message' => 'Assinatura do ChatGPT conectada'.($who !== '' ? ' '.$who : '').'. Ligue a integração e teste a conexão.'];
    }

    /** @return array<string, mixed> */
    protected function testCodex(): array
    {
        $at = now()->utc()->format('Y-m-d\TH:i:s.v\Z');
        $model = OpenAiService::DEFAULT_MODEL;
        try {
            $this->openai->cli()->run('Responda apenas com a palavra ok.', 'Teste de conexão.', $model, 'low', timeout: 180);
            $detail = OpenAiService::modelLabel($model).' respondeu pelo Codex CLI com a assinatura do ChatGPT.';
            $this->settings->set(OpenAiService::CODEX_LAST_TEST, ['ok' => true, 'at' => $at, 'detail' => $detail]);

            return ['ok' => true, 'message' => $detail];
        } catch (Throwable $e) {
            $this->settings->set(OpenAiService::CODEX_LAST_TEST, ['ok' => false, 'at' => $at, 'error' => $e->getMessage()]);
            throw $e;
        }
    }

    /** @return array<string, mixed> */
    protected function testClaudeCode(): array
    {
        $at = now()->utc()->format('Y-m-d\TH:i:s.v\Z');
        try {
            $this->ai->cli()->run('Responda apenas com a palavra ok.', 'Teste de conexão.', $this->ai->model(), 'low', timeout: 120);
            $detail = $this->ai->modelLabel().' respondeu pelo Claude Code.';
            $this->settings->set(AnthropicService::LAST_TEST, ['ok' => true, 'at' => $at, 'detail' => $detail, 'mode' => 'claude_code']);

            return ['ok' => true, 'message' => $detail];
        } catch (Throwable $e) {
            $this->settings->set(AnthropicService::LAST_TEST, ['ok' => false, 'at' => $at, 'error' => $e->getMessage(), 'mode' => 'claude_code']);
            throw $e;
        }
    }
}
