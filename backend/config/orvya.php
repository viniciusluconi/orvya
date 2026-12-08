<?php

// Variáveis de ambiente do Orvya. Mesmos nomes da aplicação original, para facilitar a transição de configuração.

// Liga/desliga lido do ambiente; ausente ou em branco (o docker-compose repassa vazio) vale o padrão.
$flag = static function (string $key, bool $default): bool {
    $value = env($key);

    return $value === null || $value === '' ? $default : filter_var($value, FILTER_VALIDATE_BOOL);
};
$production = env('APP_ENV', 'local') === 'production';

return [
    'node_env' => env('APP_ENV', 'local') === 'production' ? 'production' : (env('APP_ENV') === 'testing' ? 'test' : 'development'),
    'app_url' => rtrim((string) env('APP_URL', 'http://localhost:8088'), '/'),
    'app_version' => env('APP_VERSION', '2.0.0'),
    'git_sha' => env('GIT_SHA', 'dev'),
    // Pasta compartilhada com os agentes do servidor (troca de versão, nome do host e DNS). No Docker, ./storage/host-bridge.
    'host_bridge_dir' => env('HOST_BRIDGE_DIR') ?: null,
    'commercial_timezone' => env('COMMERCIAL_TIMEZONE') ?: 'America/Sao_Paulo',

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

    // ODSign (assinatura eletrônica): "Conectar com ODSign" pelo OAuth 2.0 com PKCE. O app_url é também o `iss` que
    // o ODSign devolve na autorização. Credenciais do aplicativo Orvya no ODSign (`php artisan oauth:client` de lá): a
    // variável vence o que está salvo em Super Admin › Integrações › ODSign.
    'odsign' => [
        'api_url' => rtrim((string) (env('ODSIGN_API_URL') ?: 'https://app.odsign.com.br/api/v1'), '/'),
        'app_url' => rtrim((string) (env('ODSIGN_APP_URL') ?: 'https://app.odsign.com.br'), '/'),
        'authorize_path' => '/oauth/authorize',
        'token_path' => '/oauth/token',
        'revoke_path' => '/oauth/revoke',
        'oauth' => [
            'client_id' => env('ODSIGN_OAUTH_CLIENT_ID') ?: null,
            'client_secret' => env('ODSIGN_OAUTH_CLIENT_SECRET') ?: null,
            'events_secret' => env('ODSIGN_EVENTS_SECRET') ?: null,
        ],
    ],

    // Fábrica de Cálculos (TRF3): motor dos cálculos previdenciários (RGPS Benefícios e Atrasados) pela API pública,
    // com a chave `x-api-key` concedida pela plataforma. A variável vence o que está salvo em Super Admin › Integrações
    // › Fábrica de Cálculos; o endereço só muda para apontar para outro ambiente da Fábrica.
    'fabrica_calculos' => [
        'url' => rtrim((string) (env('FABRICA_CALCULOS_URL') ?: 'https://fabrica-de-calculos.app.trf3.jus.br'), '/'),
        'api_key' => env('FABRICA_CALCULOS_API_KEY') ?: null,
    ],

    'google' => [
        'client_id' => env('GOOGLE_CLIENT_ID') ?: null,
        'client_secret' => env('GOOGLE_CLIENT_SECRET') ?: null,
        // Cliente OAuth do tipo iOS (bundle net.orvya.ios): o app fala direto com o Google, com PKCE e sem segredo, e o
        // servidor só confere o ID token emitido para este cliente. O client ID não é segredo.
        'ios_client_id' => env('GOOGLE_IOS_CLIENT_ID') ?: '486408974684-e9sipr5kgctj1hc1anlbdkvmkf139m5s.apps.googleusercontent.com',
    ],

    // Iniciar sessão com a Apple (app do iPhone, bundle net.orvya.ios). A chave do Sign in with Apple (Keys › Sign in with
    // Apple, App ID primário net.orvya.ios) assina o client secret usado para obter e revogar o refresh token da Apple, como
    // exige a App Store na desconexão e na exclusão da conta. Sem a chave, o login funciona e a revogação fica desligada.
    'apple' => [
        'client_id' => env('APPLE_SIGNIN_CLIENT_ID') ?: 'net.orvya.ios',
        'team_id' => env('APPLE_SIGNIN_TEAM_ID') ?: 'X23B5MZ5FB',
        'key_id' => env('APPLE_SIGNIN_KEY_ID') ?: null,
        'key_p8' => env('APPLE_SIGNIN_KEY_P8') ?: null,
        // Aplicativo web: Services ID agrupado ao App ID primário net.orvya.ios (o `sub` do usuário é o mesmo do iPhone),
        // com o domínio do app e o Return URL `<APP_URL>/login`. Em branco, o botão da Apple não aparece no web.
        'web_client_id' => env('APPLE_SIGNIN_WEB_CLIENT_ID') ?: null,
    ],

    // Chat do suporte no app, pelo Chatwoot: endereço, token do site e token do HMAC da caixa (Chatwoot › Caixas de
    // entrada › Configuração). Sem os três, o app fica sem chat.
    'support_chatwoot' => [
        'url' => rtrim((string) env('SUPPORT_CHATWOOT_URL'), '/') ?: null,
        'website_token' => env('SUPPORT_CHATWOOT_WEBSITE_TOKEN') ?: null,
        'hmac_token' => env('SUPPORT_CHATWOOT_HMAC_TOKEN') ?: null,
    ],

    // Servidor MCP do atendimento (POST /api/v1/mcp/atendimento), usado pelo assistente do Chatwoot: SHA-256 do token de
    // acesso, em hexadecimal. Em branco, o servidor não existe (404).
    'support_mcp_token_hash' => env('SUPPORT_MCP_TOKEN_HASH') ?: null,

    // Notificações push do app do iPhone (APNs, autenticação por token). `key_p8`: conteúdo do .p8 (PEM) ou o mesmo em
    // base64. Sem `key_id` ou `key_p8`, o envio fica desligado (App\Modules\Alerts\ApnsClient::configured).
    'fcm' => ['project' => env('FCM_PROJECT_ID'), 'email' => env('FCM_CLIENT_EMAIL'), 'private_key' => env('FCM_PRIVATE_KEY')],
    'apns' => [
        'key_id' => env('APNS_KEY_ID') ?: null,
        'team_id' => env('APNS_TEAM_ID') ?: 'X23B5MZ5FB',
        'topic' => env('APNS_TOPIC') ?: 'net.orvya.ios',
        'key_p8' => env('APNS_KEY_P8') ?: null,
    ],

    // Serviço especializado em Node: documentos, PDFs e conectores judiciais.
    'engine' => [
        'url' => rtrim((string) env('ENGINE_URL', 'http://engine:3300'), '/'),
        'token' => env('ENGINE_TOKEN', ''),
    ],

    // Serviço de tempo real (services/realtime): token das rotas internas de autorização do stream.
    'realtime_token' => (string) env('REALTIME_TOKEN', ''),

    'rate_limit_exempt_ips' => array_values(array_filter(array_map('trim', explode(',', (string) env('RATE_LIMIT_EXEMPT_IPS', '127.0.0.1,::1'))))),
    'audit_log_purge_enabled' => $flag('AUDIT_LOG_PURGE_ENABLED', false),
    // Dados de demonstração (DemoSeeder/DevelopmentSeeder): só com DEMO_SEED ligado e nunca em produção. Sem
    // DEMO_PASSWORD, a senha das contas fictícias é aleatória e aparece uma vez no log do serviço setup; o Super Admin
    // fictício só é criado com APP_URL em localhost (servidor público passa pelo /install).
    'demo_seed' => $flag('DEMO_SEED', false),
    'demo_password' => env('DEMO_PASSWORD') ?: null,
    'dev_data_profile' => env('DEV_DATA_PROFILE') ?: 'rich',

    // Git pelo painel (módulo Repository): ferramenta de desenvolvimento. Desligado, as rotas do GitHub nem são
    // registradas. GIT_PANEL_ENABLED; o nome antigo (REVIEWS_ENABLED) continua valendo para não mudar os .env existentes.
    'git_panel_enabled' => $flag('GIT_PANEL_ENABLED', $flag('REVIEWS_ENABLED', ! $production)),
    // Área Operação do Super Admin (versões, servidor, funcionalidades, buscas judiciais, índices): exige a
    // lista de IPs do painel (Configurações › Segurança) preenchida. Ligada por padrão em produção.
    'operations_require_ip_allowlist' => $flag('OPERATIONS_REQUIRE_IP_ALLOWLIST', $production),
    // Captain (IA do Orvya): chave da API da Anthropic da plataforma quando não foi salva em Super Admin › Captain ›
    // Configurações. "Entrar com o ChatGPT" dos escritórios (Configurações › Captain): o OAuth com PKCE da conta do
    // ChatGPT, com o client ID aprovado pela OpenAI (CAPTAIN_CHATGPT_CLIENT_ID); sem ele, só o login do Codex.
    'captain' => [
        'anthropic_key' => env('ANTHROPIC_API_KEY') ?: null,
        // Token do Claude Code (`claude setup-token`, sk-ant-oat…) no lugar da chave de API do Claude, com uso aprovado
        // pela Anthropic para o Orvya. CAPTAIN_CLAUDE_CODE_TOKEN=false esconde a opção e recusa tokens novos.
        'claude_code_token' => $flag('CAPTAIN_CLAUDE_CODE_TOKEN', true),
        // ChatGPT pelo login do Codex CLI (`codex login`, o arquivo ~/.codex/auth.json colado na tela), com uso aprovado
        // pela OpenAI para o Orvya. CAPTAIN_CHATGPT_CODEX=false esconde a opção. A renovação do token usa o client ID
        // do Codex em CAPTAIN_CODEX_CLIENT_ID; sem ele, quando o token vence, é preciso colar o auth.json de novo.
        'chatgpt_codex' => $flag('CAPTAIN_CHATGPT_CODEX', true),
        'codex_client_id' => env('CAPTAIN_CODEX_CLIENT_ID') ?: null,
        // Serviço ai-login: roda `claude setup-token` e `codex login --device-auth` isolados, para o login ser feito
        // pelo popup do Orvya. Sem o segredo, os botões voltam ao passo a passo de colar o token/auth.json.
        'ai_login_url' => env('CAPTAIN_AI_LOGIN_URL') ?: 'http://ai-login:3400',
        'ai_login_secret' => env('CAPTAIN_AI_LOGIN_SECRET') ?: null,
        'chatgpt_client_id' => env('CAPTAIN_CHATGPT_CLIENT_ID') ?: null,
        'chatgpt_authorize_url' => env('CAPTAIN_CHATGPT_AUTHORIZE_URL') ?: 'https://auth.openai.com/oauth/authorize',
        'chatgpt_token_url' => env('CAPTAIN_CHATGPT_TOKEN_URL') ?: 'https://auth.openai.com/oauth/token',
        'chatgpt_api_url' => env('CAPTAIN_CHATGPT_API_URL') ?: 'https://chatgpt.com/backend-api/codex/responses',
        'chatgpt_model' => env('CAPTAIN_CHATGPT_MODEL') ?: 'gpt-5.1',
        // Modelos do ChatGPT que o escritório pode escolher (o primeiro é o padrão quando não há CAPTAIN_CHATGPT_MODEL).
        'chatgpt_models' => array_values(array_filter(array_map('trim', explode(',', (string) (env('CAPTAIN_CHATGPT_MODELS') ?: 'gpt-5.1,gpt-5.1-codex,gpt-5.1-codex-mini'))))),
        'chatgpt_scopes' => env('CAPTAIN_CHATGPT_SCOPES') ?: 'openid profile email offline_access',
    ],
];
