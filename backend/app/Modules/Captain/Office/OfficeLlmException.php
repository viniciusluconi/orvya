<?php

namespace App\Modules\Captain\Office;

use RuntimeException;

/**
 * Falha do motor do Assistente. `kind`: AUTH (a chave da plataforma foi recusada), LIMIT (limite de uso da conta da
 * Anthropic ou excesso de pedidos), UPSTREAM (indisponível, resposta inesperada; vale nova tentativa) ou REQUEST
 * (pedido recusado, sem nova tentativa). A mensagem é para quem cuida da plataforma; `userMessage` é o recado que a pessoa
 * do escritório pode ler, quando há um melhor do que o texto padrão do tipo.
 */
class OfficeLlmException extends RuntimeException
{
    public function __construct(public readonly string $kind, string $message, public readonly ?string $userMessage = null)
    {
        parent::__construct($message);
    }
}
