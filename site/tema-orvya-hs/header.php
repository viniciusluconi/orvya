<?php
/**
 * Cabeçalho: barra utilitária (rola junto), barra principal fixa com menu em painéis e o par de chamadas
 * (Comece grátis / Ver planos), e gaveta em tela cheia no celular.
 */
if (!defined('ABSPATH')) {
    exit;
}
$img = get_template_directory_uri() . '/assets/img/';
?><!doctype html>
<html <?php language_attributes(); ?>>
<head>
<meta charset="<?php bloginfo('charset'); ?>">
<meta name="viewport" content="width=device-width, initial-scale=1">
<?php wp_head(); ?>
</head>
<body <?php body_class('hs-site'); ?>>
<?php wp_body_open(); ?>
<a class="hs-skip" href="#principal">Ir para o conteúdo</a>
<header class="hs-header" data-hs-header>
    <div class="hs-utility">
        <div class="hs-container hs-utility__inner">
            <nav class="hs-utility__group" aria-label="Atendimento"><?php echo orvya_hs_utility_links('left'); ?></nav>
            <nav class="hs-utility__group" aria-label="Conta"><?php echo orvya_hs_utility_links('right'); ?></nav>
        </div>
    </div>
    <div class="hs-bar" data-hs-bar>
        <div class="hs-container hs-bar__inner">
            <a class="hs-brand" href="<?php echo esc_url(home_url('/')); ?>" aria-label="Orvya, página inicial">
                <img class="hs-brand__logo" src="<?php echo esc_url($img . 'orvya-logo-azul.svg'); ?>" alt="Orvya" width="112" height="32">
                <img class="hs-brand__mark" src="<?php echo esc_url($img . 'orvya-icone-app-branco.svg'); ?>" alt="" width="40" height="40" aria-hidden="true">
            </a>
            <nav class="hs-nav" id="hs-nav" aria-label="Menu principal" data-hs-nav>
                <div class="hs-nav__scroller">
                    <form class="hs-search" role="search" action="<?php echo esc_url(home_url('/')); ?>" method="get">
                        <label class="screen-reader-text" for="hs-search-input">Buscar no Orvya</label>
                        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" focusable="false"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
                        <input id="hs-search-input" type="search" name="s" placeholder="Buscar no Orvya" autocomplete="off">
                    </form>
                    <?php echo orvya_hs_primary_nav(); ?>
                    <div class="hs-nav__mobile">
                        <a class="hs-btn hs-btn--primary hs-btn--block" href="<?php echo esc_url(ORVYA_HS_SIGNUP); ?>" data-cta="trial">Comece grátis</a>
                        <a class="hs-btn hs-btn--secondary hs-btn--block" href="<?php echo esc_url(home_url('/planos/')); ?>" data-cta="plans">Ver planos</a>
                        <a class="hs-btn hs-btn--dark hs-btn--block" href="<?php echo esc_url(ORVYA_HS_LOGIN); ?>" data-cta="login">Fazer login</a>
                        <div class="hs-nav__extra"><?php echo orvya_hs_utility_links('left'); ?><a class="hs-utility__link"<?php echo orvya_hs_attrs('/sobre/'); ?>>Sobre a Orvya</a></div>
                    </div>
                </div>
            </nav>
            <div class="hs-bar__actions">
                <a class="hs-btn hs-btn--primary hs-btn--sm" href="<?php echo esc_url(ORVYA_HS_SIGNUP); ?>" data-cta="trial">Comece grátis</a>
                <a class="hs-btn hs-btn--secondary hs-btn--sm hs-hide-mobile" href="<?php echo esc_url(home_url('/planos/')); ?>" data-cta="plans">Ver planos</a>
                <button class="hs-burger" type="button" aria-expanded="false" aria-controls="hs-nav" aria-label="Abrir menu" data-hs-burger><span></span><span></span><span></span></button>
            </div>
        </div>
    </div>
</header>
<div class="hs-overlay" data-hs-overlay aria-hidden="true"></div>
<main id="principal" tabindex="-1">
