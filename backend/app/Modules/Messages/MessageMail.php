<?php

namespace App\Modules\Messages;

use App\Core\Services\MailTemplates;

/**
 * E-mail de uma mensagem do escritório ao cliente: o texto escrito pela pessoa, em parágrafos, no layout dos avisos a quem
 * não tem conta no Orvya. O rodapé diz com quem falar (o escritório, não o suporte do Orvya) e leva o descadastro.
 */
final class MessageMail
{
    public const TEMPLATE = 'contact.message';

    /** @param array{name: string, email?: string|null, phone?: string|null} $office */
    public static function html(array $office, string $subject, string $body): string
    {
        $name = $office['name'];
        $reach = implode(' · ', array_filter([$office['email'] ?? null, $office['phone'] ?? null], static fn ($v) => is_string($v) && trim($v) !== ''));

        return MailTemplates::mailLayout($subject, MailTemplates::mailParagraphs($body), null, [
            'category' => 'Mensagem do escritório',
            'preheader' => mb_substr(trim(preg_replace('/\s+/u', ' ', $body) ?? ''), 0, 120),
            'reason' => 'Você recebe esta mensagem porque o escritório '.$name.' a enviou para este e-mail.',
            'note' => 'Para responder, fale com o escritório '.$name.($reach !== '' ? " ($reach)" : '').'.',
            'help' => 'Mensagem enviada pelo Orvya, o sistema que o escritório '.$name.' usa para acompanhar seus processos.',
            'unsubscribe' => 'Parar de receber e-mails do escritório',
        ]);
    }
}
