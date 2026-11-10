<?php

namespace App\Core\Services;

use App\Core\Support\Sanitize;
use InvalidArgumentException;

/** Layout e inventário dos e-mails transacionais (core/mail-templates.ts). */
final class MailTemplates
{
    public const MAIL_SUPPORT = 'suporte@orvya.net';

    public const MAIL_LOGO_CID = 'orvya-logo@orvya.net';

    private const PERSONAL_LINK = 'Este link é pessoal e pode permitir acesso a informações restritas. Não encaminhe esta mensagem.';

    private const INVITATION_NOTE = 'Aceite apenas se reconhecer o convite. Se não esperava esta mensagem, confirme com quem convidou você ou ignore o e-mail. Não encaminhe este link.';

    private const ACCOUNT_REASON = 'Você recebeu esta mensagem para acompanhar uma solicitação ou alteração relacionada à segurança da sua conta no Orvya.';

    private const OFFICE_REASON = 'Você recebeu esta mensagem por ser titular ou responsável pela administração de um escritório no Orvya.';

    private const BILLING_REASON = 'Você recebeu esta mensagem por ser responsável pela assinatura ou pelo faturamento de um escritório no Orvya.';

    private const OPERATION_REASON = 'Você recebeu esta mensagem por ter acesso administrativo à plataforma ou estar configurado como destinatário deste aviso operacional.';

    public const MAIL_ALERT_TITLES = [
        'PUBLICATION' => 'Nova publicação disponível', 'MOVEMENT' => 'Novo andamento disponível',
        'LAWSUIT' => 'Atualização de processo', 'TASK' => 'Atualização de tarefa', 'CALENDAR' => 'Atualização na agenda',
        'FINANCIAL' => 'Atualização financeira', 'CUSTOMER_PORTAL' => 'Atualização no Portal do Cliente',
        'INTEGRATION' => 'Atualização de integração', 'OTHER' => 'Nova notificação disponível',
    ];

    /** @return array<string, string> */
    public static function theme(): array
    {
        static $theme = null;
        if ($theme === null) {
            $tokens = json_decode((string) file_get_contents(resource_path('orvya/tokens.json')), true);
            $theme = [
                'primary' => $tokens['identity-brand'], 'action' => $tokens['identity-primary-action'], 'actionHover' => $tokens['identity-primary-hover'],
                'onAction' => $tokens['identity-primary-foreground'], 'link' => $tokens['identity-primary-text'], 'background' => $tokens['email-background'],
                'surface' => $tokens['email-surface'], 'text' => $tokens['email-text'], 'muted' => $tokens['email-muted'], 'border' => $tokens['email-border'],
                'subtle' => $tokens['email-subtle'], 'subtleText' => $tokens['email-subtle-text'], 'subtleBorder' => $tokens['email-subtle-border'],
                'font' => $tokens['identity-font-family'], 'radius' => '11px',
            ];
        }

        return $theme;
    }

    public static function escapeHtml(string $value): string
    {
        return str_replace(['&', '<', '>', '"', "'"], ['&amp;', '&lt;', '&gt;', '&quot;', '&#39;'], $value);
    }

    /** @return array<string, array<string, mixed>> */
    public static function templates(): array
    {
        $billing = static fn (string $p) => ['category' => 'Assinatura e cobrança', 'preheader' => $p, 'reason' => self::BILLING_REASON];
        $office = static fn (string $p) => ['category' => 'Gestão do escritório', 'preheader' => $p, 'reason' => self::OFFICE_REASON];
        $operation = static fn (string $p) => ['category' => 'Operação da plataforma', 'preheader' => $p, 'reason' => self::OPERATION_REASON];

        return [
            'password.reset' => ['category' => 'Segurança da conta', 'preheader' => 'Redefina sua senha com um link de uso único, válido por 1 hora.', 'reason' => self::ACCOUNT_REASON, 'note' => self::PERSONAL_LINK],
            'login-code' => ['category' => 'Segurança da conta', 'preheader' => 'Seu link temporário para acessar o Orvya.', 'reason' => 'Você recebeu esta mensagem porque foi solicitado um link de acesso ao Orvya para este endereço.'],
            'signup-verification' => ['category' => 'Segurança da conta', 'preheader' => 'Confirme seu endereço de e-mail para continuar o cadastro.', 'reason' => 'Você recebeu esta mensagem porque este endereço foi informado em uma solicitação de cadastro no Orvya.'],
            'user.email.changed' => ['category' => 'Segurança da conta', 'preheader' => 'Confira a alteração do endereço usado para acessar sua conta.', 'reason' => self::ACCOUNT_REASON, 'note' => 'Se não reconhece esta alteração, entre em contato imediatamente com o suporte em suporte@orvya.net. Não envie sua senha.'],
            'membership.invite' => ['category' => 'Convite de acesso', 'preheader' => 'Um escritório convidou você para trabalhar no Orvya.', 'reason' => 'Você recebeu esta mensagem porque um administrador informou este e-mail em um convite para um escritório no Orvya.', 'note' => self::INVITATION_NOTE],
            'portal.invite' => ['category' => 'Convite de acesso', 'preheader' => 'Um escritório liberou um convite para o Portal do Cliente.', 'reason' => 'Você recebeu esta mensagem porque um escritório informou este e-mail para convidar você ao Portal do Cliente.', 'note' => self::INVITATION_NOTE],
            'superadmin.invite' => ['category' => 'Convite de acesso', 'preheader' => 'Defina sua senha para acessar a administração da plataforma.', 'reason' => 'Você recebeu esta mensagem porque um administrador da plataforma concedeu acesso a este endereço.', 'note' => self::INVITATION_NOTE],
            'tenant.owner' => $office('Seu acesso como titular de um escritório foi registrado.'),
            'tenant.owner.transfer' => $office('A titularidade de um escritório foi transferida.') + ['note' => 'Se não reconhece esta transferência, contate o suporte em suporte@orvya.net para verificar a operação.'],
            'tenant.deleted' => $office('A exclusão definitiva de um escritório foi concluída.'),
            'export.done' => ['reason' => 'Você recebeu esta mensagem porque solicitou uma exportação de dados no painel de administração do Orvya.', 'note' => 'A exportação pode conter dados pessoais e informações confidenciais. Baixe em um dispositivo protegido e compartilhe somente com pessoas autorizadas.'] + $office('Sua exportação está pronta para consulta no painel autorizado.'),
            'tenant-suspended' => $office('Consulte as orientações para regularizar o acesso ao escritório.'),
            'trial-extended' => $office('Confira a nova data de encerramento da avaliação.'),
            'trial-expired' => $office('A avaliação terminou. Consulte as opções de contratação.'),
            'admin-checkout' => $billing('Confira a cobrança para ativar sua assinatura.'),
            'invoice-created' => $billing('Uma fatura da sua assinatura está disponível.'),
            'invoice-resend' => $billing('Confira o valor e o vencimento antes de pagar.'),
            'invoice-paid' => $billing('O pagamento da sua assinatura foi confirmado.'),
            'invoice-failed' => $billing('Confira a cobrança e as opções de pagamento.'),
            'dunning-reminder' => $billing('Confira o vencimento da sua fatura e programe o pagamento.'),
            'dunning-overdue-1' => $billing('Há uma fatura em aberto para regularização.'),
            'dunning-overdue-2' => $billing('Confira a pendência da assinatura e evite restrições de acesso.'),
            'dunning-overdue-3' => $billing('A assinatura tem uma pendência que pode levar à suspensão.'),
            'dunning-suspended' => $billing('O acesso foi suspenso. Confira como regularizar a assinatura.'),
            'dunning-canceled' => $billing('Confira as orientações após o cancelamento da assinatura.'),
            'signature.invite' => ['category' => 'Assinatura de documentos', 'preheader' => 'Um documento está disponível para sua análise e assinatura.', 'reason' => 'Você recebeu esta mensagem porque um escritório informou este endereço ao incluir você como participante de uma assinatura.', 'note' => self::PERSONAL_LINK],
            'signature.code' => ['category' => 'Assinatura de documentos', 'preheader' => 'Use o código solicitado na página de assinatura. Ele expira em 10 minutos.', 'reason' => 'Você recebeu esta mensagem porque foi solicitado um código de verificação para uma assinatura vinculada a este endereço.'],
            'signature.completed' => ['category' => 'Assinatura de documentos', 'preheader' => 'O documento foi assinado. Acesse sua via final pelo link pessoal.', 'reason' => 'Você recebeu esta mensagem porque participou de uma assinatura de documento no Orvya.', 'note' => self::PERSONAL_LINK],
            'alerts.dailyDigest' => ['category' => 'Notificações', 'preheader' => 'Confira o resumo dos seus compromissos na agenda.', 'reason' => 'Você recebeu este resumo conforme a frequência definida nas suas preferências de notificações.', 'preferences' => true],
            'ops.alert' => $operation('Confira o estado do alerta e os detalhes no painel de operação.'),
            'smtp.test' => ['category' => 'Operação da plataforma', 'preheader' => 'O envio de teste de e-mail foi concluído.', 'reason' => 'Você recebeu esta mensagem porque este endereço foi informado em um teste de envio solicitado na configuração do Orvya.'],
            'asaas.key.changed' => $operation('Uma credencial de integração da plataforma foi alterada.'),
            'superadmin.change' => $operation('Confira uma alteração de acesso administrativo à plataforma.'),
            'invoice-refund' => $operation('Um estorno parcial foi registrado para conferência.'),
            'invoice-alert' => $operation('Uma fatura exige conferência na administração da plataforma.'),
            'subscription-mismatch' => $operation('Confira a situação da assinatura e a conciliação com o provedor.'),
        ];
    }

    private static function safeActionUrl(string $value): string
    {
        $parts = parse_url($value);
        if (! is_array($parts) || ! in_array($parts['scheme'] ?? '', ['https', 'http'], true) || isset($parts['user']) || isset($parts['pass']) || preg_match('/[\r\n\t]/', $value)) {
            throw new InvalidArgumentException('URL de e-mail inválida.');
        }

        return $value;
    }

    public static function mailCode(string $code): string
    {
        $t = self::theme();

        return '<p style="margin:24px 0;padding:20px 12px;background:'.$t['subtle'].';border:1px solid '.$t['subtleBorder'].';border-radius:8px;text-align:center;font-family:Consolas,monospace;font-size:32px;line-height:44px;letter-spacing:6px;color:'.$t['subtleText'].'"><strong>'.self::escapeHtml($code).'</strong></p>';
    }

    /** @param list<array{0: string, 1: string}> $rows */
    public static function mailDetails(array $rows): string
    {
        $t = self::theme();
        $cells = '';
        foreach ($rows as [$label, $value]) {
            $cells .= '<tr><td style="padding:12px 16px;color:'.$t['muted'].';font-size:14px;line-height:22px;vertical-align:top">'.self::escapeHtml($label).'</td><td style="padding:12px 16px;font-size:14px;line-height:22px;font-weight:600;color:'.$t['text'].';vertical-align:top;word-break:break-word">'.self::escapeHtml($value).'</td></tr>';
        }

        return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;border:1px solid '.$t['border'].';border-radius:8px">'.$cells.'</table>';
    }

    /**
     * HTML tabular com estilos inline: Outlook, Gmail e telas estreitas, sem fontes remotas ou rastreamento.
     *
     * @param array{label: string, url: string}|null $cta
     * @param array<string, mixed>|null $info
     */
    public static function mailLayout(string $title, string $bodyHtml, ?array $cta = null, ?array $info = null): string
    {
        $info ??= ['category' => 'Gestão do escritório', 'preheader' => 'Confira uma atualização do Orvya.', 'reason' => 'Você recebeu esta mensagem em razão de uma operação relacionada ao Orvya.'];
        $t = self::theme();
        $appUrl = rtrim((string) config('orvya.app_url'), '/');
        $linkStyle = 'color:'.$t['link'].';text-decoration:underline';
        $e = self::escapeHtml(...);
        $action = '';
        if ($cta) {
            $url = $e(self::safeActionUrl($cta['url']));
            $action = '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 20px"><tr><td bgcolor="'.$t['action'].'" style="background-color:'.$t['action'].';border-radius:7px;mso-padding-alt:14px 24px"><a class="email-action" href="'.$url.'" style="display:inline-block;padding:14px 24px;background-color:'.$t['action'].';border:1px solid '.$t['action'].';border-radius:7px;color:'.$t['onAction'].';font-size:14px;line-height:20px;font-weight:600;text-decoration:none;mso-padding-alt:0"><!--[if mso]><i style="mso-font-width:200%;mso-text-raise:21pt" hidden>&emsp;</i><![endif]-->'.$e($cta['label']).'<!--[if mso]><i style="mso-font-width:200%" hidden>&emsp;&#8203;</i><![endif]--></a></td></tr></table>'."\n".'<p class="email-fallback" style="margin:0 0 24px;font-size:12px;line-height:20px;color:'.$t['muted'].'">Se o botão não abrir, copie e cole este endereço no navegador:<br><a href="'.$url.'" style="'.$linkStyle.';word-break:break-all;overflow-wrap:anywhere">'.$url.'</a></p>';
        }
        $note = ! empty($info['note']) ? '<p style="margin:24px 0 0;padding:16px;background:'.$t['subtle'].';border:1px solid '.$t['subtleBorder'].';border-radius:7px;font-size:13px;line-height:21px;color:'.$t['muted'].'">'.$e($info['note']).'</p>' : '';
        $footer = ! empty($info['preferences'])
            ? '<p style="margin:0 0 12px"><a href="'.$e($appUrl).'/app/profile/notifications" style="'.$linkStyle.'">Gerenciar notificações</a> para alterar os tipos de aviso e a frequência de recebimento. Comunicados de segurança e da contratação são enviados quando necessários à prestação do serviço.</p>'
            : '<p style="margin:0 0 12px">'.$e($info['footer'] ?? 'Esta é uma comunicação de serviço, sem conteúdo promocional.').'</p>';
        $support = self::MAIL_SUPPORT;
        $cid = self::MAIL_LOGO_CID;

        return <<<HTML
<!doctype html>
<html lang="pt-BR" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>{$e($title)} — Orvya</title>
<style>body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt}img{border:0;outline:none;text-decoration:none}a{color:{$t['link']}}.email-action:hover{background-color:{$t['actionHover']}!important;border-color:{$t['actionHover']}!important;color:{$t['onAction']}!important}.email-copy p{margin:0 0 16px}.email-copy li{margin-bottom:8px}@media screen and (max-width:620px){.email-outer{padding:20px 12px!important}.email-pad{padding:28px 24px!important}.email-title{font-size:24px!important;line-height:32px!important}}@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}</style></head>
<body style="margin:0;padding:0;width:100%;background:{$t['background']};color:{$t['text']};font-family:{$t['font']}">
<div data-preheader="true" style="display:none!important;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all" aria-hidden="true">{$e($info['preheader'])}</div>
<div role="main" aria-label="Mensagem do Orvya">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{$t['background']}"><tr><td class="email-outer" align="center" style="padding:40px 16px">
<!--[if mso]><table role="presentation" width="600" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{$t['surface']}" style="width:100%;max-width:600px;background:{$t['surface']};border:1px solid {$t['border']};border-radius:{$t['radius']};border-collapse:separate;border-spacing:0;overflow:hidden">
<tr><td class="email-pad" style="padding:36px 40px;border-bottom:1px solid {$t['border']}"><img src="cid:{$cid}" alt="Orvya" width="123" height="36" style="display:block;width:123px;height:36px;color:{$t['primary']};font-size:24px;font-weight:700"></td></tr>
<tr><td class="email-pad" style="padding:36px 40px;color:{$t['text']};font-family:{$t['font']}">
<p style="margin:0 0 12px;font-size:12px;line-height:18px;font-weight:600;color:{$t['link']}">{$e($info['category'])}</p>
<h1 class="email-title" style="margin:0 0 24px;font-size:28px;line-height:36px;font-weight:600;letter-spacing:-0.5px;color:{$t['text']}">{$e($title)}</h1>
<div class="email-copy" style="font-size:16px;line-height:26px;color:{$t['text']};word-break:break-word">{$bodyHtml}</div>{$action}
{$note}
<p style="margin:28px 0 0;font-size:13px;line-height:21px;color:{$t['muted']}">Precisa de ajuda? <a href="{$e($appUrl)}/app/support" style="{$linkStyle}">Abra o chat de suporte por IA</a>. Para problemas de acesso, o mesmo assistente está disponível no site do Orvya. Nunca envie senhas, dados de cartão ou documentos de clientes na conversa.</p>
</td></tr>
<tr><td class="email-pad" style="padding:24px 40px;border-top:1px solid {$t['border']};font-size:12px;line-height:20px;color:{$t['muted']};font-family:{$t['font']}">
<p style="margin:0 0 12px">{$e($info['reason'])}</p>
{$footer}
<p style="margin:0 0 12px"><a href="{$e($appUrl)}/privacidade" style="{$linkStyle}">Política de Privacidade</a> &nbsp;·&nbsp; <a href="{$e($appUrl)}/termos" style="{$linkStyle}">Termos de Uso</a></p>
<p style="margin:0">Para exercer direitos sobre seus dados pessoais, escreva para <a href="mailto:{$support}?subject=Prote%C3%A7%C3%A3o%20de%20dados" style="{$linkStyle}">{$support}</a>, com o assunto “Proteção de dados”. Se recebeu esta mensagem por engano, avise o suporte e exclua o e-mail.</p>
</td></tr></table>
<p style="margin:20px 0 0;font-size:12px;line-height:18px;color:{$t['muted']};font-family:{$t['font']}">Orvya · Gestão para escritórios de advocacia</p>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></div></body></html>
HTML;
    }

    /** @param array{label: string, url: string}|null $cta */
    public static function mailTemplate(string $id, string $title, string $bodyHtml, ?array $cta = null): string
    {
        $info = str_starts_with($id, 'alert.')
            ? ['category' => 'Notificações', 'preheader' => 'Há uma atualização para você no aplicativo. Acesse para conferir os detalhes.', 'reason' => 'Você recebeu este aviso por participar de um escritório e conforme suas preferências de notificações no Orvya.', 'preferences' => true]
            : (self::templates()[$id] ?? null);
        if (! $info) {
            throw new InvalidArgumentException("Template de e-mail não cadastrado: $id");
        }

        return self::mailLayout($title, $bodyHtml, $cta, $info);
    }

    /** Alternativa textual durável, incluindo os destinos dos links e sem CSS/preheader. */
    public static function mailText(string $html): string
    {
        $prepared = preg_replace('/<head\b[^>]*>[\s\S]*?<\/head>/i', '', $html);
        $prepared = preg_replace('/<div data-preheader="true"[^>]*>[\s\S]*?<\/div>/i', '', $prepared);
        $prepared = preg_replace('/<p class="email-fallback"[^>]*>[\s\S]*?<\/p>/i', '', $prepared);
        $prepared = preg_replace('/<!--[\s\S]*?-->/', '', $prepared);
        $prepared = preg_replace('/<img\b[^>]*alt="([^"]*)"[^>]*>/i', "$1\n", $prepared);
        $prepared = preg_replace('/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i', "$2\n$1\n", $prepared);
        $prepared = preg_replace('/<li\b[^>]*>/i', "\n• ", $prepared);
        $prepared = preg_replace('/<br\s*\/?\s*>|<\/(?:p|h[1-6]|div|tr|table|ul|ol)>/i', "\n\n", $prepared);
        $prepared = preg_replace('/<\/td>/i', '  ', $prepared);
        $stripped = Sanitize::plainText($prepared);
        $decoded = preg_replace_callback('/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/i', static function ($m) {
            $code = $m[1];
            if ($code[0] !== '#') {
                return ['amp' => '&', 'lt' => '<', 'gt' => '>', 'quot' => '"', 'apos' => "'", 'nbsp' => ' '][strtolower($code)] ?? $m[0];
            }
            $value = strtolower($code[1]) === 'x' ? hexdec(substr($code, 2)) : (int) substr($code, 1);

            return $value > 0 && $value <= 0x10FFFF ? mb_chr((int) $value, 'UTF-8') : '';
        }, $stripped);
        $decoded = preg_replace('/[ \t]+\n/', "\n", $decoded);
        $decoded = preg_replace('/\n[ \t]+/', "\n", $decoded);

        return trim(preg_replace('/\n{3,}/', "\n\n", $decoded));
    }
}
