<?php

namespace App\Modules\Reviews\Tasks;

use Illuminate\Support\Facades\Cache;

/**
 * Sinal de vida do executor de revisões (serviço reviewer): gravado a cada volta do laço, com as versões do Claude Code
 * e do Codex CLI, a situação do repositório e a tarefa em andamento (que roda em processo próprio, sem parar o laço).
 * O painel usa para dizer se as revisões e as operações de Git podem rodar e com o que o executor está ocupado.
 */
class ExecutorStatus
{
    public const KEY = 'reviews:executor';

    public const TTL_SECONDS = 45;

    /** @param  array{claudeCli: ?string, codexCli?: ?string, workspace: array{isRepo: bool, branch: ?string, problem: ?string}, checks: array{available: bool, checkedAt: ?string}, reviewId?: ?string, task?: array{id: string, kind: string, startedAt: string}|null}  $state */
    public function beat(array $state): void
    {
        Cache::put(self::KEY, $state + ['at' => now()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'pid' => getmypid()], self::TTL_SECONDS);
    }

    public function clear(): void
    {
        Cache::forget(self::KEY);
    }

    /**
     * Situação vista pelo executor, inclusive a do contêiner de verificações (que só ele enxerga).
     *
     * @return array{available: bool, claudeCli: ?string, codexCli: ?string, checkedAt: ?string, workspace: array{isRepo: bool, branch: ?string, problem: ?string}|null, checks: array{available: bool, checkedAt: ?string}, task: array{id: string, kind: string, startedAt: string}|null}
     */
    public function get(): array
    {
        $s = Cache::get(self::KEY);
        if (! is_array($s)) {
            return ['available' => false, 'claudeCli' => null, 'codexCli' => null, 'checkedAt' => null, 'workspace' => null, 'checks' => ['available' => false, 'checkedAt' => null], 'task' => null];
        }

        return [
            'available' => true,
            'claudeCli' => $s['claudeCli'] ?? null,
            'codexCli' => $s['codexCli'] ?? null,
            'checkedAt' => $s['at'] ?? null,
            'workspace' => $s['workspace'] ?? null,
            'checks' => ['available' => (bool) ($s['checks']['available'] ?? false), 'checkedAt' => $s['checks']['checkedAt'] ?? null],
            'task' => is_array($s['task'] ?? null) ? $s['task'] : null,
        ];
    }
}
