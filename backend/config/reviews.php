<?php

/*
 * Revisões por IA e operações de Git do Super Admin (módulo App\Modules\Reviews).
 *
 * O executor (serviço "reviewer" do Docker Compose, perfil "review") roda o código da própria imagem e enxerga o
 * repositório em REVIEW_WORKSPACE. As verificações rodam em outro contêiner ("review-checks"), sem os segredos da
 * aplicação, e recebem os pedidos pela pasta REVIEW_CHECKS_DIR. Este arquivo é somente leitura para as revisões.
 */
return [
    // Raiz do repositório (contém backend/, frontend/, services/ e tests/); não é a raiz do Laravel.
    'workspace' => env('REVIEW_WORKSPACE', '/workspace'),

    // Pedidos e resultados das verificações, compartilhados com o contêiner review-checks.
    'checks_dir' => env('REVIEW_CHECKS_DIR', '/var/lib/orvya/review-checks'),

    // Originais dos arquivos alterados por revisão (fora do repositório).
    'state_dir' => env('REVIEW_STATE_DIR', storage_path('app/reviews')),

    // Linhas de comando do Claude Code e do Codex CLI no executor.
    'claude_bin' => env('CLAUDE_CODE_BIN', 'claude'),
    'codex_bin' => env('CODEX_BIN', 'codex'),

    // Credenciais definidas no servidor têm prioridade sobre as salvas no painel (como nas demais integrações). A
    // assinatura do ChatGPT (Codex CLI) não tem variável: a conexão é feita pelo código de dispositivo, no painel.
    'anthropic' => [
        'api_key' => env('ANTHROPIC_API_KEY'),
        'oauth_token' => env('CLAUDE_CODE_OAUTH_TOKEN'),
        'base_url' => env('ANTHROPIC_BASE_URL'),
    ],
    'openai' => [
        'api_key' => env('OPENAI_API_KEY'),
        'base_url' => env('OPENAI_BASE_URL'),
    ],
    'github' => [
        'token' => env('GITHUB_TOKEN'),
    ],

    // Intervalo mínimo entre revisões do mesmo alvo depois de concluída como íntegra (a que terminou sem concluir pode
    // continuar numa nova revisão na hora).
    'cooldown_minutes' => (int) env('REVIEW_COOLDOWN_MINUTES', 60),
    // Sem sinal de vida por esse tempo, a revisão em andamento é encerrada como erro.
    'stale_minutes' => (int) env('REVIEW_STALE_MINUTES', 30),
    // A IA não encerra a revisão como não íntegra: ela continua (pedidos para continuar, novas sessões, novas
    // tentativas) até ficar íntegra. Estes são os limites do sistema: tempo máximo da revisão inteira (todas as sessões
    // e retomadas), passos por sessão da IA e sessões por revisão.
    'max_minutes' => (int) env('REVIEW_MAX_MINUTES', 480),
    'max_turns' => (int) env('REVIEW_MAX_TURNS', 250),
    'max_sessions' => (int) env('REVIEW_MAX_SESSIONS', 8),
    // Pausa base antes de tentar de novo depois de uma falha passageira da IA (segundos; cresce a cada tentativa).
    'retry_seconds' => (int) env('REVIEW_RETRY_SECONDS', 60),
    // Tempo máximo de uma verificação (segundos), contado pelo executor enquanto espera o resultado.
    'check_timeout' => (int) env('REVIEW_CHECK_TIMEOUT', 3600),
    // Quanto uma verificação espera o contêiner review-checks voltar (reinício, nova versão) antes de desistir (segundos).
    'checks_wait_seconds' => (int) env('REVIEW_CHECKS_WAIT_SECONDS', 900),
];
