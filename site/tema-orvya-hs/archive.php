<?php
/**
 * Demais arquivos (autor, datas, marcadores).
 */
if (!defined('ABSPATH')) {
    exit;
}
get_header();
$blog  = (int) get_option('page_for_posts');
$title = is_author() ? get_the_author_meta('display_name', (int) get_query_var('author')) : wp_strip_all_tags(get_the_archive_title());
$lede  = is_author() ? 'Artigos publicados por ' . $title . '.' : wp_strip_all_tags(get_the_archive_description());
get_template_part('parts/listing', null, [
    'title' => $title,
    'lede'  => $lede,
    'trail' => [[$blog ? get_the_title($blog) : 'Blog', $blog ? get_permalink($blog) : home_url('/blog/')], [$title, '']],
]);
get_footer();
