<?php

namespace App\Modules\Captain\Knowledge;

use RuntimeException;

/**
 * Falha ao gerar os embeddings da base de conhecimento. `kind`: UPSTREAM (o serviço não respondeu ou respondeu
 * errado; vale nova tentativa) ou REQUEST (o pedido é inválido, por exemplo texto vazio; não vale tentar de novo).
 */
class EmbeddingException extends RuntimeException
{
    public function __construct(public readonly string $kind, string $message)
    {
        parent::__construct($message);
    }
}
