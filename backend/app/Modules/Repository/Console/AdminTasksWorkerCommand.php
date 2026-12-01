<?php

namespace App\Modules\Repository\Console;

use App\Models\AdminTask;
use App\Modules\Repository\Git\GitRepository;
use App\Modules\Repository\Tasks\AdminTaskService;
use App\Modules\Repository\Tasks\ExecutorStatus;
use Illuminate\Console\Command;
use Illuminate\Contracts\Process\InvokedProcess;
use Illuminate\Support\Facades\Process;
use Throwable;

/**
 * Executor do repositório (serviço reviewer do Docker Compose, perfil "review"). Atende a fila de tarefas do Super Admin
 * no banco (Git e notas da versão, uma por vez), cada uma num processo próprio (orvya:admin-task-run). Assim o laço
 * segue gravando o sinal de vida que o painel mostra, com a tarefa em andamento, mesmo quando uma operação demora. Não
 * abre porta nem aceita comando externo: só lê a fila "AdminTask", que o painel preenche com as ações dos administradores.
 */
class AdminTasksWorkerCommand extends Command
{
    /** Teto de uma tarefa; as chamadas internas têm prazos menores (Git até 3 min). */
    public const TASK_MAX_SECONDS = 45 * 60;

    protected $signature = 'orvya:admin-tasks-worker {--once : Uma volta só} {--sleep=2 : Pausa entre as voltas (segundos)}';

    protected $description = 'Executor das operações de Git do Super Admin';

    private bool $stopping = false;

    private ?InvokedProcess $taskChild = null;

    /** @var array{id: string, kind: string, startedAt: string, started: int}|null */
    private ?array $task = null;

    public function handle(AdminTaskService $tasks, ExecutorStatus $status): int
    {
        set_time_limit(0);
        if (function_exists('pcntl_async_signals')) {
            pcntl_async_signals(true);
            pcntl_signal(SIGTERM, fn () => $this->stopping = true);
            pcntl_signal(SIGINT, fn () => $this->stopping = true);
        }
        $workspace = (string) config('repository.workspace');
        $this->info("Executor do repositório: repositório em {$workspace}.");
        // Restos de uma execução anterior: sem outro executor vivo, nada "em andamento" tem processo.
        if (! $status->get()['available']) {
            $tasks->abandonRunning();
        }

        while (! $this->stopping) {
            try {
                $status->beat([
                    'workspace' => $this->workspaceState($workspace),
                    'task' => $this->task ? ['id' => $this->task['id'], 'kind' => $this->task['kind'], 'startedAt' => $this->task['startedAt']] : null,
                ]);
                $this->watchTask($tasks);
                if (! $this->taskChild && ($task = $tasks->claimNext())) {
                    $this->startTask($task);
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
