<?php

namespace App\Modules\Captain\Office;

/**
 * Motor falso dos testes: nenhum teste chama a API paga. `$script` é a lista de respostas, uma por chamada; cada uma
 * pode pedir ferramentas (`tools` = [[nome, entrada]], executadas antes do texto) ou falhar (`throw` = [kind, mensagem]).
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

    public function run(array $credential, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000): array
    {
        $this->calls[] = ['credential' => $credential, 'model' => $model, 'system' => $system, 'messages' => $messages, 'tools' => array_column($tools, 'name')];
        $step = array_shift($this->script) ?? ['text' => 'ok'];
        if (isset($step['throw'])) {
            throw new OfficeLlmException($step['throw'][0], $step['throw'][1]);
        }
        $used = [];
        foreach ($step['tools'] ?? [] as [$name, $input]) {
            $used[] = $name;
            $this->toolResults[] = ['name' => $name, 'input' => $input, 'result' => $execute ? $execute($name, $input) : null];
        }

        return ['text' => $step['text'] ?? '', 'tools' => $used, 'inputTokens' => 100, 'outputTokens' => 50];
    }

    public function validateClaudeKey(string $key): bool
    {
        return $this->validKey;
    }
}
