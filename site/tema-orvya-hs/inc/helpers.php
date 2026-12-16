<?php
/**
 * Funções auxiliares de apresentação.
 */

if (!defined('ABSPATH')) {
    exit;
}

/** Endereço do sprite de ícones do Orvya empacotado no tema. */
function orvya_tr_sprite(): string
{
    return get_template_directory_uri() . '/assets/img/hs-icons.svg';
}

/** Ícone do sprite do Orvya (ids "oi-*"). */
function orvya_tr_icon(string $id, int $size = 20, string $class = 'icon'): string
{
    $id = preg_replace('/[^a-z0-9-]/', '', strtolower($id));
    if ($id === '') {
        return '';
    }
    return sprintf(
        '<svg class="%1$s" width="%2$d" height="%2$d" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="%3$s#%4$s" width="24" height="24"></use></svg>',
        esc_attr($class),
        $size,
        esc_url(orvya_tr_sprite()),
        esc_attr($id)
    );
}

/** Seta usada nos botões e links no estilo do layout. */
function orvya_tr_arrow(int $size = 18): string
{
    return '<svg width="' . $size . '" height="' . $size . '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

function orvya_tr_chevron(int $size = 16): string
{
    return '<svg class="tr-chevron" width="' . $size . '" height="' . $size . '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

/** Lê um metadado do Orvya do objeto atual (ou de um post informado). */
function orvya_tr_meta(string $key, ?int $post_id = null): string
{
    $post_id = $post_id ?: get_the_ID();
    return $post_id ? (string) get_post_meta($post_id, $key, true) : '';
}

/** Modelo do conteúdo: home, article, sections ou blog. */
function orvya_tr_template(?int $post_id = null): string
{
    $post_id = $post_id ?: (is_singular() ? get_queried_object_id() : 0);
    if (!$post_id) {
        return '';
    }
    $tpl = (string) get_post_meta($post_id, 'orvya_template', true);
    if ($tpl === '' && get_post_type($post_id) === 'post') {
        $tpl = 'article';
    }
    return $tpl;
}

function orvya_tr_json_meta(string $key): array
{
    if (!is_singular()) {
        return [];
    }
    $v = json_decode((string) get_post_meta(get_queried_object_id(), $key, true), true);
    return is_array($v) ? $v : [];
}

/** Folhas de estilo específicas da página atual (como no orvya.net). */
function orvya_tr_page_styles(): array
{
    if (is_front_page()) {
        return ['home', 'captain'];
    }
    return array_values(array_intersect(orvya_tr_json_meta('orvya_styles'), ['home', 'pricing', 'planos', 'tool', 'api', 'cobertura', 'captain']));
}

/** Scripts específicos da página atual: video, tools, pricing, home. */
function orvya_tr_page_scripts(): array
{
    if (is_front_page()) {
        return ['video', 'home'];
    }
    return array_values(array_intersect(orvya_tr_json_meta('orvya_scripts'), ['video', 'tools', 'pricing', 'home']));
}

/** Páginas que abrem com herói escuro usam o header transparente com texto claro. */
function orvya_tr_dark_head(): bool
{
    return is_singular() && get_post_meta(get_queried_object_id(), 'orvya_dark_head', true) === '1';
}

/** Links internos importados do orvya.net apontam para a raiz do site atual. */
function orvya_tr_local_urls(string $html): string
{
    $html = str_replace('/_astro/interface.BiVxwsbT.svg', wp_make_link_relative(orvya_tr_sprite()), $html);
    return str_replace(['href="https://orvya.net/', "href='https://orvya.net/"], ['href="' . esc_url(home_url('/')), "href='" . esc_url(home_url('/'))], $html);
}

/**
 * Trilha de navegação no formato do orvya.net (Início › seção › página).
 *
 * @param array $trail Lista de [rótulo, url]; o último item é a página atual.
 */
function orvya_tr_crumb(array $trail): string
{
    $sep = orvya_tr_icon('oi-chevron-direita', 12);
    $html = '<nav aria-label="Caminho da página" class="crumb"><ol>';
    $html .= '<li><a href="' . esc_url(home_url('/')) . '">Início</a></li>';
    $last = count($trail) - 1;
    foreach ($trail as $i => [$label, $url]) {
        $html .= '<li>' . $sep;
        if ($i === $last || !$url) {
            $html .= '<span aria-current="page">' . esc_html($label) . '</span>';
        } else {
            $html .= '<a href="' . esc_url($url) . '">' . esc_html($label) . '</a>';
        }
        $html .= '</li>';
    }
    return $html . '</ol></nav>';
}

/** Trilha da página ou do artigo atual. */
function orvya_tr_trail_for(WP_Post $post): array
{
    $trail = [];
    if ($post->post_type === 'post') {
        $blog = (int) get_option('page_for_posts');
        $trail[] = [$blog ? get_the_title($blog) : 'Blog', $blog ? get_permalink($blog) : home_url('/blog/')];
    } else {
        foreach (array_reverse(get_post_ancestors($post)) as $anc) {
            $anc_post = get_post($anc);
            if ($anc_post && $anc_post->post_status === 'publish') {
                $trail[] = [get_the_title($anc_post), get_permalink($anc_post)];
            }
        }
    }
    $label = (string) get_post_meta($post->ID, 'orvya_crumb', true);
    $trail[] = [$label !== '' ? $label : get_the_title($post), ''];
    return $trail;
}

/** Sumário a partir dos H2 com id do conteúdo. */
function orvya_tr_toc(string $content): string
{
    if (!preg_match_all('/<h2\b[^>]*\bid="([^"]+)"[^>]*>(.*?)<\/h2>/is', $content, $m, PREG_SET_ORDER)) {
        return '';
    }
    $links = '';
    foreach ($m as $h) {
        $links .= '<a href="#' . esc_attr($h[1]) . '">' . esc_html(wp_strip_all_tags($h[2])) . '</a>';
    }
    return '<aside class="toc"><strong>Nesta página</strong><nav aria-label="Seções desta página">' . $links . '</nav></aside>';
}

/** Ilustração do Orvya associada a cada tema do blog. */
function orvya_tr_category_art(string $slug): string
{
    $map = [
        'agenda-e-prazos'           => 'calendar',
        'clientes-e-atendimentos'   => 'matters',
        'escolha-do-software'       => 'search',
        'gestao-de-processos'       => 'matters',
        'gestao-financeira'         => 'finance',
        'gestao-juridica'           => 'calculations',
        'organizacao-do-escritorio' => 'calendar',
        'planos-e-contratacao'      => 'finance',
        'publicacoes'               => 'search',
        'seguranca-e-equipe'        => 'lock',
        'tecnologia-na-advocacia'   => 'calculations',
    ];
    $file = $map[$slug] ?? 'matters';
    return get_template_directory_uri() . '/assets/img/ilustracoes/' . $file . '.svg';
}

/** Card de artigo no estilo dos cards de blog do layout. */
function orvya_tr_post_card(WP_Post $post, string $heading = 'h3'): string
{
    $cats = get_the_category($post->ID);
    $cat = $cats ? $cats[0] : null;
    $excerpt = has_excerpt($post) ? get_the_excerpt($post) : wp_trim_words(wp_strip_all_tags($post->post_content), 26);
    $date = get_the_date('j \d\e F \d\e Y', $post);
    ob_start();
    ?>
    <a class="tr-post-card tr-reveal" href="<?php echo esc_url(get_permalink($post)); ?>">
        <span class="tr-post-card__art" aria-hidden="true"><img src="<?php echo esc_url(orvya_tr_category_art($cat ? $cat->slug : '')); ?>" alt="" width="200" height="150" loading="lazy" decoding="async"></span>
        <span class="tr-post-card__body">
            <?php if ($cat) : ?><span class="tr-post-card__cat"><?php echo esc_html($cat->name); ?></span><?php endif; ?>
            <<?php echo $heading; ?> class="tr-post-card__title"><?php echo esc_html(get_the_title($post)); ?></<?php echo $heading; ?>>
            <span class="tr-post-card__excerpt"><?php echo esc_html($excerpt); ?></span>
            <span class="tr-post-card__foot"><time datetime="<?php echo esc_attr(get_the_date('c', $post)); ?>"><?php echo esc_html($date); ?></time><span class="tr-post-card__more">Ler artigo <?php echo orvya_tr_arrow(16); ?></span></span>
        </span>
    </a>
    <?php
    return (string) ob_get_clean();
}

/** Abas de temas do blog (Todos + categorias). */
function orvya_tr_topic_links(?int $current_cat = null): string
{
    $blog = (int) get_option('page_for_posts');
    $all_url = $blog ? get_permalink($blog) : home_url('/blog/');
    $html = '<nav class="topic-links tr-topic-tabs" aria-label="Temas do blog">';
    $html .= '<a href="' . esc_url($all_url) . '"' . ($current_cat ? '' : ' aria-current="page"') . '>Todos</a>';
    $cats = get_categories(['hide_empty' => true, 'orderby' => 'name', 'order' => 'ASC']);
    foreach ($cats as $c) {
        if ($c->slug === 'sem-categoria' || $c->slug === 'uncategorized') {
            continue;
        }
        $cur = $current_cat === (int) $c->term_id ? ' aria-current="page"' : '';
        $html .= '<a href="' . esc_url(get_category_link($c)) . '"' . $cur . '>' . esc_html($c->name) . '</a>';
    }
    return $html . '</nav>';
}

/** Faixa de chamada final (action band) usada nas listagens: a mesma da página do blog. */
function orvya_tr_blog_action_band(): string
{
    $blog = (int) get_option('page_for_posts');
    $html = $blog ? (string) get_post_meta($blog, 'orvya_after_outer', true) : '';
    if ($html === '') {
        $html = '<section class="action-band"><div class="container"><div><h2>Experimente o Orvya no seu escritório.</h2><p>Comece sem cartão de crédito.</p></div><a class="button" data-cta="trial" href="https://app.orvya.net/signup">Comece gratuitamente</a></div></section>';
    }
    return orvya_tr_local_urls($html);
}

/** Paginação no formato do orvya.net (números). */
function orvya_tr_pagination(): string
{
    global $wp_query;
    $total = (int) $wp_query->max_num_pages;
    if ($total < 2) {
        return '';
    }
    $current = max(1, (int) get_query_var('paged'));
    $html = '<nav class="pagination tr-pagination" aria-label="Paginação">';
    for ($i = 1; $i <= $total; $i++) {
        $cur = $i === $current ? ' aria-current="page"' : '';
        $html .= '<a href="' . esc_url(get_pagenum_link($i)) . '"' . $cur . '>' . $i . '</a>';
    }
    return $html . '</nav>';
}
