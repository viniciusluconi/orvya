<?php

return [
    'default' => env('QUEUE_CONNECTION', 'redis'),

    'connections' => [
        'sync' => ['driver' => 'sync'],
        'redis' => [
            'driver' => 'redis',
            'connection' => 'default',
            'queue' => 'orvya',
            // Prazo curto da reserva, renovado a cada 20 s enquanto o job roda (App\Core\Jobs\ReservationHeartbeat):
            // um job cujo worker morreu volta à fila em até 90 s, como o lock renovado do BullMQ, e uma tarefa longa
            // não é entregue de novo enquanto executa. Deve ser igual a ReservationHeartbeat::LEASE.
            'retry_after' => 90,
            'block_for' => 5,
            'after_commit' => false,
        ],
    ],

    'batching' => ['database' => 'owner', 'table' => 'job_batches'],

    'failed' => ['driver' => 'null'],
];
