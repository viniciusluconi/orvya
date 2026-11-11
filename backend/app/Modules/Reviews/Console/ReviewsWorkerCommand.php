<?php

namespace App\Modules\Reviews\Console;

use App\Models\ModuleReview;
use App\Modules\Reviews\Ai\ClaudeCodeCli;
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
 * testes (uma por vez, no próprio laço) e revisões por IA (cada uma num processo próprio, para as tarefas não
 * esperarem horas). Grava o sinal de vida que o painel mostra. Não abre porta nem aceita comando externo: só lê as
 * filas "ModuleReview" e "AdminTask", que o painel preenche com as ações dos administradores.
 */
class ReviewsWorkerCommand extends Command
{
    protected $signature = 'orvya:reviews-worker {--once : Uma volta só} {--sleep=2 : Pausa entre as voltas (segundos)}';

    protected $description = 'Executor das revisões por IA e das operações de Git do Super Admin';

    private bool $stopping = false;

    private ?InvokedProcess $child = null;

    private ?string $childReview = null;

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
                $reviews->abandon($id, 'O executor de revisões reiniciou durante a revisão. As alterações feitas até ali continuam no código local, com os originais guardados.');
            }
        }
        $reviews->reapStale();
        $claude = ClaudeCodeCli::version();
        $claudeAt = time();

        while (! $this->stopping) {
            try {
                if (time() - $claudeAt > 600) {
                    $claude = ClaudeCodeCli::version();
                    $claudeAt = time();
                }
                $daemon = $checks->daemon();
                $status->beat(['claudeCli' => $claude, 'workspace' => $this->workspaceState($workspace), 'checks' => ['available' => $daemon['available'], 'checkedAt' => $daemon['checkedAt']], 'reviewId' => $this->childReview]);
                $reviews->reapStale();
                $this->watchChild($reviews);
                if ($task = $tasks->claimNext()) {
                    $this->line("Tarefa {$task->kind} ({$task->id})…");
                    $done = $tasks->run($task);
                    $this->line("Tarefa {$task->id}: {$done->status}.");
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

        if ($this->child && $this->child->running()) {
            if ($this->option('once')) {
                $this->child->wait();
                $this->watchChild($reviews);
            } else {
                $this->child->stop(10);
                $reviews->abandon((string) $this->childReview, 'O executor de revisões foi encerrado durante a revisão. As alterações feitas até ali continuam no código local, com os originais guardados.');
            }
        }
        $status->clear();

        return self::SUCCESS;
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
        // O processo da revisão terminou sem concluir (falha fatal, memória): encerra como erro, sem esperar o prazo.
        $tail = trim(mb_substr($result->errorOutput(), -600));
        $reviews->abandon($id, 'O processo da revisão terminou inesperadamente (código '.$result->exitCode().').'.($tail !== '' ? ' Detalhe: '.$tail : ''));
        $this->line("Revisão {$id}: processo encerrado.");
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
