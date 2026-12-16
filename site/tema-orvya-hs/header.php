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
                    <?php echo orvya_hs_primary_nav(); ?>
                    <div class="hs-nav__mobile">
                        <a class="hs-btn hs-btn--primary hs-btn--block" href="<?php echo esc_url(ORVYA_HS_SIGNUP); ?>" data-cta="trial">Comece grátis</a>
                        <a class="hs-btn hs-btn--secondary hs-btn--block" href="<?php echo esc_url(home_url('/planos/')); ?>" data-cta="plans">Ver planos</a>
                        <a class="hs-btn hs-btn--dark hs-btn--block" href="<?php echo esc_url(ORVYA_HS_LOGIN); ?>" data-cta="login">Fazer login</a>
                        <div class="hs-nav__extra"><?php echo orvya_hs_utility_links('left'); ?></div>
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
