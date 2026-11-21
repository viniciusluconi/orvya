<?php

namespace App\Modules\Reviews\Console;

use App\Models\AdminTask;
use App\Models\ModuleReview;
use App\Modules\Reviews\Ai\ClaudeCodeCli;
use App\Modules\Reviews\Ai\CodexCli;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Reviews\Git\GitRepository;
use App\Modules\Reviews\Review\CheckRunner;
use App\Modules\Reviews\Review\ModuleReviewService;
use App\Modules\Reviews\Tasks\AdminTaskService;
use App\Modules\Reviews\Tasks\ExecutorStatus;
use Illuminate\Console\Command;
use Illuminate\Contracts\Process\InvokedProcess;
use Illuminate\Support\Facades\Process;
use Throwable;

/**
 * Executor de revisões (serviço reviewer do Docker Compose, perfil "review"). Atende a fila no banco: tarefas de Git e
 * testes (uma por vez) e revisões por IA, cada uma num processo próprio (orvya:admin-task-run e orvya:review-run). Assim
 * o laço segue gravando o sinal de vida que o painel mostra, com a tarefa em andamento, mesmo quando um commit
 * organizado pela IA ou uma revisão demora (antes, a tarefa rodava no laço e o painel dava o executor como fora do ar).
 * Não abre porta nem aceita comando externo: só lê as filas "ModuleReview" e "AdminTask", que o painel preenche com as
 * ações dos administradores.
 *
 * A revisão interrompida pelo executor (reinício, nova versão, processo que caiu) não vira erro: volta para a fila e
 * continua de onde parou ({@see ModuleReviewService::requeue()}).
 */
class ReviewsWorkerCommand extends Command
{
    /** Teto de uma tarefa; as chamadas internas têm prazos menores (Git até 3 min, Claude Code até 15 min). */
    public const TASK_MAX_SECONDS = 45 * 60;

    /** Revisão "em andamento" sem processo neste executor e sem sinal de vida há esse tempo: ficou órfã. */
    public const ORPHAN_SECONDS = 300;

    protected $signature = 'orvya:reviews-worker {--once : Uma volta só} {--sleep=2 : Pausa entre as voltas (segundos)}';

    protected $description = 'Executor das revisões por IA e das operações de Git do Super Admin';

    private bool $stopping = false;

    private ?InvokedProcess $child = null;

    private ?string $childReview = null;

    private ?InvokedProcess $taskChild = null;

    /** @var array{id: string, kind: string, startedAt: string, started: int}|null */
    private ?array $task = null;

    public function handle(ModuleReviewService $reviews, AdminTaskService $tasks, ExecutorStatus $status, CheckRunner $checks): int
    {
        set_time_limit(0);
        if (function_exists('pcntl_async_signals')) {
            pcntl_async_signals(true);
            pcntl_signal(SIGTERM, fn () => $this->stopping = true);
            pcntl_signal(SIGINT, fn () => $this->stopping = true);
        }
        $workspace = (string) config('reviews.workspace');
        $this->info("Executor de revisões: repositório em {$workspace}.");
        // Restos de uma execução anterior: sem outro executor vivo, nada "em andamento" tem processo.
        if (! $status->get()['available']) {
            $tasks->abandonRunning();
            foreach (ModuleReview::admin()->where('status', 'RUNNING')->pluck('id') as $id) {
                $reviews->requeue($id, 'O executor de revisões reiniciou durante a revisão.');
            }
        }
        $reviews->reapStale();
        $claude = ClaudeCodeCli::version();
        $codex = CodexCli::version();
        $claudeAt = time();

        while (! $this->stopping) {
            try {
                if (time() - $claudeAt > 600) {
                    $claude = ClaudeCodeCli::version();
                    $codex = CodexCli::version();
                    $claudeAt = time();
                    // Conexão com o ChatGPT removida no painel: a cópia do auth.json no executor também sai.
                    if (! app(OpenAiService::class)->codexConnected()) {
                        CodexCli::forget();
                    }
                }
                $daemon = $checks->daemon();
                $status->beat([
                    'claudeCli' => $claude, 'codexCli' => $codex, 'workspace' => $this->workspaceState($workspace), 'checks' => ['available' => $daemon['available'], 'checkedAt' => $daemon['checkedAt']],
                    'reviewId' => $this->childReview, 'task' => $this->task ? ['id' => $this->task['id'], 'kind' => $this->task['kind'], 'startedAt' => $this->task['startedAt']] : null,
                ]);
                $this->adoptOrphans($reviews);
                $reviews->reapStale();
                $this->watchChild($reviews);
                $this->watchTask($tasks);
                if (! $this->taskChild && ($task = $tasks->claimNext())) {
                    $this->startTask($task);
                }
                if (! $this->child && ($review = $reviews->claimNext())) {
                    $this->startChild($review->id);
                }
            } catch (Throwable $e) {
                report($e);
                $this->error('Falha no laço do executor: '.$e->getMessage());
            }
            if ($this->option('once')) {
                break;
            }
            sleep(max(1, (int) $this->option('sleep')));
        }

        if ($this->taskChild && $this->taskChild->running() && ! $this->option('once')) {
            $this->taskChild->stop(10);
            $tasks->abandon((string) $this->task['id'], 'O executor foi encerrado durante a operação. Confira o estado do repositório e tente de novo.');
            $this->taskChild = null;
            $this->task = null;
        } elseif ($this->taskChild) {
            // --once (ou tarefa já encerrada): watchTask espera o processo e registra o desfecho.
            while ($this->taskChild->running()) {
                usleep(200_000);
            }
            $this->watchTask($tasks);
        }
        if ($this->child && $this->child->running()) {
            if ($this->option('once')) {
                $this->child->wait();
                $this->watchChild($reviews);
            } else {
                $this->child->stop(10);
                $reviews->requeue((string) $this->childReview, 'O executor de revisões foi encerrado durante a revisão (reinício ou nova versão).');
            }
        }
        $status->clear();

        return self::SUCCESS;
    }

    private function startTask(AdminTask $task): void
    {
        $this->line("Tarefa {$task->kind} ({$task->id})…");
        $this->task = ['id' => $task->id, 'kind' => $task->kind, 'startedAt' => now()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'started' => time()];
        // O processo da tarefa imprime o desfecho ("Tarefa <id>: DONE.") no log do executor.
        $this->taskChild = Process::forever()->path(base_path())->start([PHP_BINARY, base_path('artisan'), 'orvya:admin-task-run', $task->id], function (string $type, string $output) {
            $this->getOutput()->write($output);
        });
    }

    private function watchTask(AdminTaskService $tasks): void
    {
        if (! $this->taskChild || ! $this->task) {
            return;
        }
        $id = $this->task['id'];
        if ($this->taskChild->running()) {
            if (time() - $this->task['started'] <= self::TASK_MAX_SECONDS) {
                return;
            }
            // Travou além do teto: interrompe e libera a fila de operações.
            $this->taskChild->stop(10);
            if ($tasks->abandon($id, 'A operação passou de '.intdiv(self::TASK_MAX_SECONDS, 60).' minutos e foi interrompida. Confira o estado do repositório e tente de novo.')) {
                $this->line("Tarefa {$id}: FAILED (tempo esgotado).");
            }
        }
        // Morte por sinal alheio (memória, kill) faz o wait() lançar: a tarefa encerra igual, sem prender o laço.
        try {
            $result = $this->taskChild->wait();
            $detail = 'código '.$result->exitCode();
            $tail = trim(mb_substr($result->errorOutput(), -600));
        } catch (Throwable $e) {
            $detail = 'interrompido';
            $tail = mb_strimwidth($e->getMessage(), 0, 600, '…');
        }
        $this->taskChild = null;
        $this->task = null;
        // O processo terminou sem registrar o desfecho (falha fatal, memória): encerra como falha, sem prender a fila.
        if ($tasks->abandon($id, "O processo da operação terminou inesperadamente ({$detail}).".($tail !== '' ? ' Detalhe: '.$tail : ''))) {
            $this->line("Tarefa {$id}: FAILED (processo encerrado).");
        }
    }

    private function startChild(string $id): void
    {
        $this->line("Revisão {$id}: iniciando.");
        $this->childReview = $id;
        $this->child = Process::forever()->path(base_path())->start([PHP_BINARY, base_path('artisan'), 'orvya:review-run', $id], function (string $type, string $output) {
            $this->getOutput()->write($output);
        });
    }

    private function watchChild(ModuleReviewService $reviews): void
    {
        if (! $this->child || $this->child->running()) {
            return;
        }
        $result = $this->child->wait();
        $id = (string) $this->childReview;
        $this->child = null;
        $this->childReview = null;
        // O processo da revisão terminou sem concluir (falha fatal, memória): volta para a fila e continua, sem esperar o
        // prazo (depois de algumas retomadas, encerra como erro).
        $tail = trim(mb_substr($result->errorOutput(), -600));
        $reviews->requeue($id, 'O processo da revisão terminou inesperadamente (código '.$result->exitCode().').'.($tail !== '' ? ' Detalhe: '.$tail : ''));
        $this->line("Revisão {$id}: processo encerrado.");
    }

    /**
     * Revisão "em andamento" que nenhum processo deste executor atende e sem sinal de vida há minutos (o executor
     * anterior foi substituído antes de o painel dá-lo como fora do ar): volta para a fila e continua.
     */
    private function adoptOrphans(ModuleReviewService $reviews): void
    {
        $limit = now()->subSeconds(self::ORPHAN_SECONDS);
        $ids = ModuleReview::admin()->where('status', 'RUNNING')->whereNull('finishedAt')
            ->where(static fn ($q) => $q->where('heartbeatAt', '<', $limit)->orWhereNull('heartbeatAt'))->pluck('id');
        foreach ($ids as $id) {
            if ($id !== $this->childReview) {
                $reviews->requeue((string) $id, 'A revisão ficou sem processo no executor (reinício ou falha).');
            }
        }
    }

    /** @return array{isRepo: bool, branch: ?string, problem: ?string} */
    private function workspaceState(string $path): array
    {
        try {
            $repo = new GitRepository($path);
            if (! is_dir($path) || ! $repo->isRepo()) {
                return ['isRepo' => false, 'branch' => null, 'problem' => null];
            }

            return ['isRepo' => true, 'branch' => $repo->branch(), 'problem' => $repo->localProblem()];
        } catch (Throwable $e) {
            return ['isRepo' => false, 'branch' => null, 'problem' => mb_strimwidth($e->getMessage(), 0, 200, '…')];
        }
    }
}
