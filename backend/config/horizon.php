<?php

use Illuminate\Support\Str;

return [
    'name' => env('HORIZON_NAME', 'Orvya'),
    'domain' => env('HORIZON_DOMAIN'),
    'path' => 'horizon',
    'use' => 'horizon',
    'prefix' => env('HORIZON_PREFIX', Str::slug((string) env('APP_NAME', 'orvya'), '_').'_horizon:'),
    'middleware' => [],
    'waits' => ['redis:orvya' => 60, 'redis:orvya-support' => 30, 'redis:orvya-long' => 900, 'redis:orvya-ai' => 120],
    'trim' => [
        'recent' => 60,
        'pending' => 60,
        'completed' => 60,
        'recent_failed' => 10080,
        'failed' => 10080,
        'monitored' => 10080,
    ],
    'silenced' => [],
    'metrics' => ['trim_snapshots' => ['job' => 24, 'queue' => 24]],
    'fast_termination' => false,
    'memory_limit' => 128,
    'defaults' => [
        'orvya' => [
            'connection' => 'redis',
            'queue' => ['orvya'],
            'balance' => false,
            // Pool fixo, como os workers do original. Com `balance` desligado o AutoScaler ainda dimensiona o pool
            // pelo tamanho da fila entre minProcesses e maxProcesses: crescia na rajada de crons do minuto e voltava
            // a 1 mandando SIGTERM aos workers mais antigos, mesmo com job em execução (o tick de índices aborta a
            // rodada no SIGTERM). Com mínimo = máximo, o supervisor só termina workers ao encerrar o Horizon.
            'minProcesses' => (int) env('HORIZON_PROCESSES', 4),
            'maxProcesses' => (int) env('HORIZON_PROCESSES', 4),
            'maxTime' => 3600,
            'maxJobs' => 500,
            'memory' => 256,
            'tries' => 0,
            'timeout' => 3500,
            'nice' => 0,
        ],
        // Respostas do assistente do Atendimento (job de até 120 s): fila própria para não atrasar e-mails e crons.
        'support' => [
            'connection' => 'redis',
            'queue' => ['orvya-support'],
            'balance' => false,
            'minProcesses' => (int) env('HORIZON_SUPPORT_PROCESSES', 2),
            'maxProcesses' => (int) env('HORIZON_SUPPORT_PROCESSES', 2),
            'maxTime' => 3600,
            'maxJobs' => 500,
            'memory' => 256,
            'tries' => 0,
            'timeout' => 150,
            'nice' => 0,
        ],
        // Jobs longos (JobsService::LONG): rotinas que esperam o engine por até 30 min e processamentos em lote. Na fila
        // principal, quatro deles ao mesmo tempo ocupavam todo o pool e seguravam e-mails, webhooks e os crons de minuto.
        'long' => [
            'connection' => 'redis',
            'queue' => ['orvya-long'],
            'balance' => false,
            'minProcesses' => (int) env('HORIZON_LONG_PROCESSES', 2),
            'maxProcesses' => (int) env('HORIZON_LONG_PROCESSES', 2),
            'maxTime' => 3600,
            'maxJobs' => 500,
            'memory' => 256,
            'tries' => 0,
            'timeout' => 3500,
            'nice' => 0,
        ],
        // Análise com IA dos escritórios (JobsService::AI_QUEUE, job de até 300 s; minuta e revisão de peça, até 840 s):
        // fila própria para a espera do modelo não segurar e-mails, crons nem as rotinas longas.
        'ai' => [
            'connection' => 'redis',
            'queue' => ['orvya-ai'],
            'balance' => false,
            'minProcesses' => (int) env('HORIZON_AI_PROCESSES', 2),
            'maxProcesses' => (int) env('HORIZON_AI_PROCESSES', 2),
            'maxTime' => 3600,
            'maxJobs' => 500,
            'memory' => 256,
            'tries' => 0,
            'timeout' => 900,
            'nice' => 0,
        ],
    ],
    'environments' => [
        'production' => ['orvya' => [], 'support' => [], 'long' => [], 'ai' => []],
        'local' => ['orvya' => [], 'support' => [], 'long' => [], 'ai' => []],
        'testing' => ['orvya' => [], 'support' => [], 'long' => [], 'ai' => []],
    ],
];
