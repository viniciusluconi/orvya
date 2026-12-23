<?php

namespace App\Modules\Captain\Office;

use App\Modules\Captain\Tools\ToolApprovalRequired;

/**
 * Motor do Assistente: o Claude pela Messages API da Anthropic, com a chave de API única da plataforma
 * (Super Admin › Assistente › Configurações).
 *
 * O Orvya conduz o ciclo de ferramentas: o modelo pede a ferramenta, o servidor executa sob o RLS do escritório e as
 * permissões de quem pediu, e devolve o resultado.
 */
interface OfficeLlm
{
    /**
     * @param  list<array{role: string, content: string, attachments?: list<array{name: string, mime: string, data: string}>}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @param  (callable(string, array<string, mixed>): mixed)|null  $execute  executa a ferramenta e devolve o resultado (serializado em JSON)
     * @param  (callable(string, array<string, mixed>): (bool|null))|null  $onEvent  resposta em tempo real: `text` ({text}) a cada
     *                                                                               trecho e `tool` ({name}) quando o modelo começa a pedir uma ferramenta; `tool_input`
     *                                                                               ({id, name, json}) enquanto escreve um pedido longo e `found` ({name, input, result}) com o que uma
     *                                                                               pesquisa ou leitura na web trouxe; devolver false interrompe
     * @return array{text: string, tools: list<string>, inputTokens: int, outputTokens: int, cacheReadTokens?: int, cacheWriteTokens?: int, cacheWrite1hTokens?: int, stopped?: bool, paused?: bool, transcript?: list<array<string, mixed>>, results?: list<array<string, mixed>>, pending?: list<array<string, mixed>>}
     *
     * Com `$onEvent`, o texto devolvido junta o de todas as voltas do ciclo de ferramentas (o que a pessoa viu chegar);
     * sem ele, só o da última. Interrompida, a resposta volta com o que chegou até ali e `stopped`.
     *
     * Se `$execute` lançar {@see ToolApprovalRequired}, a execução **pausa**: a resposta
     * volta com `paused`, o `transcript` até ali, os `results` das ferramentas que já rodaram nessa volta e os
     * `pending` que esperam a confirmação da pessoa. Para continuar, chame de novo com `$messages` = o `transcript`
     * mais uma mensagem `user` com o resultado de **todos** os pedidos daquela volta (a Messages API exige um
     * resultado por pedido).
     *
     * `$effort` (low…max): quanto o modelo raciocina antes de responder. Nulo = o padrão do modelo.
     *
     * @throws OfficeLlmException
     */
    public function run(string $apiKey, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null, ?string $effort = null): array;

    /** Confere a chave de API da Anthropic (GET /v1/models), para o botão "Testar" do Super Admin. */
    public function validateKey(string $key): bool;

    /**
     * Modelos do Claude que esta conexão oferece agora, sem gastar tokens (o botão "Atualizar modelos" do Super Admin).
     *
     * @return list<array{id: string, name: string}>
     *
     * @throws OfficeLlmException
     */
    public function models(string $key): array;
}
