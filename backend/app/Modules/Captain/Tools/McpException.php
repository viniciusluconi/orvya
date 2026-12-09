<?php

namespace App\Modules\Captain\Tools;

use RuntimeException;

/** Falha ao falar com um servidor MCP. `credentials` marca a recusa do token, que muda a situação do servidor. */
class McpException extends RuntimeException
{
    public function __construct(string $message, public readonly bool $credentials = false)
    {
        parent::__construct($message);
    }
}
