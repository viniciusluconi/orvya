<?php

namespace App\Core\Errors;

use RuntimeException;

/** Erro de domínio renderizado no envelope `{ error: { code, message, details, requestId } }`. */
class AppError extends RuntimeException
{
    /** @param array<string, mixed>|null $details */
    public function __construct(
        public readonly int $status,
        public readonly string $errorCode,
        string $message,
        public readonly ?array $details = null,
    ) {
        parent::__construct($message);
    }
}
