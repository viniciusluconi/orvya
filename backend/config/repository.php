<?php

/*
 * Operações de Git do Super Admin (módulo App\Modules\Repository). O executor (serviço "reviewer" do Docker Compose,
 * perfil "review") roda o código da própria imagem e enxerga o repositório em REVIEW_WORKSPACE.
 */
return [
    // Raiz do repositório (contém backend/, frontend/, services/ e tests/); não é a raiz do Laravel.
    'workspace' => env('REVIEW_WORKSPACE', '/workspace'),

    // O token definido no servidor tem prioridade sobre o salvo no painel (como nas demais integrações).
    'github' => [
        'token' => env('GITHUB_TOKEN'),
    ],
];
