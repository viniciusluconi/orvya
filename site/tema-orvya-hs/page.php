<?php
/**
 * Páginas: modelo de artigo (cabeçalho, texto e sumário) ou de seções (blocos HTML do orvya.net).
 */
if (!defined('ABSPATH')) {
    exit;
}
get_header();
while (have_posts()) {
    the_post();
    get_template_part('parts/' . (orvya_tr_template() === 'article' ? 'article' : 'sections'));
}
get_footer();
