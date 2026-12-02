<?php

namespace App\Core\Shared;

use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/**
 * Avisos globais do Super Admin (packages/shared/src/notices.ts): a faixa acima do cabeçalho do app (BANNER, os Avisos) e
 * o card no fim do menu, junto do card do teste grátis (CARD, as Novidades).
 */
final class Notices
{
    public const PLACEMENTS = ['BANNER', 'CARD'];

    /** Novidades que o app mostra de uma vez no fim do menu (as mais novas). */
    public const CARD_LIMIT = 3;

    public const NOTICE_ICONS = [
        'info-circle' => 'Informação', 'bell' => 'Notificação', 'exclamation-triangle' => 'Atenção', 'exclamation-circle' => 'Erro',
        'check-circle' => 'Confirmação', 'bullhorn' => 'Comunicado', 'clock' => 'Prazo', 'calendar-check' => 'Evento',
        'wrench' => 'Manutenção', 'rocket-launch' => 'Novidade', 'star' => 'Destaque', 'lightbulb' => 'Dica',
        'question-circle' => 'Ajuda', 'life-ring' => 'Suporte', 'envelope' => 'E-mail', 'shield-check' => 'Segurança',
    ];

    public const NOTICE_DEFAULTS = [
        'placement' => 'BANNER', 'title' => '', 'imageUrl' => '', 'text' => '', 'fontSize' => 14, 'textColor' => '#ffffff', 'backgroundColor' => '#2563eb',
        'icon' => 'info-circle', 'dismissible' => true, 'hasButton' => false, 'buttonText' => '', 'buttonUrl' => '', 'enabled' => true,
    ];

    private static function color(): Schema
    {
        return Z::string()->regex('/^#[\da-f]{6}$/iD', 'Informe uma cor hexadecimal válida.');
    }

    public static function noticeInputSchema(): Schema
    {
        return Z::object([
            'placement' => Z::enum(self::PLACEMENTS)->default('BANNER'),
            'title' => Z::string()->trim()->max(120)->default(''),
            'imageUrl' => Z::string()->trim()->max(2048)->default(''),
            'text' => Z::string()->trim()->max(300),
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
            $card = $value['placement'] === 'CARD';
            // O card precisa do título (o texto completa a frase); a faixa, do texto.
            if ($card && ! Js::truthy($value['title'])) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['title'], 'message' => 'Informe o título da novidade.']);
            }
            if (! $card && ! Js::truthy($value['text'])) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['text'], 'message' => 'Informe o texto do aviso.']);
            }
            if (Js::truthy($value['imageUrl']) && ! Z::string()->url()->regex('/^https:\/\//i')->safeParse($value['imageUrl'])['success']) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['imageUrl'], 'message' => 'Informe o endereço da imagem com https://.']);
            }
            if (! $value['hasButton']) {
                return;
            }
            if (! Js::truthy($value['buttonText'])) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['buttonText'], 'message' => 'Informe o texto do botão.']);
            }
            // O botão do card também pode abrir uma tela do app ("/app/…"), na mesma aba.
            $external = Z::string()->url()->regex('/^https?:\/\//i')->safeParse($value['buttonUrl'])['success'];
            $internal = $card && preg_match('/^\/(?!\/)\S*$/D', (string) $value['buttonUrl']) === 1;
            if (! $external && ! $internal) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['buttonUrl'], 'message' => $card ? 'Informe um endereço do app (começando com /) ou uma URL com http:// ou https://.' : 'Informe uma URL com http:// ou https://.']);
            }
        });
    }
}
