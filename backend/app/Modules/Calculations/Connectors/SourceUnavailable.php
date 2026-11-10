<?php

namespace App\Modules\Calculations\Connectors;

use RuntimeException;

/** Falha de conexão com a fonte oficial, depois de todas as tentativas. */
final class SourceUnavailable extends RuntimeException
{
    public function __construct(public readonly string $url)
    {
        parent::__construct("Fonte indisponível: $url");
    }
}
