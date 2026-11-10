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
            // Espera do BLPOP: tem de vencer antes do `read_timeout` (5 s) da conexão `default`, com folga. Com os
            // dois em 5 s, o phpredis desistia da leitura ("read error on connection") e o worker parava por conexão
            // perdida. Um job novo não espera por isso: o BLPOP volta assim que algo entra na fila.
            'block_for' => 3,
            'after_commit' => false,
        ],
    ],

    'batching' => ['database' => 'owner', 'table' => 'job_batches'],

    'failed' => ['driver' => 'null'],
];
