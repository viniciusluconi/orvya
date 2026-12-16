<?php
/**
 * Tema do blog (/blog/category/…/).
 */
if (!defined('ABSPATH')) {
    exit;
}
get_header();
$term  = get_queried_object();
$blog  = (int) get_option('page_for_posts');
$paged = max(1, (int) get_query_var('paged'));
$trail = [[$blog ? get_the_title($blog) : 'Blog', $blog ? get_permalink($blog) : home_url('/blog/')], [$term->name, $paged > 1 ? get_term_link($term) : '']];
if ($paged > 1) {
    $trail[] = ['Página ' . $paged, ''];
}
get_template_part('parts/listing', null, [
    'eyebrow'     => (string) get_term_meta($term->term_id, 'orvya_eyebrow', true) ?: 'Conteúdos do Orvya',
    'title'       => $term->name . ($paged > 1 ? ' — Página ' . $paged : ''),
    'lede'        => wp_strip_all_tags(term_description($term)),
    'trail'       => $trail,
    'heading'     => 'Artigos' . ($paged > 1 ? ' · Página ' . $paged : ''),
    'current_cat' => (int) $term->term_id,
]);
get_footer();
