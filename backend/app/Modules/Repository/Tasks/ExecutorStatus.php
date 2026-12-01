<?php

namespace App\Modules\Repository\Tasks;

use Illuminate\Support\Facades\Cache;

/**
 * Sinal de vida do executor do repositório (serviço reviewer): gravado a cada volta do laço, com a situação do
 * repositório e a tarefa em andamento (que roda em processo próprio, sem parar o laço). O painel usa para dizer se as
 * operações de Git podem rodar e com o que o executor está ocupado.
 */
class ExecutorStatus
{
    public const KEY = 'repository:executor';

    public const TTL_SECONDS = 45;

    /** @param  array{workspace: array{isRepo: bool, branch: ?string, problem: ?string}, task?: array{id: string, kind: string, startedAt: string}|null}  $state */
    public function beat(array $state): void
    {
        Cache::put(self::KEY, $state + ['at' => now()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'pid' => getmypid()], self::TTL_SECONDS);
    }

    public function clear(): void
    {
        Cache::forget(self::KEY);
    }

    /** @return array{available: bool, checkedAt: ?string, workspace: array{isRepo: bool, branch: ?string, problem: ?string}|null, task: array{id: string, kind: string, startedAt: string}|null} */
    public function get(): array
    {
        $s = Cache::get(self::KEY);
        if (! is_array($s)) {
            return ['available' => false, 'checkedAt' => null, 'workspace' => null, 'task' => null];
        }

        return [
            'available' => true,
            'checkedAt' => $s['at'] ?? null,
            'workspace' => $s['workspace'] ?? null,
            'task' => is_array($s['task'] ?? null) ? $s['task'] : null,
        ];
    }
}
