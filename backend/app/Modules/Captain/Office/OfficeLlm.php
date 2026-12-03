<?php

namespace App\Modules\Captain\Office;

/**
 * Motor do Captain nos escritórios, nos três modos da conta de IA:
 *
 * - CAPTAIN: Claude pela Messages API com a chave da plataforma (a IA do Orvya, cobrada por ação);
 * - CLAUDE: Claude pela Messages API com a chave de API do escritório;
 * - CHATGPT: a API Responses do plano ChatGPT do usuário, com o token do Sign in with ChatGPT.
 *
 * O Orvya conduz o ciclo de ferramentas nos três: o modelo pede a ferramenta, o servidor executa sob o RLS do
 * escritório e as permissões de quem pediu, e devolve o resultado.
 */
interface OfficeLlm
{
    /**
     * @param  array{provider: string, apiKey?: string, accessToken?: string, accountId?: string|null}  $credential
     * @param  list<array{role: string, content: string}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @param  (callable(string, array<string, mixed>): mixed)|null  $execute  executa a ferramenta e devolve o resultado (serializado em JSON)
     * @return array{text: string, tools: list<string>, inputTokens: int, outputTokens: int}
     *
     * @throws OfficeLlmException
     */
    public function run(array $credential, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000): array;

    /** Confere a chave de API do Claude (GET /v1/models, como o KeyValidator do Chatwoot). */
    public function validateClaudeKey(string $key): bool;
}
