<?php

namespace App\Modules\Repository\Console;

use App\Models\AdminTask;
use App\Modules\Repository\Tasks\AdminTaskService;
use Illuminate\Console\Command;

/**
 * Roda uma tarefa do Super Admin já reservada pelo executor (processo próprio, iniciado por orvya:admin-tasks-worker):
 * commit, envio, estado do repositório, teste do token e notas da versão. Num processo à parte, o laço do executor segue
 * gravando o sinal de vida mesmo quando a tarefa demora (um envio grande ou uma rede lenta).
 */
class AdminTaskRunCommand extends Command
{
    protected $signature = 'orvya:admin-task-run {task : ID da tarefa}';

    protected $description = 'Roda uma tarefa do Super Admin reservada pelo executor do repositório';

    protected $hidden = true;

    public function handle(AdminTaskService $tasks): int
    {
        set_time_limit(0);
        $task = AdminTask::admin()->find((string) $this->argument('task'));
        if (! $task || $task->status !== 'RUNNING' || $task->finishedAt) {
            $this->error('Tarefa inexistente, ainda na fila ou já encerrada.');

            return self::FAILURE;
        }
        $done = $tasks->run($task);
        $this->line("Tarefa {$done->id}: {$done->status}.");

        return self::SUCCESS;
    }
}
