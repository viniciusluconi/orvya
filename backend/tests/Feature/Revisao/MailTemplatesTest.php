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

    /** Layout corporativo: sem fundos, quadros ou ícones; só o botão tem cor. */
    public function test_layout_sem_fundos_com_botao_depois_da_mensagem(): void
    {
        $html = MailTemplates::mailTemplate('password.reset', 'Redefina sua senha', '<p>Olá, Ana.</p><p>Texto.</p>'.MailTemplates::mailCode('482915').MailTemplates::mailDetails([['Valor', 'R$ 10,00']]).MailTemplates::mailNotification(['title' => 'Aviso']), ['label' => 'Redefinir senha', 'url' => 'https://app.exemplo/reset/abc']);

        // O único fundo além do branco da página é o do botão.
        preg_match_all('/(?:background(?:-color)?:|bgcolor=")\s*(#[0-9A-Fa-f]{6})/', $html, $found);
        $this->assertEqualsCanonicalizing(['#FFFFFF', '#206ACA'], array_values(array_unique($found[1])));
        $this->assertStringContainsString("font-family:'Inter', -apple-system, BlinkMacSystemFont, Roboto, sans-serif;font-size:14px;line-height:16px;font-weight:500", $html);
        $this->assertStringContainsString('@font-face{font-family:\'Inter\';font-weight:100 900;font-style:normal;src:url("'.config('orvya.app_url').'/assets/fonts/inter/inter-4.1-variable.woff2")', $html);
        $this->assertDoesNotMatchRegularExpression('/\b(Commissioner|Outfit|Segoe|Helvetica|Arial)\b/', $html);
        $this->assertLessThan(strpos($html, '>Redefinir senha<'), strpos($html, 'Texto.'));
        $this->assertStringContainsString('Por segurança, o Orvya nunca pede sua senha por e-mail.', $html);
        $this->assertStringContainsString('© '.now('America/Sao_Paulo')->year.' Orvya Digital Ltda.</p>', $html);
        $this->assertStringNotContainsString('Cuiabá', $html);
        // A alternativa textual não repete o endereço do botão.
        $this->assertSame(1, substr_count(MailTemplates::mailText($html), 'https://app.exemplo/reset/abc'));
    }

    public function test_endereco_do_aplicativo_fica_fora_do_rodape(): void
    {
        config()->set('orvya.app_url', 'https://app.exemplo');
        foreach (['invoice-paid', 'password.reset', 'smtp.test'] as $id) {
            $text = MailTemplates::mailText(MailTemplates::mailTemplate($id, 'Título', '<p>Olá.</p>'));
            $this->assertStringNotContainsString('app.exemplo', $text, $id);
        }
    }

    /** O endereço do botão por extenso só aparece nos e-mails que dependem do link. */
    public function test_endereco_do_botao_por_extenso_so_nos_emails_de_acesso(): void
    {
        $cta = ['label' => 'Abrir', 'url' => 'https://app.exemplo/x'];
        foreach (['password.reset', 'login-code', 'membership.invite', 'portal.invite', 'superadmin.invite'] as $id) {
            $this->assertStringContainsString('Se o botão não funcionar', MailTemplates::mailTemplate($id, 'Título', '<p>Olá.</p>', $cta), $id);
        }
        foreach (['invoice-created', 'alerts.dailyDigest', 'alert.PUBLICATION'] as $id) {
            $this->assertStringNotContainsString('Se o botão não funcionar', MailTemplates::mailTemplate($id, 'Título', '<p>Olá.</p>', $cta), $id);
        }
    }

    public function test_so_o_logo_e_embutido(): void
    {
        $alert = MailTemplates::mailTemplate('alert.PUBLICATION', 'Nova publicação disponível', '<p>Há uma atualização.</p>', ['label' => 'Ver notificações', 'url' => 'https://app.exemplo/app/alerts']);
        $images = MailTemplates::inlineImages($alert);

        $this->assertSame([MailTemplates::MAIL_LOGO_CID], array_keys($images));
        $this->assertFileExists($images[MailTemplates::MAIL_LOGO_CID]);
        $this->assertStringContainsString('/app/profile/notifications', $alert);
        // As mensagens do layout anterior, já gravadas na fila, continuam com as imagens delas.
        $this->assertCount(2, MailTemplates::inlineImages('<img src="cid:orvya-simbolo@orvya.net"><img src="cid:orvya-seguranca@orvya.net">'));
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

    /** A página do link de descadastro usa os mesmos cinzas do e-mail de onde a pessoa vem. */
    public function test_pagina_do_descadastro_tem_os_cinzas_do_email(): void
    {
        $html = (string) $this->get('/api/v1/email/unsubscribe')->assertStatus(400)->getContent();
        $theme = MailTemplates::theme();

        $this->assertStringContainsString('sans-serif;color:'.$theme['text'].'}', $html);
        $this->assertStringContainsString('.muted{color:'.$theme['muted'].';', $html);
    }
}
