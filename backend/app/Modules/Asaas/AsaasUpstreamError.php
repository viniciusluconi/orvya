<?php

namespace App\Modules\Asaas;

use App\Core\Errors\AppError;

/**
 * Erro de comunicação com o Asaas (asaas.client.ts: `Object.assign(Errors.upstream(...), { network | ambiguous })`).
 * `network`: a requisição não completou. `ambiguous`: um POST/PUT/DELETE pode ter sido aceito sem resposta conclusiva.
 * Quem emite cobrança consulta por externalReference antes de repetir (doc 06 §A.1.3).
 */
class AsaasUpstreamError extends AppError
{
    public bool $network = false;

    public bool $ambiguous = false;

    /** @param array<string, mixed>|null $details */
    public static function make(string $message, ?array $details = null, bool $network = false, bool $ambiguous = false): self
    {
        $e = new self(502, 'UPSTREAM_ERROR', $message, $details);
        $e->network = $network;
        $e->ambiguous = $ambiguous;

        return $e;
    }
}
