<?php

namespace App\Modules\Efi;

use App\Core\Errors\AppError;

/**
 * Erro da Efí com as marcas que o original anexa ao erro (`Object.assign(err, { network, ambiguous })`):
 * `network` = a chamada não completou; `ambiguous` = uma escrita pode ter sido aplicada e exige consulta, nunca novo POST.
 */
class EfiUpstreamError extends AppError
{
    public bool $network = false;

    public bool $ambiguous = false;

    /** @param array<string, mixed>|null $details */
    public static function upstream(string $message, ?array $details = null, bool $network = false, bool $ambiguous = false): self
    {
        $e = new self(502, 'UPSTREAM_ERROR', $message, $details);
        $e->network = $network;
        $e->ambiguous = $ambiguous;

        return $e;
    }
}
