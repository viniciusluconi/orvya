<?php

namespace App\Modules\Financial;

/**
 * Valor com que o lançamento entra nos saldos: baixado pelo provedor de cobrança, o que o cliente pagou (com juros, multa
 * ou desconto); nos demais casos, o valor do lançamento. A tarifa não é descontada aqui: ela é um lançamento de saída.
 * A tela repete a regra em `paidValue` (modules/financial/api.ts).
 */
final class EntryValue
{
    /** Situações em que o pagamento registrado pelo provedor segue valendo; estornada ou cancelada, vale o lançamento. */
    public const PAID_STATUSES = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'];

    /** Expressão para somar ou ler o valor em consultas a "FinancialEntry". */
    public static function sql(): string
    {
        return 'CASE WHEN "settled" AND "chargePaidValue" > 0 AND "chargeStatus" IN (\''.implode("', '", self::PAID_STATUSES).'\') THEN "chargePaidValue" ELSE "value" END';
    }
}
