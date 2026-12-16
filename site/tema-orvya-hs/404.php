<?php
/**
 * Página não encontrada (mesmo texto do orvya.net).
 */
if (!defined('ABSPATH')) {
    exit;
}
get_header();
?>
<section class="section container error-page tr-error">
    <div>
        <p class="eyebrow">Erro 404</p>
        <h1>Página não encontrada</h1>
        <p class="lede">Confira o endereço ou volte à página inicial para continuar.</p>
        <div class="actions">
            <a class="button" href="<?php echo esc_url(home_url('/')); ?>">Voltar ao início</a>
            <a class="text-link" href="https://ajuda.orvya.net/hc/orvya/pt_BR">Central de ajuda</a>
        </div>
    </div>
    <img alt="" class="error-art" decoding="async" height="160" loading="eager" src="<?php echo esc_url(get_template_directory_uri() . '/assets/img/ilustracoes/not-found.svg'); ?>" width="240">
</section>
<?php
get_footer();
