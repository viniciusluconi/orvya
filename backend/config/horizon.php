<?php

use Illuminate\Support\Str;

return [
    'name' => env('HORIZON_NAME', 'Orvya'),
    'domain' => env('HORIZON_DOMAIN'),
    'path' => 'horizon',
    'use' => 'horizon',
    'prefix' => env('HORIZON_PREFIX', Str::slug((string) env('APP_NAME', 'orvya'), '_').'_horizon:'),
    'middleware' => [],
    'waits' => ['redis:orvya' => 60],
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
            'balance' => 'false',
            'maxProcesses' => (int) env('HORIZON_PROCESSES', 4),
            'maxTime' => 3600,
            'maxJobs' => 500,
            'memory' => 256,
            'tries' => 0,
            'timeout' => 3500,
            'nice' => 0,
        ],
    ],
    'environments' => [
        'production' => ['orvya' => []],
        'local' => ['orvya' => []],
        'testing' => ['orvya' => []],
    ],
];
