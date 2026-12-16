<?php
/**
 * Shortcodes de apresentação usados no conteúdo importado.
 *  [orvya_modulos]            faixa animada com os recursos do Orvya (abaixo dos heróis das páginas de recurso e solução)
 *  [orvya_ultimos_posts]      cards com os artigos mais recentes do blog
 */

if (!defined('ABSPATH')) {
    exit;
}

/** Ícone do sprite do Orvya de cada página de recurso. */
function orvya_tr_resource_icon(string $slug): string
{
    $map = [
        'processos'                => 'oi-processos',
        'busca-de-processos'       => 'oi-busca-automatica',
        'publicacoes'              => 'oi-publicacoes',
        'agenda-e-prazos'          => 'oi-agenda',
        'workflows'                => 'oi-workflows',
        'notificacoes'             => 'oi-recebidas',
        'atendimentos'             => 'oi-atendimento',
        'contatos'                 => 'oi-contatos',
        'portal-do-cliente'        => 'oi-portal-do-cliente',
        'documentos'               => 'oi-documentos',
        'assinatura-eletronica'    => 'oi-assinatura',
        'financeiro'               => 'oi-financeiro',
        'cobrancas'                => 'oi-cobrancas',
        'calculos'                 => 'oi-calculos',
        'calculos-previdenciarios' => 'oi-percentual',
        'relatorios'               => 'oi-relatorios',
        'equipe-e-permissoes'      => 'oi-equipe',
        'captain'                  => 'oi-inteligencia',
    ];
    return $map[$slug] ?? 'oi-confirmar';
}

add_shortcode('orvya_modulos', function () {
    $parent = get_page_by_path('recursos');
    if (!$parent) {
        return '';
    }
    $pages = get_pages(['parent' => $parent->ID, 'sort_column' => 'menu_order,post_title', 'post_status' => 'publish']);
    if (!$pages) {
        return '';
    }
    $current = get_queried_object_id();
    $items = '';
    foreach ($pages as $p) {
        if ((int) $p->ID === (int) $current) {
            continue;
        }
        $items .= '<a class="tr-module" href="' . esc_url(get_permalink($p)) . '">' . orvya_tr_icon(orvya_tr_resource_icon($p->post_name), 20) . '<span>' . esc_html(get_the_title($p)) . '</span></a>';
    }
    $dup = str_replace('<a class="tr-module"', '<a class="tr-module" tabindex="-1" aria-hidden="true"', $items);
    return '<section class="tr-modules" aria-label="Recursos do Orvya"><div class="tr-marquee tr-marquee--modules" data-tr-marquee><div class="tr-marquee__track">' . $items . $dup . '</div></div></section>';
});

add_shortcode('orvya_ultimos_posts', function ($atts) {
    $atts = shortcode_atts(['quantidade' => 3], $atts, 'orvya_ultimos_posts');
    $posts = get_posts(['numberposts' => max(1, min(12, (int) $atts['quantidade'])), 'post_status' => 'publish']);
    if (!$posts) {
        return '';
    }
    $html = '<div class="tr-post-grid">';
    foreach ($posts as $p) {
        $html .= orvya_tr_post_card($p);
    }
    return $html . '</div>';
});
