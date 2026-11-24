<?php

namespace App\Modules\Marketing;

use RuntimeException;

/**
 * Falha ao falar com o Google (token ou Data Manager API). `retryable`: vale tentar de novo mais tarde (sem resposta,
 * erro do servidor, limite de requisições); senão, a requisição precisa de correção (credencial, acesso, dados). A
 * mensagem é segura para a tela e os registros: nunca leva token, chave nem dados da pessoa.
 */
final class GoogleAdsException extends RuntimeException
{
    public function __construct(string $message, public readonly bool $retryable, public readonly int $httpStatus = 0)
    {
        parent::__construct($message);
    }
}
