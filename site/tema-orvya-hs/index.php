<?php
/**
 * Modelo de reserva.
 */
if (!defined('ABSPATH')) {
    exit;
}
get_header();
$busca = is_search();
$termo = $busca ? trim(get_search_query(false)) : '';
get_template_part('parts/listing', null, [
    'title'   => $busca ? ($termo !== '' ? 'Resultados para “' . $termo . '”' : 'Busca') : 'Conteúdos',
    'trail'   => [[$busca ? 'Busca' : 'Conteúdos', '']],
    'heading' => $busca ? 'Páginas e artigos' : 'Artigos',
    'empty'   => $busca ? 'Nenhum resultado encontrado. Tente outras palavras.' : 'Nenhum artigo encontrado.',
]);
get_footer();
