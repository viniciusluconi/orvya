<?php

namespace Tests\Feature\Reviews;

use App\Modules\Reviews\Ai\CodexCli;
use Closure;

/** Sessão do Codex CLI simulada pelo teste (o processo e o servidor MCP não rodam). */
class ScriptedCodexCli extends CodexCli
{
    public ?Closure $script = null;

    public function session(string $system, string $prompt, string $model, string $effort, array $mcpServers, int $toolTimeout, callable $onEvent, callable $tick, callable $onResult): array
    {
        return ($this->script)($system, $prompt, $model, $effort, $mcpServers, $toolTimeout, $onEvent, $tick, $onResult);
    }
}
