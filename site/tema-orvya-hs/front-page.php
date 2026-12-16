<?php
/**
 * Página inicial: seções montadas no conteúdo da página "Início".
 */
if (!defined('ABSPATH')) {
    exit;
}
get_header();
while (have_posts()) {
    the_post();
    echo '<div class="tr-home">';
    the_content();
    echo '</div>';
}
get_footer();
