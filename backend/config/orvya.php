<?php

// Variáveis de ambiente do Orvya. Mesmos nomes da aplicação original, para facilitar a transição de configuração.
return [
    'node_env' => env('APP_ENV', 'local') === 'production' ? 'production' : (env('APP_ENV') === 'testing' ? 'test' : 'development'),
    'app_url' => rtrim((string) env('APP_URL', 'http://localhost:8088'), '/'),
    'website_url' => rtrim((string) env('WEBSITE_URL', 'http://localhost:8089'), '/'),
    'app_version' => env('APP_VERSION', '1.0.2'),
    'git_sha' => env('GIT_SHA', 'dev'),
    'commercial_timezone' => env('COMMERCIAL_TIMEZONE', 'America/Sao_Paulo'),
    'acquisition_cookie_domain' => env('ACQUISITION_COOKIE_DOMAIN'),
    'meta_pixel_id' => env('META_PIXEL_ID'),
    'meta_capi_token' => env('META_CAPI_TOKEN'),
    'meta_graph_version' => env('META_GRAPH_VERSION'),
    'meta_test_event_code' => env('META_TEST_EVENT_CODE'),

    'database_control_dir' => env('DATABASE_CONTROL_DIR'),
    'session_secret' => env('SESSION_SECRET', ''),
    'encryption_key' => env('ENCRYPTION_KEY', ''),
    'encryption_key_previous' => env('ENCRYPTION_KEY_PREVIOUS') ?: null,
    'install_token' => env('INSTALL_TOKEN') ?: null,

    's3' => [
        'endpoint' => env('S3_ENDPOINT', 'http://minio:9000'),
        'region' => env('S3_REGION', 'us-east-1'),
        'bucket' => env('S3_BUCKET', 'orvya-files'),
        'key' => env('S3_ACCESS_KEY', 'orvya'),
        'secret' => env('S3_SECRET_KEY', ''),
    ],

    'smtp' => [
        'host' => env('SMTP_HOST') ?: null,
        'port' => env('SMTP_PORT') ? (int) env('SMTP_PORT') : null,
        'user' => env('SMTP_USER') ?: null,
        'pass' => env('SMTP_PASS') ?: null,
        'from' => env('SMTP_FROM', 'Orvya <nao-responda@orvya.local>'),
    ],

    'asaas' => [
        'api_url' => env('ASAAS_API_URL', 'https://api-sandbox.asaas.com/v3'),
        'api_key' => env('ASAAS_API_KEY') ?: null,
        'simulation_enabled' => filter_var(env('ASAAS_SIMULATION_ENABLED', false), FILTER_VALIDATE_BOOL),
        'webhook_token' => env('ASAAS_WEBHOOK_TOKEN') ?: null,
    ],

    'google' => [
        'client_id' => env('GOOGLE_CLIENT_ID') ?: null,
        'client_secret' => env('GOOGLE_CLIENT_SECRET') ?: null,
        'maps_api_key' => env('GOOGLE_MAPS_API_KEY') ?: null,
    ],

    'ops_agent' => [
        'url' => env('OPS_AGENT_URL', 'http://127.0.0.1:7070'),
        'hmac_secret' => env('OPS_AGENT_HMAC_SECRET') ?: null,
        'hmac_read_secret' => env('OPS_AGENT_HMAC_READ_SECRET') ?: null,
        'httpcheck_allowed_hosts' => env('OPS_HTTPCHECK_ALLOWED_HOSTS', ''),
    ],

    'cli' => [
        'ssh_config' => env('CLI_SSH_CONFIG', '/run/orvya-cli/connection.json'),
        'max_tabs' => (int) env('CLI_MAX_TABS', 8),
        'max_connections' => (int) env('CLI_MAX_CONNECTIONS', 16),
    ],

    'pades' => [
        'url' => env('PADES_URL') ?: null,
        'admin_token' => env('PADES_ADMIN_TOKEN') ?: null,
        'service_token' => env('PADES_SERVICE_TOKEN') ?: null,
    ],

    'court_browser_url' => env('COURT_BROWSER_URL', 'http://court-browser:3200'),

    // Serviço especializado em Node: documentos, PDFs e conectores judiciais.
    'engine' => [
        'url' => rtrim((string) env('ENGINE_URL', 'http://engine:3300'), '/'),
        'token' => env('ENGINE_TOKEN', ''),
    ],

    // Serviço de tempo real (services/realtime): token das rotas internas de autorização do stream.
    'realtime_token' => (string) env('REALTIME_TOKEN', ''),

    'rate_limit_exempt_ips' => array_values(array_filter(array_map('trim', explode(',', (string) env('RATE_LIMIT_EXEMPT_IPS', '127.0.0.1,::1'))))),
    'audit_log_purge_enabled' => filter_var(env('AUDIT_LOG_PURGE_ENABLED', false), FILTER_VALIDATE_BOOL),
    'demo_password' => env('DEMO_PASSWORD', 'Orvya-Dev-2026!'),
    'dev_data_profile' => env('DEV_DATA_PROFILE', 'rich'),
];
