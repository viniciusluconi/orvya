<?php
/** Apoio do menu, que fica em hs-nav.php. */

if (!defined('ABSPATH')) {
    exit;
}

/** O endereço é o da página aberta? */
function orvya_tr_is_current(string $url): bool
{
    if ($url === '' || $url === '#') {
        return false;
    }
    $path = wp_parse_url($url, PHP_URL_PATH);
    $host = wp_parse_url($url, PHP_URL_HOST);
    if ($host && $host !== wp_parse_url(home_url(), PHP_URL_HOST)) {
        return false;
    }
    $req = wp_parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
    return trailingslashit((string) $path) === trailingslashit((string) $req);
}
