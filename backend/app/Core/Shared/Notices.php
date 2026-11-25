<?php

namespace App\Core\Shared;

use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Avisos globais do Super Admin (packages/shared/src/notices.ts). */
final class Notices
{
    public const NOTICE_ICONS = [
        'info-circle' => 'Informação', 'bell' => 'Notificação', 'exclamation-triangle' => 'Atenção', 'exclamation-circle' => 'Erro',
        'check-circle' => 'Confirmação', 'bullhorn' => 'Comunicado', 'clock' => 'Prazo', 'calendar-check' => 'Evento',
        'wrench' => 'Manutenção', 'rocket-launch' => 'Novidade', 'star' => 'Destaque', 'lightbulb' => 'Dica',
        'question-circle' => 'Ajuda', 'life-ring' => 'Suporte', 'envelope' => 'E-mail', 'shield-check' => 'Segurança',
    ];

    public const NOTICE_DEFAULTS = [
        'text' => '', 'fontSize' => 14, 'textColor' => '#ffffff', 'backgroundColor' => '#2563eb',
        'icon' => 'info-circle', 'dismissible' => true, 'hasButton' => false, 'buttonText' => '', 'buttonUrl' => '', 'enabled' => true,
    ];

    private static function color(): Schema
    {
        return Z::string()->regex('/^#[\da-f]{6}$/iD', 'Informe uma cor hexadecimal válida.');
    }

    public static function noticeInputSchema(): Schema
    {
        return Z::object([
            'text' => Z::string()->trim()->min(1, 'Informe o texto do aviso.')->max(300),
            'fontSize' => Z::number()->int()->min(12)->max(18),
            'textColor' => self::color(),
            'backgroundColor' => self::color(),
            'icon' => Z::enum(array_keys(self::NOTICE_ICONS))->nullable(),
            'expiresAt' => Z::string()->datetime(['offset' => true, 'message' => 'Informe uma data e hora válidas.']),
            'dismissible' => Z::boolean(),
            'hasButton' => Z::boolean(),
            'buttonText' => Z::string()->trim()->max(40)->default(''),
            'buttonUrl' => Z::string()->trim()->max(2048)->default(''),
            'enabled' => Z::boolean(),
        ])->superRefine(static function ($value, $ctx) {
            if (! $value['hasButton']) {
                return;
            }
            if (! Js::truthy($value['buttonText'])) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['buttonText'], 'message' => 'Informe o texto do botão.']);
            }
            if (! Z::string()->url()->regex('/^https?:\/\//i')->safeParse($value['buttonUrl'])['success']) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['buttonUrl'], 'message' => 'Informe uma URL com http:// ou https://.']);
            }
        });
    }
}
