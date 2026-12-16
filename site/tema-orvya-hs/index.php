<?php
/**
 * Modelo de reserva.
 */
if (!defined('ABSPATH')) {
    exit;
}
get_header();
get_template_part('parts/listing', null, [
    'title' => is_search() ? 'Resultados para “' . get_search_query() . '”' : 'Conteúdos',
    'trail' => [[is_search() ? 'Busca' : 'Conteúdos', '']],
]);
get_footer();
