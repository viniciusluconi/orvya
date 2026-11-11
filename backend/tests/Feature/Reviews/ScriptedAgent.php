<?php

namespace Tests\Feature\Reviews;

use App\Models\ModuleReview;
use App\Modules\Reviews\Review\ReviewAgent;

/** Agente com respostas do modelo roteirizadas (cada item: lista de chamadas de ferramenta, ou texto). */
class ScriptedAgent extends ReviewAgent
{
    /** @var list<array{tools?: list<array{name: string, input: array<string, mixed>}>, text?: string, stop?: string, before?: callable}> */
    public array $script = [];

    public int $calls = 0;

    /** @var list<list<array<string, mixed>>> */
    public array $sent = [];

    protected function callModel(array $messages): array
    {
        $this->sent[] = $messages;
        $step = $this->script[$this->calls] ?? ['text' => 'Pensando…'];
        $this->calls++;
        if (isset($step['before'])) {
            ($step['before'])($this->review);
        }
        $tools = [];
        foreach ($step['tools'] ?? [] as $i => $call) {
            $tools[] = ['id' => "toolu_{$this->calls}_{$i}", 'name' => $call['name'], 'input' => $call['input']];
        }

        return [
            'content' => [['type' => 'text', 'text' => $step['text'] ?? '']],
            'stop' => $step['stop'] ?? ($tools ? 'tool_use' : 'end_turn'),
            'tools' => $tools,
            'text' => $step['text'] ?? '',
            'usage' => ['input' => 100, 'output' => 10, 'cacheRead' => 50, 'cacheWrite' => 5],
        ];
    }

    public function review(): ModuleReview
    {
        return $this->review;
    }
}
