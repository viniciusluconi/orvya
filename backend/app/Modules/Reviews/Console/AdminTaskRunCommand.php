<?php

namespace App\Modules\Reviews\Console;

use App\Models\AdminTask;
use App\Modules\Reviews\Tasks\AdminTaskService;
use Illuminate\Console\Command;

/**
 * Roda uma tarefa do Super Admin já reservada pelo executor (processo próprio, iniciado por orvya:reviews-worker):
 * commit, envio, estado do repositório, testes e textos da versão. Num processo à parte, o laço do executor segue
 * gravando o sinal de vida mesmo quando a tarefa demora (o commit organizado pela IA leva minutos).
 */
class AdminTaskRunCommand extends Command
{
    protected $signature = 'orvya:admin-task-run {task : ID da tarefa}';

    protected $description = 'Roda uma tarefa do Super Admin reservada pelo executor de revisões';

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
