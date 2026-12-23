<?php
/* WordPress mínimo para os testes de textos.php: páginas e metadados num arquivo JSON, sem rede e sem banco. */
define('ABSPATH', '/');
$banco = json_decode(file_get_contents($argv[1]), true);
$args = array_slice($argv, 2);
function get_post(int $id): ?object { global $banco; return isset($banco[$id]) ? (object) $banco[$id] : null; }
function get_post_meta(int $id, string $k = '', bool $um = false): mixed { global $banco; $m = $banco[$id]['meta'] ?? []; return $k === '' ? array_map(fn ($v) => [$v], $m) : ($m[$k] ?? ''); }
function update_post_meta(int $id, string $k, string $v): void { global $banco; $banco[$id]['meta'][$k] = stripslashes($v); }
function wp_update_post(array $p, bool $erro = false): int { global $banco, $kses; foreach ($p as $k => $v) { if ($k !== 'ID') { $banco[$p['ID']][$k] = $kses ? strip_tags(stripslashes($v)) : stripslashes($v); } } return $p['ID']; }
function wp_slash(string|array $v): string|array { return is_array($v) ? array_map(fn ($x) => is_string($x) ? addslashes($x) : $x, $v) : addslashes($v); }
function wp_json_encode(mixed $v, int $f = 0): string { return json_encode($v, $f); }
function wp_parse_url(string $u, int $c): mixed { return parse_url($u, $c); }
function get_permalink(int $id): string { global $banco; return 'https://orvya.net' . $banco[$id]['caminho']; }
function is_wp_error(mixed $x): bool { return false; }
$kses = true;
function kses_remove_filters(): void { global $kses; $kses = false; }
final class WP_CLI {
    public static function log(string $m): void { echo "$m\n"; }
    public static function success(string $m): void { echo "OK $m\n"; }
    public static function error(string $m): never { echo "ERRO $m\n"; exit(1); }
}
(function () use ($args) { require __DIR__ . '/../conteudo/textos.php'; })();
file_put_contents($argv[1], json_encode($banco, JSON_UNESCAPED_UNICODE));
