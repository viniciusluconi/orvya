<?php
/**
 * Artigo do blog.
 */
if (!defined('ABSPATH')) {
    exit;
}
get_header();
while (have_posts()) {
    the_post();
    get_template_part('parts/article');
}
get_footer();
