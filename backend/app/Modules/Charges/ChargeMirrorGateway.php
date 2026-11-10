<?php

namespace App\Modules\Charges;

/** Listagem por data de criação e vínculo de referência (Efí): base do espelho local das cobranças. */
interface ChargeMirrorGateway
{
    /** @return list<array<string, mixed>> cobranças (GatewayPayment) criadas em [begin, end] */
    public function listCreated(string $begin, string $end): array;

    public function linkReference(string $id, string $ref): void;
}
