<?php

/*
 * Proxies cujo `X-Forwarded-*` a aplicação aceita (lido pelo middleware TrustProxies do Laravel a cada requisição).
 *
 * `TRUSTED_PROXIES`: lista de IPs ou faixas CIDR separada por vírgula. Não use `*`: no Laravel ele confia em qualquer
 * origem (0.0.0.0/0), e o cliente passa a escolher o IP pela primeira entrada do cabeçalho.
 * Vazia ou ausente, valem as faixas privadas e locais, o mesmo `trust proxy 'loopback, linklocal, uniquelocal'` do
 * original. As faixas de uma CDN de IP público só entram aqui se o proxy do servidor acrescentar ao cabeçalho; o modelo
 * de infra/nginx/host-proxy.conf sobrescreve e, com CDN, depende do módulo real_ip do nginx. Com outro proxy privado que
 * não sobrescreva o cabeçalho, restrinja às faixas dos proxies de fato (README, "Outro servidor").
 */
return [
    'proxies' => env('TRUSTED_PROXIES') ?: '127.0.0.0/8,169.254.0.0/16,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1/128,fc00::/7,fe80::/10',
];
