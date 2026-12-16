<?php
/**
 * Artigo: cabeçalho com trilha, título e linha de apoio; texto com sumário lateral; temas e chamada final.
 */
if (!defined('ABSPATH')) {
    exit;
}
$post    = get_post();
$is_post = $post->post_type === 'post';
$eyebrow = orvya_tr_meta('orvya_eyebrow');
$lede    = orvya_tr_meta('orvya_lede');
$content = apply_filters('the_content', get_the_content());
$toc     = orvya_tr_toc($content);
?>
<header class="article-head tr-page-head">
    <div class="tr-page-head__bg" aria-hidden="true"></div>
    <div class="container">
        <?php echo orvya_tr_crumb(orvya_tr_trail_for($post)); ?>
        <div class="article-title">
            <?php if ($eyebrow !== '') : ?><p class="eyebrow"><?php echo esc_html($eyebrow); ?></p><?php endif; ?>
            <h1><?php echo esc_html(get_the_title()); ?></h1>
            <?php if ($lede !== '') : ?><p class="lede"><?php echo esc_html($lede); ?></p><?php endif; ?>
            <?php if ($is_post) : ?>
                <p class="byline">Por <a href="<?php echo esc_url(get_author_posts_url((int) $post->post_author)); ?>"><?php echo esc_html(get_the_author_meta('display_name', (int) $post->post_author)); ?></a><span>·</span><time datetime="<?php echo esc_attr(get_the_date('c')); ?>"><?php echo esc_html(get_the_date('j \d\e F \d\e Y')); ?></time></p>
            <?php elseif (orvya_tr_meta('orvya_byline') !== '') : ?>
                <?php echo wp_kses_post(orvya_tr_local_urls(orvya_tr_meta('orvya_byline'))); ?>
            <?php endif; ?>
        </div>
    </div>
</header>
<div class="container archive-content">
    <div class="reading-grid<?php echo $toc === '' ? ' single' : ''; ?>">
        <article class="prose"><?php echo $content; ?></article>
        <?php echo $toc; ?>
    </div>
    <?php if ($is_post) :
        $cats = get_the_category();
        $blog = (int) get_option('page_for_posts'); ?>
        <div class="article-tags"><strong>Temas deste artigo</strong><?php foreach ($cats as $c) : ?><a href="<?php echo esc_url(get_category_link($c)); ?>"><?php echo esc_html($c->name); ?></a><?php endforeach; ?><a href="<?php echo esc_url($blog ? get_permalink($blog) : home_url('/blog/')); ?>">Ver todos os artigos</a></div>
    <?php endif; ?>
    <?php echo do_shortcode(orvya_tr_local_urls(orvya_tr_meta('orvya_after'))); ?>
</div>
<?php
if ($is_post) {
    $cats = wp_get_post_categories($post->ID);
    $related = get_posts(['numberposts' => 3, 'post__not_in' => [$post->ID], 'category__in' => $cats]);
    if (count($related) < 3) {
        $more = get_posts(['numberposts' => 3 - count($related), 'post__not_in' => array_merge([$post->ID], wp_list_pluck($related, 'ID'))]);
        $related = array_merge($related, $more);
    }
    if ($related) : ?>
        <section class="tr-section tr-related" aria-labelledby="tr-related-title">
            <div class="container">
                <div class="tr-head tr-head--left"><h2 id="tr-related-title" class="tr-title">Leia também</h2></div>
                <div class="tr-post-grid"><?php foreach ($related as $r) { echo orvya_tr_post_card($r); } ?></div>
            </div>
        </section>
    <?php endif;
}
echo do_shortcode(orvya_tr_local_urls(orvya_tr_meta('orvya_after_outer')));
