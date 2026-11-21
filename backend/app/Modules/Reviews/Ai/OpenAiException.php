<?php

namespace App\Modules\Reviews\Ai;

use Illuminate\Http\Client\Response;
use RuntimeException;

/** Resposta de erro da API da OpenAI, com a situação HTTP e o código do erro (sem a chave). */
class OpenAiException extends RuntimeException
{
    public function __construct(string $message, public ?int $status = null, public ?string $errorCode = null, public ?string $errorType = null)
    {
        parent::__construct($message);
    }

    public static function fromResponse(Response $response): self
    {
        $error = $response->json('error');
        $error = is_array($error) ? $error : [];
        $message = trim((string) ($error['message'] ?? '')) ?: 'HTTP '.$response->status();

        return new self($message, $response->status(), isset($error['code']) ? (string) $error['code'] : null, isset($error['type']) ? (string) $error['type'] : null);
    }

    /** @param  array<string, mixed>  $error  objeto "error" de um evento do streaming ou de uma resposta que falhou */
    public static function fromError(array $error, ?int $status = null): self
    {
        return new self(trim((string) ($error['message'] ?? '')) ?: 'Erro sem detalhes.', $status, isset($error['code']) ? (string) $error['code'] : null, isset($error['type']) ? (string) $error['type'] : null);
    }
}
