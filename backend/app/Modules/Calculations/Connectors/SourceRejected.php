<?php

namespace App\Modules\Calculations\Connectors;

use RuntimeException;

/** A fonte recusou a consulta (HTTP 4xx) mesmo com a menor janela. */
final class SourceRejected extends RuntimeException
{
    public function __construct(public readonly string $url)
    {
        parent::__construct("Consulta recusada pela fonte: $url");
    }
}
