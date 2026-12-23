<?php
/**
 * Listagem de artigos (blog, temas e autor) e do resultado da busca, com cabeçalho, abas de temas, cards e paginação.
 *
 * @var array $args eyebrow, title, lede, trail, heading, current_cat, empty
 */
if (!defined('ABSPATH')) {
    exit;
}
$a = wp_parse_args($args ?? [], ['eyebrow' => 'Conteúdos do Orvya', 'title' => 'Blog', 'lede' => '', 'trail' => [], 'heading' => 'Artigos', 'current_cat' => null, 'empty' => 'Nenhum artigo encontrado.']);
?>
<header class="index-intro tr-page-head">
    <div class="tr-page-head__bg" aria-hidden="true"></div>
    <div class="container">
        <?php echo orvya_tr_crumb($a['trail']); ?>
        <div class="index-title">
            <?php if ($a['eyebrow'] !== '') : ?><p class="eyebrow"><?php echo esc_html($a['eyebrow']); ?></p><?php endif; ?>
            <h1><?php echo esc_html($a['title']); ?></h1>
            <?php if ($a['lede'] !== '') : ?><p class="lede"><?php echo esc_html($a['lede']); ?></p><?php endif; ?>
        </div>
    </div>
</header>
<section class="container section tr-blog-list">
    <?php echo orvya_tr_topic_links($a['current_cat']); ?>
    <h2 class="tr-blog-list__title"><?php echo esc_html($a['heading']); ?></h2>
    <?php if (have_posts()) : ?>
        <div class="tr-post-grid">
            <?php while (have_posts()) { the_post(); echo orvya_tr_post_card(get_post()); } ?>
        </div>
        <?php echo orvya_tr_pagination(); ?>
    <?php else : ?>
        <p class="lede"><?php echo esc_html($a['empty']); ?></p>
    <?php endif; ?>
</section>
<?php echo do_shortcode(orvya_tr_blog_action_band());
