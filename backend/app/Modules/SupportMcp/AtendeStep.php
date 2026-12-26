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

    /**
     * A ação que é uma chamada a uma rota do app e não devolve mais nada.
     *
     * @param  array<string, mixed>  $preview
     * @param  array<string, mixed>  $body
     */
    public static function send(AtendeCall $call, array $preview, string $method, string $path, array $body = [], mixed $state = null): self
    {
        return new self($preview, static function () use ($call, $method, $path, $body): array {
            $call->send($method, $path, $body);

            return ['feito' => true];
        }, $state);
    }

    public function fingerprint(): string
    {
        return hash('sha256', (string) json_encode([$this->preview, $this->state], JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR));
    }
}
