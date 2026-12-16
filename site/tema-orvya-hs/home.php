<?php
/**
 * Página de artigos (/blog/).
 */
if (!defined('ABSPATH')) {
    exit;
}
get_header();
$blog  = (int) get_option('page_for_posts');
$paged = max(1, (int) get_query_var('paged'));
$title = ($blog ? (string) get_post_meta($blog, 'orvya_h1', true) : '') ?: 'Blog de gestão jurídica';
$label = $blog ? get_the_title($blog) : 'Blog';
$trail = [[$label, $paged > 1 ? ($blog ? get_permalink($blog) : home_url('/blog/')) : '']];
if ($paged > 1) {
    $title .= ' — Página ' . $paged;
    $trail[] = ['Página ' . $paged, ''];
}
get_template_part('parts/listing', null, [
    'eyebrow' => ($blog ? (string) get_post_meta($blog, 'orvya_eyebrow', true) : '') ?: 'Conteúdos do Orvya',
    'title'   => $title,
    'lede'    => $blog ? (string) get_post_meta($blog, 'orvya_lede', true) : '',
    'trail'   => $trail,
    'heading' => 'Artigos' . ($paged > 1 ? ' · Página ' . $paged : ''),
]);
get_footer();
