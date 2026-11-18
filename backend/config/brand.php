<?php

// Dados da marca e endereços públicos entregues ao site externo (`GET /api/v1/public/site`), que fica fora deste
// repositório (docs/modulos/site-externo.md). Os links do app para o site (e-mails, WhatsApp, seeders) também vêm daqui;
// no frontend, o domínio vem de VITE_SITE_ORIGIN.

$site = rtrim((string) (env('SITE_URL') ?: 'https://orvya.net'), '/');

return [
    'name' => 'Orvya',
    'company' => 'Orvya Digital Ltda.',
    'company_id' => '69.553.603/0001-17',
    'address' => [
        'street' => 'Rua Cuiabá, 4624, Centro',
        'city' => 'Cascavel',
        'region' => 'PR',
        'postal_code' => '85805-025',
    ],
    'support_email' => 'suporte@orvya.net',
    'contact_email' => 'contato@orvya.net',
    'instagram' => 'https://www.instagram.com/orvyabr',
    'instagram_handle' => '@orvyabr',
    'youtube' => 'https://www.youtube.com/@orvyabr',

    'links' => [
        'site' => $site,
        'app' => rtrim((string) (env('APP_URL') ?: 'https://app.orvya.net'), '/'),
        'help_center' => $site.'/ajuda',
        'terms' => $site.'/termos',
        'privacy' => $site.'/privacidade',
    ],

    // Chave que o servidor do site manda no cabeçalho X-Site-Key nas rotas /public/site/*. Em branco, essas rotas
    // respondem 503 (integração não configurada).
    'site_api_key' => env('SITE_API_KEY') ?: null,
];
