<?php

namespace App\Modules\Charges;

/** Gateway simulado (DECISOES D-08): aplica eventos de pagamento sem provedor real. */
interface SimulatableGateway
{
    /** @return array{payment: array<string, mixed>} */
    public function simulate(string $id, string $event): array;
}
