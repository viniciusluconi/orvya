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
}
