<?php

namespace App\Modules\Captain\Office;

use RuntimeException;

/**
 * Falha do provedor de IA do escritório. `kind`: AUTH (chave inválida, token expirado ou revogado: reconectar),
 * LIMIT (limite do plano ChatGPT, da conta da Anthropic ou excesso de pedidos), UPSTREAM (indisponível, resposta
 * inesperada; vale nova tentativa) ou REQUEST (pedido recusado, sem nova tentativa).
 */
class OfficeLlmException extends RuntimeException
{
    public function __construct(public readonly string $kind, string $message)
    {
        parent::__construct($message);
    }
}
