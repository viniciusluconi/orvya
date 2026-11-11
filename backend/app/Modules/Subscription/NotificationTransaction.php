<?php

namespace App\Modules\Subscription;

use ArrayObject;

/**
 * Entrega de e-mail ligada à transação administrativa corrente (`NotificationTransaction` de lifecycle.service.ts):
 * a mensagem é gravada no mesmo commit e o enfileiramento fica em `afterCommit`, executado por quem abriu a transação.
 */
final class NotificationTransaction
{
    /**
     * @param  ArrayObject<int, callable(): mixed>  $afterCommit
     * @param  string  $idempotencyKey  identidade do evento e seu escopo; cada destinatário/template ganha uma chave própria
     */
    public function __construct(public ArrayObject $afterCommit, public string $idempotencyKey) {}
}
