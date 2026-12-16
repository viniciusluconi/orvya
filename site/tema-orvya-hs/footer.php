<?php
/**
 * Rodapé escuro: colunas de links, aplicativos, redes sociais centralizadas, logo, direitos e links legais.
 */
if (!defined('ABSPATH')) {
    exit;
}
$img = get_template_directory_uri() . '/assets/img/';
$social = [
    ['https://www.instagram.com/orvyabr', 'Orvya no Instagram', 'oi-instagram'],
    ['https://www.youtube.com/@orvyabr', 'Orvya no YouTube', 'oi-youtube'],
    ['mailto:contato@orvya.net', 'Enviar e-mail para contato@orvya.net', 'oi-envelope'],
];
$legal = [
    ['Termos de uso', '/termos/'],
    ['Privacidade', '/privacidade/'],
    ['Cookies', '/cookies/'],
    ['Segurança', '/seguranca/'],
];
?>
</main>
<footer class="hs-foot">
    <div class="hs-container">
        <div class="hs-foot__cols">
            <?php foreach (orvya_hs_footer_cols() as $i => $col) : ?>
                <div class="hs-foot__col<?php echo $col[2] > 1 ? ' hs-foot__col--wide' : ''; ?>">
                    <details class="hs-foot__group" open>
                        <summary class="hs-foot__title"><?php echo esc_html($col[0]); ?></summary>
                        <?php echo orvya_hs_footer_list($col[1], $col[2]); ?>
                    </details>
                    <?php if (!empty($col[3])) : ?>
                        <details class="hs-foot__group" open>
                            <summary class="hs-foot__title"><?php echo esc_html($col[3][0]); ?></summary>
                            <?php echo orvya_hs_footer_list($col[3][1]); ?>
                        </details>
                    <?php endif; ?>
                </div>
            <?php endforeach; ?>
        </div>
        <div class="hs-foot__apps">
            <p>Orvya para iPhone e Android, com a mesma conta da versão web.</p>
            <?php get_template_part('parts/store-buttons'); ?>
        </div>
        <div class="hs-foot__social" role="group" aria-label="Redes sociais e e-mail da Orvya">
            <span aria-hidden="true"></span>
            <div class="hs-foot__icons">
                <?php foreach ($social as [$url, $label, $icon]) : ?>
                    <a href="<?php echo esc_url($url); ?>" aria-label="<?php echo esc_attr($label); ?>"<?php echo str_starts_with($url, 'http') ? ' rel="me noopener" target="_blank"' : ''; ?>><?php echo orvya_tr_icon($icon, 24); ?></a>
                <?php endforeach; ?>
            </div>
            <span aria-hidden="true"></span>
        </div>
        <div class="hs-foot__base">
            <a class="hs-foot__logo" href="<?php echo esc_url(home_url('/')); ?>" aria-label="Orvya, início"><img src="<?php echo esc_url($img . 'orvya-logo-branco.svg'); ?>" alt="Orvya" width="104" height="30" loading="lazy"></a>
            <p class="hs-foot__copy">© <?php echo esc_html(wp_date('Y')); ?> Orvya Digital Ltda. · CNPJ 69.553.603/0001-17</p>
            <nav class="hs-foot__legal" aria-label="Links legais">
                <?php foreach ($legal as [$label, $url]) : ?>
                    <a<?php echo orvya_hs_attrs($url); ?>><?php echo esc_html($label); ?></a>
                <?php endforeach; ?>
                <button type="button" data-consent-open>Preferências de privacidade</button>
            </nav>
        </div>
    </div>
</footer>
<?php get_template_part('parts/cookie-prefs'); ?>
<?php wp_footer(); ?>
</body>
</html>
