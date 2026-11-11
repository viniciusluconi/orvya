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
        $this->assertStringContainsString('cid:orvya-icone-lock@orvya.net', $html);
        // Destaque em Marinho com o botão em Céu e texto Marinho; o canto superior direito do botão é menor.
        $this->assertStringContainsString('bgcolor="#0B2236"', $html);
        $this->assertStringContainsString('background-color:#6CC6F2;border:1px solid #6CC6F2;border-radius:10px 3px 10px 10px;color:#0B2236', $html);
        $this->assertStringContainsString("font-family:'Outfit', 'Segoe UI', Helvetica, Arial, sans-serif;font-size:28px", $html);
        $this->assertStringContainsString('<p class="email-greeting"', $html);
        $this->assertStringContainsString('Por segurança, o Orvya nunca pede sua senha por e-mail.', $html);
        $this->assertStringContainsString('Copyright © '.now('America/Sao_Paulo')->year.' Orvya Digital Ltda. Todos os direitos reservados.', $html);
        $this->assertStringContainsString('R. Cuiabá 4624 Centro, Cascavel - PR, CEP 85805-025', $html);
        // A alternativa textual não repete o endereço do botão.
        $this->assertSame(1, substr_count(MailTemplates::mailText($html), 'https://app.exemplo/reset/abc'));
    }

    public function test_imagens_do_template_existem_e_o_icone_acompanha_o_modelo(): void
    {
        $alert = MailTemplates::mailTemplate('alert.PUBLICATION', 'Nova publicação disponível', '<p>Há uma atualização.</p>', ['label' => 'Ver notificações', 'url' => 'https://app.exemplo/app/alerts']);
        $images = MailTemplates::inlineImages($alert);

        $this->assertEqualsCanonicalizing([MailTemplates::MAIL_LOGO_CID, 'orvya-icone-publication@orvya.net', 'orvya-seguranca@orvya.net', 'orvya-simbolo@orvya.net'], array_keys($images));
        foreach ($images as $path) {
            $this->assertFileExists($path);
        }
        $this->assertStringContainsString('/app/profile/notifications', $alert);
        $this->assertStringContainsString('cid:orvya-icone-calendar@orvya.net', MailTemplates::mailTemplate('alerts.dailyDigest', 'Seus compromissos do dia', '<p>Olá.</p>'));
        $this->assertStringContainsString('cid:orvya-icone-money@orvya.net', MailTemplates::mailTemplate('invoice-paid', 'Pagamento confirmado', '<p>Olá.</p>'));
        $this->assertSame([], MailTemplates::inlineImages('<img src="cid:orvya-icone-inexistente@orvya.net">'));
    }
}
