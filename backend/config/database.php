<?php

$postgres = fn (string $user, string $password): array => [
    'driver' => 'pgsql',
    'host' => env('DB_HOST', 'postgres'),
    'port' => env('DB_PORT', '5432'),
    'database' => env('DB_DATABASE', 'orvya'),
    'username' => $user,
    'password' => $password,
    'charset' => 'utf8',
    'prefix' => '',
    'prefix_indexes' => true,
    'search_path' => 'public',
    'sslmode' => env('DB_SSLMODE', 'prefer'),
    'timezone' => 'UTC',
];

return [
    // Papéis equivalentes aos do Orvya original:
    // pgsql = orvya_app (sujeito a RLS), admin = orvya_admin (BYPASSRLS), owner = dono do esquema (migrations e RLS).
    'default' => 'pgsql',

    'connections' => [
        'pgsql' => $postgres((string) env('APP_DB_USER', 'orvya_app'), (string) env('APP_DB_PASSWORD', '')),
        'admin' => $postgres((string) env('ADMIN_DB_USER', 'orvya_admin'), (string) env('ADMIN_DB_PASSWORD', '')),
        'owner' => $postgres((string) env('OWNER_DB_USER', 'orvya'), (string) env('OWNER_DB_PASSWORD', '')),
    ],

    'migrations' => [
        'table' => 'laravel_migrations',
        'update_date_on_publish' => true,
    ],

    'redis' => [
        'client' => 'phpredis',
        'options' => [
            'cluster' => 'redis',
            // Prefixo próprio: as chaves não se misturam com as da instalação original.
            'prefix' => env('REDIS_PREFIX', 'orvya_php:'),
            'persistent' => false,
        ],
        'default' => [
            'host' => env('REDIS_HOST', 'redis'),
            'password' => env('REDIS_PASSWORD'),
            'port' => env('REDIS_PORT', '6379'),
            'database' => env('REDIS_DB', '0'),
            'read_timeout' => 5.0,
            'timeout' => 2.0,
        ],
        'cache' => [
            'host' => env('REDIS_HOST', 'redis'),
            'password' => env('REDIS_PASSWORD'),
            'port' => env('REDIS_PORT', '6379'),
            'database' => env('REDIS_CACHE_DB', '1'),
            'read_timeout' => 5.0,
            'timeout' => 2.0,
        ],
        'horizon' => [
            'host' => env('REDIS_HOST', 'redis'),
            'password' => env('REDIS_PASSWORD'),
            'port' => env('REDIS_PORT', '6379'),
            'database' => env('REDIS_DB', '0'),
            'read_timeout' => 60.0,
            'timeout' => 2.0,
        ],
    ],
];
