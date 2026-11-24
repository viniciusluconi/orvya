<?php

namespace App\Modules\Rgps;

use RuntimeException;

/**
 * Falha de uma chamada à API da Fábrica de Cálculos, já classificada:
 * - `input`: dados recusados pelo cálculo (400 ENTRADA_CALCULO_RECUSADA, 413, 422, 503 DADOS_INDISPONIVEIS): não adianta
 *   repetir; as mensagens da Fábrica vão para a pessoa corrigir;
 * - `auth`: chave ausente, recusada ou sem permissão (401, 403): só o Super Admin resolve;
 * - `quota`: cota de requisições esgotada (429), com o `Retry-After`;
 * - `unavailable`: fora do ar, tempo esgotado ou erro do servidor deles (5xx, conexão): vale tentar de novo;
 * - `error`: resposta fora do contrato.
 */
final class FabricaException extends RuntimeException
{
    /** @param list<string> $messages mensagens do envelope da Fábrica */
    public function __construct(
        string $message,
        public readonly string $kind,
        public readonly ?int $status = null,
        public readonly array $messages = [],
        public readonly ?string $errorCode = null,
        public readonly ?int $retryAfter = null,
    ) {
        parent::__construct($message);
    }

    /** Falha passageira: o job tenta de novo com espera crescente. */
    public function retryable(): bool
    {
        return in_array($this->kind, ['quota', 'unavailable'], true);
    }

    /** Texto para a pessoa: a explicação do Orvya e, quando houver, as mensagens da própria Fábrica. */
    public function describe(): string
    {
        $details = array_values(array_filter(array_map(static fn ($m) => trim((string) $m), $this->messages)));

        return $details === [] ? $this->getMessage() : $this->getMessage().' '.implode(' ', array_slice($details, 0, 8));
    }
}
