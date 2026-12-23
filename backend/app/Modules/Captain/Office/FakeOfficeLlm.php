<?php

namespace App\Modules\Captain\Office;

use App\Modules\Captain\Tools\ToolApprovalRequired;

/**
 * Motor falso dos testes: nenhum teste chama a API paga. `$script` é a lista de respostas, uma por chamada; cada uma
 * pode pedir ferramentas (`tools` = [[nome, entrada]], executadas antes do texto) ou falhar (`throw` = [kind, mensagem];
 * com `tools`, depois delas, com o gasto e a conversa até ali, como o motor de verdade).
 * Com `$onEvent`, avisa cada ferramenta e manda o texto em trechos (palavra a palavra), como o streaming de verdade.
 *
 * Uma ferramenta que pede confirmação ({@see ToolApprovalRequired}) pausa aqui como no motor de verdade: a resposta
 * volta com `paused`, o `transcript`, os `results` e os `pending`.
 *
 * As tarefas curtas do Leve ({@see OfficeRouter}) não consomem o `$script` nem entram em `$calls`: a checagem da rota
 * responde `$route` (PADRAO ou FORTE) e o título responde `$title` (vazio mantém o título da conversa). Ficam em
 * `$lightCalls`.
 */
class FakeOfficeLlm implements OfficeLlm
{
    /** @var list<array{text?: string, tools?: list<array{0: string, 1: array<string, mixed>}>, throw?: array{0: string, 1: string}}> */
    public array $script = [];

    /** @var list<array<string, mixed>> */
    public array $calls = [];

    /** @var list<array{name: string, input: array<string, mixed>, result: mixed}> */
    public array $toolResults = [];

    public bool $validKey = true;

    /** @var list<string>|null identificadores que a busca de modelos devolve; nulo: a busca falha */
    public ?array $models = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2'];

    /** Resposta da checagem da rota: PADRAO ou FORTE. */
    public string $route = 'PADRAO';

    /** Título que o Leve dá às conversas novas; vazio mantém o do começo da pergunta. */
    public string $title = '';

    /** @var list<array{kind: string, model: string, effort: ?string, content: string}> */
    public array $lightCalls = [];

    public function models(string $key): array
    {
        if ($this->models === null) {
            throw new OfficeLlmException('UPSTREAM', 'A Anthropic não devolveu os modelos agora.');
        }

        return array_map(static fn (string $id) => ['id' => $id, 'name' => $id], $this->models);
    }

    public function run(string $apiKey, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null, ?string $effort = null): array
    {
        foreach (['route' => OfficeRouter::ROUTE_SYSTEM, 'title' => OfficeRouter::TITLE_SYSTEM] as $kind => $prefix) {
            if (str_starts_with($system, $prefix)) {
                $this->lightCalls[] = ['kind' => $kind, 'model' => $model, 'effort' => $effort, 'content' => (string) ($messages[0]['content'] ?? '')];

                return ['text' => $kind === 'route' ? $this->route : $this->title, 'tools' => [], 'inputTokens' => 200, 'outputTokens' => 5];
            }
        }
        $this->calls[] = ['apiKey' => $apiKey, 'model' => $model, 'effort' => $effort, 'system' => $system, 'messages' => $messages, 'tools' => array_column($tools, 'name'), 'descriptions' => array_column($tools, 'description', 'name'), 'maxTokens' => $maxTokens];
        $step = array_shift($this->script) ?? ['text' => 'ok'];
        if (isset($step['throw']) && ! isset($step['tools'])) {
            throw new OfficeLlmException($step['throw'][0], $step['throw'][1]);
        }
        $used = [];
        $results = [];
        $pending = [];
        $assistantContent = [];
        foreach ($step['tools'] ?? [] as $index => [$name, $input]) {
            $used[] = $name;
            if ($onEvent !== null && $onEvent('tool', ['name' => $name]) === false) {
                return ['text' => '', 'tools' => $used, 'inputTokens' => 100, 'outputTokens' => 0, 'stopped' => true];
            }
            $callId = 'fake_call_'.count($this->calls).'_'.$index;
            $assistantContent[] = ['type' => 'tool_use', 'id' => $callId, 'name' => $name, 'input' => $input];
            try {
                $result = $execute ? $execute($name, $input) : null;
            } catch (ToolApprovalRequired $needsApproval) {
                $pending[] = ['id' => $callId, 'name' => $name, 'input' => $input, 'summary' => $needsApproval->summary, 'detail' => $needsApproval->detail];

                continue;
            }
            $this->toolResults[] = ['name' => $name, 'input' => $input, 'result' => $result];
            $results[] = ['type' => 'tool_result', 'tool_use_id' => $callId, 'content' => is_string($result) ? $result : (string) json_encode($result, JSON_UNESCAPED_UNICODE)];
        }
        if (isset($step['throw'])) {
            $e = new OfficeLlmException($step['throw'][0], $step['throw'][1]);
            $e->usage = ['inputTokens' => 100, 'outputTokens' => 20];
            $e->transcript = [...$messages, ['role' => 'assistant', 'content' => $assistantContent], ['role' => 'user', 'content' => $results]];
            throw $e;
        }
        if ($pending !== []) {
            return [
                'text' => '', 'tools' => $used, 'inputTokens' => 100, 'outputTokens' => 20,
                'paused' => true,
                'transcript' => [...$messages, ['role' => 'assistant', 'content' => $assistantContent]],
                'results' => $results, 'pending' => $pending,
            ];
        }
        $text = $step['text'] ?? '';
        if ($onEvent !== null) {
            $sent = '';
            foreach (preg_split('/(?<=\s)/u', $text) ?: [] as $chunk) {
                if ($chunk === '') {
                    continue;
                }
                $sent .= $chunk;
                if ($onEvent('text', ['text' => $chunk]) === false) {
                    return ['text' => $sent, 'tools' => $used, 'inputTokens' => 100, 'outputTokens' => 10, 'stopped' => true];
                }
            }
        }

        return ['text' => $text, 'tools' => $used, 'inputTokens' => 100, 'outputTokens' => 50];
    }

    public function validateKey(string $key): bool
    {
        return $this->validKey;
    }
}
