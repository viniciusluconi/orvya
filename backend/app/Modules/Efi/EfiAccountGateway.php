<?php

namespace App\Modules\Efi;

use Illuminate\Support\Carbon;

/**
 * Conta Efí pela API Pix (mTLS): saldo e movimentações Pix, no formato das linhas do extrato do Orvya.
 *
 * - StatementLineInput (linha como vem do provedor, antes de gravar em ProviderStatementLine): source (PIX_IN | PIX_OUT |
 *   REFUND_IN | REFUND_OUT | FEE | OTHER), externalId, direction (IN | OUT), amount, occurredAt (Carbon), status,
 *   counterpartName, counterpartDocMasked, counterpartBank, description, txid, endToEndId, raw
 * - AccountBalance: available, blocked (bloqueios cautelares/judiciais, quando a Efí informa)
 * - ProbeResult: scope, label, ok, message
 */
interface EfiAccountGateway
{
    public bool $simulated { get; }

    /** @return array{available: int|float, blocked: int|float|null} */
    public function balance(): array;

    /**
     * Pix recebidos (e as devoluções feitas a partir deles) entre `inicio` e `fim`.
     *
     * @return list<array<string, mixed>>
     */
    public function received(Carbon $inicio, Carbon $fim): array;

    /**
     * Pix enviados pela conta entre `inicio` e `fim`.
     *
     * @return list<array<string, mixed>>
     */
    public function sent(Carbon $inicio, Carbon $fim): array;

    /** @return list<array{scope: string, label: string, ok: bool, message: ?string}> */
    public function probe(): array;
}
