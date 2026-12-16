<?php
/**
 * Menus: mega menu do header, barra superior e rodapé, montados a partir dos menus do WordPress.
 *
 * Convenções dos itens (Aparência > Menus, com "Classes CSS" e "Descrição" visíveis):
 *  - 1º nível: itens do menu principal. Com filhos, abre um mega menu.
 *  - 2º nível com a classe "tr-col": coluna do mega menu (o título vira o rótulo da coluna).
 *  - 2º nível com a classe "tr-highlight": card de destaque (use também uma classe de ícone "oi-*").
 *  - 2º nível com a classe "tr-overview": link "ver todos" no rodapé do painel.
 *  - 3º nível: links da coluna; a classe "oi-*" define o ícone e a descrição vira o subtítulo.
 */

if (!defined('ABSPATH')) {
    exit;
}

/** Itens de um local de menu organizados em árvore. */
function orvya_tr_menu_tree(string $location): array
{
    $locations = get_nav_menu_locations();
    if (empty($locations[$location])) {
        return [];
    }
    $items = wp_get_nav_menu_items($locations[$location], ['update_post_term_cache' => false]);
    if (!$items) {
        return [];
    }
    $nodes = [];
    foreach ($items as $item) {
        $nodes[$item->ID] = ['item' => $item, 'children' => []];
    }
    $tree = [];
    foreach ($items as $item) {
        $parent = (int) $item->menu_item_parent;
        if ($parent && isset($nodes[$parent])) {
            $nodes[$parent]['children'][] = &$nodes[$item->ID];
        } else {
            $tree[] = &$nodes[$item->ID];
        }
    }
    return $tree;
}

function orvya_tr_item_classes(WP_Post $item): array
{
    return array_values(array_filter((array) $item->classes));
}

function orvya_tr_item_icon(WP_Post $item): string
{
    foreach (orvya_tr_item_classes($item) as $c) {
        if (str_starts_with($c, 'oi-')) {
            return $c;
        }
    }
    return '';
}

/** Atributos do link: destino, rel e marcação de conversão usada pelo rastreamento do Orvya. */
function orvya_tr_link_attrs(WP_Post $item): string
{
    $url = (string) $item->url;
    $attrs = ' href="' . esc_url($url) . '"';
    if (!empty($item->target)) {
        $attrs .= ' target="' . esc_attr($item->target) . '" rel="noopener"';
    }
    if (str_contains($url, 'app.orvya.net/login')) {
        $attrs .= ' data-cta="login"';
    } elseif (str_contains($url, 'app.orvya.net/signup')) {
        $attrs .= ' data-cta="trial"';
    }
    if (orvya_tr_is_current($url)) {
        $attrs .= ' aria-current="page"';
    }
    return $attrs;
}

function orvya_tr_is_current(string $url): bool
{
    if ($url === '' || $url === '#') {
        return false;
    }
    $path = wp_parse_url($url, PHP_URL_PATH);
    $host = wp_parse_url($url, PHP_URL_HOST);
    if ($host && $host !== wp_parse_url(home_url(), PHP_URL_HOST)) {
        return false;
    }
    $req = wp_parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
    return trailingslashit((string) $path) === trailingslashit((string) $req);
}

/** Navegação principal com mega menus. */
function orvya_tr_primary_nav(): string
{
    $tree = orvya_tr_menu_tree('primary');
    if (!$tree) {
        return '';
    }
    $html = '<ul class="tr-nav__list">';
    foreach ($tree as $n => $node) {
        $item = $node['item'];
        if (!$node['children']) {
            $html .= '<li class="tr-nav__item"><a class="tr-nav__link"' . orvya_tr_link_attrs($item) . '>' . esc_html($item->title) . '</a></li>';
            continue;
        }
        $pid = 'tr-mega-' . sanitize_title($item->title ?: (string) $n);
        $cols = [];
        $highlight = null;
        $overview = null;
        foreach ($node['children'] as $child) {
            $ci = $child['item'];
            $cls = orvya_tr_item_classes($ci);
            if (in_array('tr-highlight', $cls, true)) {
                $highlight = $ci;
            } elseif (in_array('tr-overview', $cls, true)) {
                $overview = $ci;
            } else {
                $cols[] = $child;
            }
        }
        $html .= '<li class="tr-nav__item tr-nav__item--mega">';
        $html .= '<button class="tr-nav__link" type="button" aria-expanded="false" aria-controls="' . esc_attr($pid) . '" data-tr-mega>' . esc_html($item->title) . orvya_tr_chevron(16) . '</button>';
        $html .= '<div class="tr-mega" id="' . esc_attr($pid) . '" data-tr-panel><div class="tr-mega__inner' . ($highlight ? ' has-highlight' : '') . '">';
        $html .= '<div class="tr-mega__cols" style="--cols:' . max(1, count($cols)) . '">';
        foreach ($cols as $col) {
            $ci = $col['item'];
            $links = $col['children'];
            $html .= '<div class="tr-mega__col">';
            if ($links) {
                $html .= '<p class="tr-mega__label">' . esc_html($ci->title) . '</p><ul class="tr-mega__list">';
                foreach ($links as $l) {
                    $li = $l['item'];
                    $icon = orvya_tr_item_icon($li);
                    $html .= '<li><a class="tr-mega__item"' . orvya_tr_link_attrs($li) . '>';
                    $html .= '<span class="tr-mega__icon">' . ($icon ? orvya_tr_icon($icon, 22) : orvya_tr_arrow(18)) . '</span>';
                    $html .= '<span class="tr-mega__text"><strong>' . esc_html($li->title) . '</strong>';
                    if (trim((string) $li->description) !== '') {
                        $html .= '<small>' . esc_html($li->description) . '</small>';
                    }
                    $html .= '</span></a></li>';
                }
                $html .= '</ul>';
            } else {
                $html .= '<a class="tr-mega__item"' . orvya_tr_link_attrs($ci) . '><span class="tr-mega__text"><strong>' . esc_html($ci->title) . '</strong></span></a>';
            }
            $html .= '</div>';
        }
        $html .= '</div>';
        if ($highlight) {
            $icon = orvya_tr_item_icon($highlight);
            $html .= '<a class="tr-mega__highlight"' . orvya_tr_link_attrs($highlight) . '>';
            $html .= '<span class="tr-mega__hl-glow" aria-hidden="true"></span>';
            if ($icon) {
                $html .= '<span class="tr-mega__hl-icon">' . orvya_tr_icon($icon, 26) . '</span>';
            }
            $html .= '<strong>' . esc_html($highlight->title) . '</strong>';
            if (trim((string) $highlight->description) !== '') {
                $html .= '<span>' . esc_html($highlight->description) . '</span>';
            }
            $html .= '<span class="tr-mega__hl-go">Acessar ' . orvya_tr_arrow(16) . '</span></a>';
        }
        if ($overview) {
            $html .= '<div class="tr-mega__foot"><a class="tr-link-arrow"' . orvya_tr_link_attrs($overview) . '>' . esc_html($overview->title) . ' <i>' . orvya_tr_arrow(16) . '</i></a></div>';
        }
        $html .= '</div></div></li>';
    }
    return $html . '</ul>';
}

/** Barra superior (links pequenos acima do header). */
function orvya_tr_utility_nav(bool $skip_app = false): string
{
    $tree = orvya_tr_menu_tree('utility');
    $html = '';
    foreach ($tree as $node) {
        $item = $node['item'];
        if ($skip_app && str_contains((string) $item->url, 'app.orvya.net')) {
            continue; // Na gaveta do celular, "Fazer login" já aparece como botão.
        }
        $external = !empty($item->target) || (wp_parse_url((string) $item->url, PHP_URL_HOST) && !str_contains((string) $item->url, (string) wp_parse_url(home_url(), PHP_URL_HOST)) && !str_contains((string) $item->url, 'app.orvya.net'));
        $html .= '<a class="tr-utility__link"' . orvya_tr_link_attrs($item) . '>' . esc_html($item->title) . ($external ? ' <span aria-hidden="true">↗</span>' : '') . '</a>';
    }
    return $html;
}

/** Colunas de links do rodapé. */
function orvya_tr_footer_cols(): string
{
    $html = '';
    foreach (orvya_tr_menu_tree('footer') as $node) {
        $item = $node['item'];
        $html .= '<nav class="tr-foot__col" aria-label="' . esc_attr($item->title) . '"><h2 class="tr-foot__title">' . esc_html($item->title) . '</h2><ul>';
        foreach ($node['children'] as $child) {
            $ci = $child['item'];
            $html .= '<li><a' . orvya_tr_link_attrs($ci) . '>' . esc_html($ci->title) . '</a></li>';
        }
        $html .= '</ul></nav>';
    }
    return $html;
}

/** Links legais do rodapé. */
function orvya_tr_legal_nav(): string
{
    $html = '';
    foreach (orvya_tr_menu_tree('legal') as $node) {
        $html .= '<a' . orvya_tr_link_attrs($node['item']) . '>' . esc_html($node['item']->title) . '</a>';
    }
    return $html;
}
