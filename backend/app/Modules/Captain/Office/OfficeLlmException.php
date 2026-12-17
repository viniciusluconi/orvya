<?php

namespace App\Modules\Captain\Office;

use RuntimeException;

/**
 * Falha do motor do Assistente. `kind`: AUTH (a chave da plataforma foi recusada), LIMIT (limite de uso da conta da
 * Anthropic ou excesso de pedidos), UPSTREAM (indisponível, resposta inesperada; vale nova tentativa) ou REQUEST
 * (pedido recusado, sem nova tentativa).
 */
class OfficeLlmException extends RuntimeException
{
    public function __construct(public readonly string $kind, string $message)
    {
        parent::__construct($message);
    }
}
