<?php

namespace App\Modules\Charges;

/**
 * Detalhes e ações do painel do provedor (Efí): histórico, carnê, baixa manual, anotação e reenvio por e-mail.
 *
 * - ProviderCustomerInfo (cliente como o provedor o registrou): name, document, email, phone, address
 * - ProviderHistoryEntry: at, message
 * - ProviderChargeItem: name, value (unitário, em reais), amount
 * - ProviderChargeDetail: payment, customer, history, items, links { view, pdf }, carnet { id, parcel, parcels }|null, createdAt
 * - ProviderCarnetDetail: id, status (up_to_date, active, unpaid, finished, canceled…), value, createdAt, customer, history,
 *   items, links { view, pdf, cover }, parcels (GatewayPayment + links { view, pdf })
 * - ChargeTargetRef (alvo de anotação/reenvio): ['chargeId' => ...] ou ['carnetId' => ...]
 */
interface ChargeDetailsGateway
{
    public function chargeDetail(string $id): ?array;

    public function carnetDetail(string $carnetId): ?array;

    public function settle(string $id): void;

    public function cancelCarnet(string $carnetId): void;

    public function addNote(array $target, string $description): void;

    public function resend(array $target, string $email): void;
}
