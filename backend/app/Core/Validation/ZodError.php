<?php

namespace App\Core\Validation;

use RuntimeException;

class ZodError extends RuntimeException
{
    /** @param list<array<string, mixed>> $issues */
    public function __construct(public readonly array $issues)
    {
        parent::__construct('Falha de validação');
    }

    /** @return list<array{path: string, message: string}> */
    public function fieldErrors(): array
    {
        return array_map(static fn ($i) => ['path' => implode('.', $i['path']), 'message' => $i['message']], $this->issues);
    }
}
