<?php
/**
 * Orvya TR: configuração do tema, carregamento de estilos e scripts.
 *
 * O conteúdo e as regras de SEO, sitemap, contato e importação ficam no plugin "Orvya Site".
 * Este tema cuida da apresentação: header com mega menu, rodapé, modelos de página e componentes.
 */

if (!defined('ABSPATH')) {
    exit;
}

define('ORVYA_TR_VERSION', '2.3.1');
define('ORVYA_TR_DIR', __DIR__);

require_once ORVYA_TR_DIR . '/inc/helpers.php';
require_once ORVYA_TR_DIR . '/inc/nav.php';
require_once ORVYA_TR_DIR . '/inc/shortcodes.php';
require_once ORVYA_TR_DIR . '/inc/hs-nav.php';

add_action('after_setup_theme', function () {
    add_theme_support('title-tag');
    add_theme_support('post-thumbnails');
    add_theme_support('automatic-feed-links');
    add_theme_support('responsive-embeds');
    add_theme_support('html5', ['search-form', 'comment-form', 'comment-list', 'gallery', 'caption', 'style', 'script', 'navigation-widgets']);
    register_nav_menus([
        'primary' => 'Menu principal (mega menu)',
        'utility' => 'Barra superior',
        'footer'  => 'Rodapé: colunas de links',
        'legal'   => 'Rodapé: links legais',
    ]);
});

/* O texto do Orvya já vem com a tipografia certa: não converter aspas e traços. */
add_filter('run_wptexturize', '__return_false');

/* Sem scripts de emoji. */
remove_action('wp_head', 'print_emoji_detection_script', 7);
remove_action('wp_print_styles', 'print_emoji_styles');
remove_action('admin_print_scripts', 'print_emoji_detection_script');
remove_action('admin_print_styles', 'print_emoji_styles');

/* Marca o documento antes da pintura para as animações de entrada não piscarem. */
add_action('wp_head', function () {
    echo "<script>document.documentElement.classList.add('tr-js');</script>\n";
}, 0);

add_action('wp_head', function () {
    $fonts = get_template_directory_uri() . '/assets/fonts/';
    echo '<meta name="theme-color" content="#ffffff">' . "\n";
    echo '<link rel="icon" href="' . esc_url(get_template_directory_uri() . '/assets/img/orvya-icone-app-azul.svg') . '" type="image/svg+xml">' . "\n";
    echo '<link rel="preload" href="' . esc_url($fonts . 'HubSpotSans-Book.woff2') . '" as="font" type="font/woff2" crossorigin="anonymous">' . "\n";
    echo '<link rel="preload" href="' . esc_url($fonts . 'HubSpotSerif-Book.woff2') . '" as="font" type="font/woff2" crossorigin="anonymous">' . "\n";
    if (is_front_page()) {
        echo '<link rel="preload" as="image" href="/telas/publicacoes.webp" fetchpriority="high">' . "\n";
    }
}, 2);

add_action('wp_enqueue_scripts', function () {
    $css = get_template_directory_uri() . '/assets/css/';
    $js  = get_template_directory_uri() . '/assets/js/';
    $ver = ORVYA_TR_VERSION;

    // Estilos de blocos do núcleo não são usados pelo conteúdo importado.
    foreach (['wp-block-library', 'wp-block-library-theme', 'classic-theme-styles', 'global-styles'] as $h) {
        wp_dequeue_style($h);
    }

    wp_enqueue_style('orvya-base', $css . 'orvya-base.css', [], $ver);
    foreach (orvya_tr_page_styles() as $key) {
        wp_enqueue_style('orvya-' . $key, $css . 'orvya-' . $key . '.css', ['orvya-base'], $ver);
    }
    wp_enqueue_style('orvya-tr', $css . 'tr.css', ['orvya-base'], $ver);
    wp_enqueue_style('orvya-hs', $css . 'hs.css', ['orvya-tr'], $ver);

    wp_enqueue_script('orvya-tr', $js . 'tr.js', [], $ver, ['in_footer' => true, 'strategy' => 'defer']);
    wp_enqueue_script('orvya-hs', $js . 'hs.js', [], $ver, ['in_footer' => true, 'strategy' => 'defer']);
    /* O chat de atendimento carrega depois da primeira interação (ou de 12 s): não cobre o herói nem pesa no carregamento. */
    wp_register_script('orvya-chat-lazy', false, [], $ver, ['in_footer' => true]);
    wp_enqueue_script('orvya-chat-lazy');
    wp_add_inline_script('orvya-chat-lazy', '(function(){var d=false,s=' . wp_json_encode($js . 'orvya/chat.js?ver=' . $ver) . ';function l(){if(d)return;d=true;var e=document.createElement("script");e.src=s;e.defer=true;document.body.appendChild(e);["scroll","pointerdown","keydown"].forEach(function(t){removeEventListener(t,w)})}function w(){setTimeout(l,4000)}["scroll","pointerdown","keydown"].forEach(function(t){addEventListener(t,w,{once:true,passive:true})});setTimeout(l,12000)})();');

    $scripts = orvya_tr_page_scripts();
    $styles  = orvya_tr_page_styles();
    if (in_array('planos', $styles, true)) {
        wp_enqueue_script('orvya-planos', $js . 'orvya/planos.js', [], $ver, ['in_footer' => true, 'strategy' => 'defer']);
    }

    $modules = ['orvya-privacy' => 'SitePrivacy.astro_astro_type_script_index_0_lang.Md14dz02.js'];
    if (in_array('video', $scripts, true)) {
        $modules['orvya-video'] = 'ProductVideo.astro_astro_type_script_index_0_lang.CKDT5a5b.js';
    }
    if (in_array('tools', $scripts, true)) {
        $modules['orvya-tools'] = 'PublicTools.astro_astro_type_script_index_0_lang.DyydLUB4.js';
    }
    if (in_array('pricing', $scripts, true)) {
        $modules['orvya-pricing'] = 'Pricing.astro_astro_type_script_index_0_lang.CN7JlTX9.js';
    }
    foreach ($modules as $id => $file) {
        orvya_tr_enqueue_module($id, $js . 'orvya/' . $file, $ver);
    }
}, 20);

/**
 * Carrega um módulo ES. Usa a API de módulos do WordPress (6.5+) e, na falta dela, um script com type="module".
 */
function orvya_tr_enqueue_module(string $id, string $src, string $ver): void
{
    if (function_exists('wp_enqueue_script_module')) {
        wp_enqueue_script_module($id, $src, [], $ver);
        return;
    }
    wp_enqueue_script($id, $src, [], $ver, true);
    add_filter('script_loader_tag', function ($tag, $handle) use ($id) {
        if ($handle === $id) {
            $tag = str_replace('<script ', '<script type="module" ', $tag);
        }
        return $tag;
    }, 10, 2);
}

/* Scripts próprios de cada página (filtro da cobertura dos tribunais, eventos da campanha). */
add_action('wp_footer', function () {
    if (!is_singular()) {
        return;
    }
    $codes = json_decode((string) get_post_meta(get_queried_object_id(), 'orvya_inline_js', true), true);
    if (!is_array($codes)) {
        return;
    }
    foreach ($codes as $code) {
        if (is_string($code) && $code !== '') {
            wp_print_inline_script_tag($code);
        }
    }
}, 30);

add_filter('body_class', function (array $classes) {
    /* O novo layout usa cabeçalho claro em todas as páginas (sem herói escuro sob o menu). */
    if (is_singular()) {
        $tpl = orvya_tr_template();
        if ($tpl) {
            $classes[] = 'tr-tpl-' . sanitize_html_class($tpl);
        }
    }
    return $classes;
});

/* Listagens do blog com 10 artigos por página, como no orvya.net. */
add_action('pre_get_posts', function (WP_Query $q) {
    if (!is_admin() && $q->is_main_query() && ($q->is_home() || $q->is_category() || $q->is_author() || $q->is_tag())) {
        $q->set('posts_per_page', 10);
    }
});

/* O resumo dos artigos é a linha de apoio do próprio artigo. */
add_filter('excerpt_length', fn() => 32);
add_filter('excerpt_more', fn() => '…');

/* Ícones do conteúdo das páginas: o sprite antigo (/_astro/interface…svg) passa a usar o conjunto do tema, com os mesmos ids. */
add_filter('the_content', function ($html) {
    return str_replace('/_astro/interface.BiVxwsbT.svg', wp_make_link_relative(orvya_tr_sprite()), (string) $html);
}, 20);
