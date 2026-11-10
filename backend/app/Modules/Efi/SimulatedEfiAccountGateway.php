<?php

namespace App\Modules\Efi;

use Closure;
use Illuminate\Support\Carbon;

/** Conta simulada (DECISOES D-08): saldo = boletos recebidos no espelho; sem Pix avulsos. */
class SimulatedEfiAccountGateway implements EfiAccountGateway
{
    public bool $simulated = true;

    /** @param Closure(): (int|float) $receivedTotal */
    public function __construct(private Closure $receivedTotal) {}

    public function balance(): array
    {
        return ['available' => ($this->receivedTotal)(), 'blocked' => 0];
    }

    public function received(Carbon $inicio, Carbon $fim): array
    {
        return [];
    }

    public function sent(Carbon $inicio, Carbon $fim): array
    {
        return [];
    }

    public function probe(): array
    {
        return array_map(static fn (array $p) => $p + ['ok' => true, 'message' => null], EfiPixClient::EFI_PIX_PROBES);
    }
}
