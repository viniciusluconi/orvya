<?php

namespace App\Modules\SupportMcp;

use Closure;

/**
 * Uma ação que a pessoa precisa confirmar: a prévia que ela lê, o estado em que a prévia foi feita e o que executa. Ao
 * confirmar, a ferramenta roda de novo e monta outra: se a impressão digital mudou, os dados mudaram, e nada é feito.
 */
final readonly class AtendeStep
{
    /**
     * @param  array<string, mixed>  $preview
     * @param  Closure(): array<string, mixed>  $execute
     */
    public function __construct(public array $preview, public Closure $execute, public mixed $state = null) {}

    public function fingerprint(): string
    {
        return hash('sha256', (string) json_encode([$this->preview, $this->state], JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR));
    }
}
