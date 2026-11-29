<?php

namespace Tests\Feature\Revisao;

use App\Core\Services\MailTemplates;
use Tests\TestCase;

/** Rodapé comum dos e-mails depois da remoção do assistente Otto: o atendimento é por e-mail. */
class MailTemplatesTest extends TestCase
{
    public function test_rodape_indica_o_suporte_por_email_e_nao_o_chat_removido(): void
    {
        $html = MailTemplates::mailTemplate('alerts.dailyDigest', 'Seus compromissos do dia', '<p>Olá.</p>', ['label' => 'Abrir agenda', 'url' => 'https://app.exemplo/app/calendar']);
        $text = MailTemplates::mailText($html);

        foreach ([$html, $text] as $content) {
            $this->assertStringNotContainsString('suporte por IA', $content);
            $this->assertStringNotContainsString('/app/support', $content);
            $this->assertStringNotContainsString('assistente', $content);
        }
        $this->assertStringContainsString('Precisa de ajuda? Escreva para <a href="mailto:suporte@orvya.net"', $html);
        $this->assertStringContainsString('Precisa de ajuda? Escreva para suporte@orvya.net', $text);
    }

    /** Template base da identidade visual: cabeçalho, destaque em Marinho, mensagem, segurança e rodapé fixo. */
    public function test_template_base_da_identidade_visual(): void
    {
        $html = MailTemplates::mailTemplate('password.reset', 'Redefina sua senha', '<p>Olá, Ana.</p><p>Texto.</p>', ['label' => 'Redefinir senha', 'url' => 'https://app.exemplo/reset/abc']);

        $this->assertStringContainsString('cid:'.MailTemplates::MAIL_LOGO_CID, $html);
        // O destaque sobre Marinho não tem ícone: o título abre o bloco.
        $this->assertStringNotContainsString('orvya-icone-', $html);
        // Destaque em Marinho com o botão em Céu e texto Marinho, com o raio de 8 px do design system nos quatro cantos e o
        // texto dos botões com fundo do app (14 px, Medium, sem caixa alta).
        $this->assertStringContainsString('bgcolor="#2B2B2B"', $html);
        $this->assertStringContainsString('background-color:#79B0E7;border:1px solid #79B0E7;border-radius:8px;color:#2B2B2B', $html);
        $this->assertStringContainsString("font-family:'Orvya Sans', -apple-system, BlinkMacSystemFont, Roboto, sans-serif;font-size:14px;line-height:16px;font-weight:500", $html);
        $this->assertStringContainsString("font-family:'Orvya Sans', -apple-system, BlinkMacSystemFont, Roboto, sans-serif;font-size:28px;line-height:34px;font-weight:400", $html);
        $this->assertStringContainsString('@font-face{font-family:\'Orvya Sans\';font-weight:100 900;font-style:normal;src:url("'.config('orvya.app_url').'/assets/fonts/orvya-sans/orvya-sans-1.1-variable.woff2")', $html);
        $this->assertStringContainsString('@font-face{font-family:\'Orvya Sans\';font-weight:100 900;font-style:italic;src:url("'.config('orvya.app_url').'/assets/fonts/orvya-sans/orvya-sans-1.1-italic-variable.woff2")', $html);
        $this->assertDoesNotMatchRegularExpression('/\b(Inter|Outfit|Segoe|Helvetica|Arial)\b/', $html);
        $this->assertStringContainsString('<p class="email-greeting"', $html);
        $this->assertStringContainsString('Por segurança, o Orvya nunca pede sua senha por e-mail.', $html);
        $this->assertStringContainsString('Copyright © '.now('America/Sao_Paulo')->year.' Orvya Digital Ltda. Todos os direitos reservados.', $html);
        $this->assertStringContainsString('R. Cuiabá 4624 Centro, Cascavel - PR, CEP 85805-025', $html);
        // A alternativa textual não repete o endereço do botão.
        $this->assertSame(1, substr_count(MailTemplates::mailText($html), 'https://app.exemplo/reset/abc'));
    }

    public function test_imagens_do_template_existem_e_o_destaque_nao_tem_icone(): void
    {
        $alert = MailTemplates::mailTemplate('alert.PUBLICATION', 'Nova publicação disponível', '<p>Há uma atualização.</p>', ['label' => 'Ver notificações', 'url' => 'https://app.exemplo/app/alerts']);
        $images = MailTemplates::inlineImages($alert);

        $this->assertEqualsCanonicalizing([MailTemplates::MAIL_LOGO_CID, 'orvya-seguranca@orvya.net', 'orvya-simbolo@orvya.net'], array_keys($images));
        foreach ($images as $path) {
            $this->assertFileExists($path);
        }
        $this->assertStringContainsString('/app/profile/notifications', $alert);
        $this->assertStringNotContainsString('orvya-icone-', MailTemplates::mailTemplate('alerts.dailyDigest', 'Seus compromissos do dia', '<p>Olá.</p>'));
        $this->assertStringNotContainsString('orvya-icone-', MailTemplates::mailTemplate('invoice-paid', 'Pagamento confirmado', '<p>Olá.</p>'));
        // Content-ID desconhecido não vira anexo.
        $this->assertSame([], MailTemplates::inlineImages('<img src="cid:orvya-icone-inexistente@orvya.net">'));
    }

    /** Política de Privacidade e Termos de Uso ficam no site, fora do app: o rodapé usa os endereços de config/brand.php. */
    public function test_rodape_leva_os_textos_legais_ao_site(): void
    {
        config()->set('brand.links.privacy', 'https://site.exemplo/privacidade');
        config()->set('brand.links.terms', 'https://site.exemplo/termos');
        config()->set('orvya.app_url', 'https://app.exemplo');
        $html = MailTemplates::mailTemplate('password.reset', 'Redefina sua senha', '<p>Olá, Ana.</p>');

        $this->assertStringContainsString('<a href="https://site.exemplo/privacidade"', $html);
        $this->assertStringContainsString('<a href="https://site.exemplo/termos"', $html);
        $this->assertStringNotContainsString('https://app.exemplo/privacidade', $html);
        $this->assertStringNotContainsString('https://app.exemplo/termos', $html);
    }
}
