<?php
/*
 * WordPress mínimo para desenhar modelos do tema nos testes, sem rede e sem banco.
 *   php tema-de-mentira.php '<dados em JSON>' header.php parts/listing.php footer.php
 * Dados: tela (home, search, author, category), busca, posts [{id, tipo, titulo, resumo}].
 */
define('ABSPATH', '/');
$dados = json_decode($argv[1], true);
$tela = $dados['tela'] ?? '';
$fila = array_map(fn ($p) => new WP_Post($p), $dados['posts'] ?? []);
$_SERVER['REQUEST_URI'] = $dados['endereco'] ?? '/';
class WP_Post
{
    public int $ID;
    public string $post_type;
    public string $post_title;
    public string $post_content;

    public function __construct(array $p)
    {
        [$this->ID, $this->post_type, $this->post_title, $this->post_content] = [$p['id'], $p['tipo'], $p['titulo'], $p['resumo'] ?? ''];
    }
}
$wp_query = (object) ['max_num_pages' => 1];
function esc_html(mixed $v): string { return htmlspecialchars((string) $v, ENT_QUOTES, 'UTF-8', false); }
function esc_attr(mixed $v): string { return esc_html($v); }
function esc_url(string $v): string { return esc_html($v); }
function home_url(string $c = ''): string { return 'https://orvya.net' . $c; }
function get_template_directory(): string { return dirname(__DIR__) . '/tema-orvya-hs'; }
function get_template_directory_uri(): string { return 'https://orvya.net/wp-content/themes/orvya-hs'; }
function language_attributes(): void { echo 'lang="pt-BR"'; }
function bloginfo(string $k): void { echo 'UTF-8'; }
function body_class(string $c = ''): void { echo 'class="' . $c . '"'; }
function wp_head(): void {}
function wp_body_open(): void {}
function wp_footer(): void {}
function get_header(): void { global $semMoldura; $semMoldura || desenha('header.php'); }
function get_footer(): void { global $semMoldura; $semMoldura || desenha('footer.php'); }
function get_template_part(string $p, ?string $n = null, array $args = []): void { desenha("$p.php", $args); }
function wp_date(string $f): string { return date($f); }
function wp_parse_url(string $u, int $c): mixed { return parse_url($u, $c); }
function wp_parse_args(array $a, array $b): array { return $a + $b; }
function trailingslashit(string $v): string { return rtrim($v, '/') . '/'; }
function wp_strip_all_tags(string $v): string { return trim(strip_tags($v)); }
function wp_trim_words(string $v, int $n): string { return implode(' ', array_slice(explode(' ', $v), 0, $n)); }
function wp_make_link_relative(string $u): string { return (string) parse_url($u, PHP_URL_PATH); }
function do_shortcode(string $v): string { return $v; }
function get_option(string $k): mixed { return $k === 'page_for_posts' ? 11 : ''; }
function get_the_title(WP_Post|int $p): string { return $p instanceof WP_Post ? $p->post_title : 'Blog'; }
function get_permalink(WP_Post|int $p): string { return 'https://orvya.net/' . ($p instanceof WP_Post ? $p->ID : 'blog') . '/'; }
function get_post_meta(int $id, string $k, bool $um = false): string { return ''; }
function get_term_meta(int $id, string $k, bool $um = false): string { return ''; }
function term_description(object $t): string { return ''; }
function get_the_archive_title(): string { return 'Arquivo'; }
function get_the_archive_description(): string { return ''; }
function get_the_author_meta(string $k, int $id): string { return 'Equipe Orvya'; }
function get_query_var(string $k): mixed { return 0; }
function get_queried_object(): object { return get_categories([])[0]; }
function get_search_query(bool $escapar = true): string { global $dados; $b = $dados['busca'] ?? ''; return $escapar ? esc_html($b) : $b; }
function get_categories(array $a): array { return [(object) ['term_id' => 5, 'slug' => 'publicacoes', 'name' => 'Publicações']]; }
function get_category_link(object $c): string { return "https://orvya.net/blog/category/$c->slug/"; }
function get_the_category(int $id): array { global $fila; return array_filter($fila, fn ($p) => $p->ID === $id && $p->post_type === 'post') ? get_categories([]) : []; }
function has_excerpt(WP_Post $p): bool { return false; }
function get_the_excerpt(WP_Post $p): string { return $p->post_content; }
function get_the_date(string $f, WP_Post $p): string { return $f === 'c' ? '2026-12-10T12:00:00-03:00' : '10 de dezembro de 2026'; }
function get_pagenum_link(int $n): string { return "https://orvya.net/page/$n/"; }
function have_posts(): bool { global $fila, $vez; return ($vez ?? 0) < count($fila); }
function the_post(): void { global $vez; $vez = ($vez ?? 0) + 1; }
function get_post(): WP_Post { global $fila, $vez; return $fila[$vez - 1]; }
function is_search(): bool { global $tela; return $tela === 'search'; }
function is_home(): bool { global $tela; return $tela === 'home'; }
function is_author(): bool { global $tela; return $tela === 'author'; }
function is_singular(): bool { return false; }
function is_front_page(): bool { return false; }
function desenha(string $modelo, array $args = []): void { require get_template_directory() . "/$modelo"; }
foreach (['helpers', 'nav', 'hs-nav'] as $f) {
    require_once get_template_directory() . "/inc/$f.php";
}
$semMoldura = !empty($dados['sem_moldura']);
foreach (array_slice($argv, 2) as $modelo) {
    desenha($modelo);
}
