<?php

namespace Tests\Feature\Reviews;

use App\Models\ModuleReview;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Reviews\Review\ReviewAgent;

/**
 * Agente com as respostas da OpenAI roteirizadas (cada item: chamadas de função, texto, parada por tamanho ou uma
 * exceção), no formato que a Responses API devolve. Guarda a entrada e os parâmetros de cada chamada.
 */
class ScriptedOpenAiAgent extends ReviewAgent
{
    /** @var list<array{tools?: list<array{name: string, input: array<string, mixed>}>, text?: string, incomplete?: string, throw?: \Throwable}> */
    public array $script = [];

    public int $calls = 0;

    /** @var list<list<array<string, mixed>>> */
    public array $sent = [];

    /** @var list<array<string, mixed>> */
    public array $params = [];

    protected function callOpenAi(array $input): array
    {
        $this->sent[] = $input;
        $this->params[] = $this->openAiParams($input);
        $step = $this->script[$this->calls] ?? ['text' => 'Pensando…'];
        $this->calls++;
        if (isset($step['throw'])) {
            throw $step['throw'];
        }
        $items = [['type' => 'reasoning', 'id' => "rs_{$this->calls}", 'encrypted_content' => 'cifrado', 'summary' => []]];
        if (($step['text'] ?? '') !== '') {
            $items[] = ['type' => 'message', 'id' => "msg_{$this->calls}", 'role' => 'assistant', 'status' => 'completed', 'content' => [['type' => 'output_text', 'text' => $step['text']]]];
        }
        foreach ($step['tools'] ?? [] as $i => $call) {
            $items[] = ['type' => 'function_call', 'id' => "fc_{$this->calls}_{$i}", 'call_id' => "call_{$this->calls}_{$i}", 'name' => $call['name'], 'arguments' => json_encode($call['input'], JSON_UNESCAPED_UNICODE)];
        }

        return OpenAiService::parse([
            'status' => isset($step['incomplete']) ? 'incomplete' : 'completed',
            'incomplete_details' => isset($step['incomplete']) ? ['reason' => $step['incomplete']] : null,
            'output' => $items,
            'usage' => ['input_tokens' => 150, 'input_tokens_details' => ['cached_tokens' => 50], 'output_tokens' => 10],
        ]);
    }

    public function review(): ModuleReview
    {
        return $this->review;
    }
}
