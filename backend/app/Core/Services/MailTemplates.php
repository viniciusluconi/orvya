<?php

namespace App\Core\Services;

use App\Core\Support\Js;
use App\Core\Support\Sanitize;
use InvalidArgumentException;

/** Layout e inventário dos e-mails transacionais (core/mail-templates.ts). */
final class MailTemplates
{
    public const MAIL_SUPPORT = 'suporte@orvya.net';

    public const MAIL_LOGO_CID = 'orvya-logo@orvya.net';

    private const MAIL_SYMBOL_CID = 'orvya-simbolo@orvya.net';

    private const MAIL_SECURITY_CID = 'orvya-seguranca@orvya.net';

    /** Copyright e endereço do rodapé fixo (Identidade visual › Template de e-mail). */
    private const COMPANY = 'Orvya Digital Ltda.';

    private const COMPANY_ADDRESS = 'R. Cuiabá 4624 Centro, Cascavel - PR, CEP 85805-025';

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

    /** Os avisos e o resumo da agenda reproduzem dados do escritório: lembrete no quadro de nota do template. */
    public const CONFIDENTIAL_NOTE = 'Esta mensagem reproduz informações do escritório, que podem estar protegidas por sigilo profissional. Não a encaminhe a quem não tem acesso a elas no Orvya.';

    /** Texto mais longo que isto entra recolhido, com "Ver mais", onde o leitor de e-mail permite. */
    public const COLLAPSE_AFTER = 700;

    /** Trecho mostrado com o texto recolhido: o mesmo tamanho do "Ler publicação completa" da tela de Publicações. */
    private const EXCERPT = 420;

    /**
     * "Ver mais" e "Ver menos" com `<details>`, sem script e sem depender de suporte: Apple Mail (macOS e iPhone), Samsung
     * Email e Thunderbird recolhem e expandem; Gmail e Outlook trocam ou removem as tags `<details>` e `<summary>`, e o texto
     * aparece inteiro. Por isso o trecho e os rótulos ficam no `<summary>` com `display:none` inline e só aparecem por estas
     * regras, num bloco `<style>` à parte: quem descarta o bloco (o Gmail descarta o bloco inteiro quando estranha uma regra)
     * não perde as regras responsivas do layout.
     */
    private const MORE_CSS = 'details.email-more>summary{display:block;list-style:none;cursor:pointer}'
        .'details.email-more>summary::-webkit-details-marker{display:none}'
        .'details.email-more>summary .email-more-excerpt{display:block!important}'
        .'details.email-more>summary .email-more-open{display:inline-block!important}'
        .'details.email-more[open]>summary .email-more-excerpt,details.email-more[open]>summary .email-more-open{display:none!important}'
        .'details.email-more[open]>summary .email-more-close{display:inline-block!important}';

    /** @return array<string, string> */
    public static function theme(): array
    {
        static $theme = null;
        if ($theme === null) {
            $tokens = json_decode((string) file_get_contents(resource_path('orvya/tokens.json')), true);
            $theme = [
                'brand' => $tokens['identity-brand'], 'link' => $tokens['identity-primary-text'], 'text' => $tokens['email-text'], 'body' => $tokens['email-body'],
                'muted' => $tokens['email-muted'], 'background' => $tokens['email-background'], 'surface' => $tokens['email-surface'],
                'border' => $tokens['email-border'], 'divider' => $tokens['email-divider'], 'footer' => $tokens['email-footer'],
                'highlight' => $tokens['email-highlight'], 'highlightText' => $tokens['email-highlight-text'], 'highlightMuted' => $tokens['email-highlight-muted'],
                'action' => $tokens['email-highlight-action'], 'actionText' => $tokens['email-highlight-action-text'], 'actionHover' => $tokens['identity-primary-200'],
                'subtle' => $tokens['email-subtle'], 'subtleText' => $tokens['email-subtle-text'],
                'font' => $tokens['email-font-family'], 'fontHeading' => $tokens['email-font-family-heading'],
            ];
        }

        return $theme;
    }

    /**
     * Imagens embutidas por Content-ID referenciadas no HTML (logo, símbolo e cadeado).
     *
     * @return array<string, string> cid => arquivo PNG
     */
    public static function inlineImages(string $html): array
    {
        preg_match_all('/cid:(orvya-[a-z-]+@orvya\.net)/', $html, $matches);
        $images = [];
        foreach (array_unique($matches[1]) as $cid) {
            $file = match (true) {
                $cid === self::MAIL_LOGO_CID => 'orvya-logo.png',
                $cid === self::MAIL_SYMBOL_CID => 'orvya-symbol.png',
                $cid === self::MAIL_SECURITY_CID => 'email/security.png',
                default => null,
            };
            $path = $file ? resource_path('orvya/brand/'.$file) : null;
            if ($path && is_file($path)) {
                $images[$cid] = $path;
            }
        }

        return $images;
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
            'phone.changed' => ['category' => 'Segurança da conta', 'preheader' => 'Confira a alteração do celular que recebe os códigos da sua conta.', 'reason' => self::ACCOUNT_REASON, 'note' => 'Se não reconhece esta alteração, redefina sua senha e entre em contato com o suporte em suporte@orvya.net. Não envie sua senha.'],
            'support.identity-code' => ['category' => 'Segurança da conta', 'preheader' => 'Seu código para confirmar a identidade no atendimento do Orvya.', 'reason' => 'Você recebeu esta mensagem porque este e-mail foi informado no atendimento do Orvya pelo WhatsApp para confirmar a identidade.', 'note' => 'O código é pessoal: informe somente na conversa do atendimento. A equipe do Orvya nunca pede a sua senha.'],
            'support.request' => ['category' => 'Segurança da conta', 'preheader' => 'O protocolo do pedido que você fez no atendimento do Orvya.', 'reason' => 'Você recebeu esta mensagem porque um pedido foi registrado em seu nome no atendimento do Orvya pelo WhatsApp, depois da confirmação da sua identidade.'],
            'user.email.changed' => ['category' => 'Segurança da conta', 'preheader' => 'Confira a alteração do endereço usado para acessar sua conta.', 'reason' => self::ACCOUNT_REASON, 'note' => 'Se não reconhece esta alteração, entre em contato imediatamente com o suporte em suporte@orvya.net. Não envie sua senha.'],
            'account.deleted' => ['category' => 'Segurança da conta', 'preheader' => 'A exclusão da sua conta no Orvya foi concluída.', 'reason' => self::ACCOUNT_REASON, 'note' => 'Se não reconhece esta exclusão, entre em contato imediatamente com o suporte em suporte@orvya.net.'],
            'account.deletion.requested' => ['category' => 'Segurança da conta', 'preheader' => 'Recebemos um pedido de exclusão de conta.', 'reason' => self::ACCOUNT_REASON, 'note' => 'Se não reconhece este pedido, entre em contato com o suporte em suporte@orvya.net.'],
            'membership.invite' => ['category' => 'Convite de acesso', 'preheader' => 'Um escritório convidou você para trabalhar no Orvya.', 'reason' => 'Você recebeu esta mensagem porque um administrador informou este e-mail em um convite para um escritório no Orvya.', 'note' => self::INVITATION_NOTE],
            'portal.invite' => ['category' => 'Convite de acesso', 'preheader' => 'Um escritório liberou um convite para o Portal do Cliente.', 'reason' => 'Você recebeu esta mensagem porque um escritório informou este e-mail para convidar você ao Portal do Cliente.', 'note' => self::INVITATION_NOTE],
            'superadmin.invite' => ['category' => 'Convite de acesso', 'preheader' => 'Defina sua senha para acessar a administração da plataforma.', 'reason' => 'Você recebeu esta mensagem porque um administrador da plataforma concedeu acesso a este endereço.', 'note' => self::INVITATION_NOTE],
            'tenant.owner' => $office('Seu acesso como titular de um escritório foi registrado.'),
            'tenant.owner.transfer' => $office('A titularidade de um escritório foi transferida.') + ['note' => 'Se não reconhece esta transferência, contate o suporte em suporte@orvya.net para verificar a operação.'],
            'tenant.deleted' => $office('A exclusão definitiva de um escritório foi concluída.'),
            'export.done' => ['reason' => 'Você recebeu esta mensagem porque solicitou uma exportação de dados no painel de administração do Orvya.', 'note' => 'A exportação pode conter dados pessoais e informações confidenciais. Baixe em um dispositivo protegido e compartilhe somente com pessoas autorizadas.'] + $office('Sua exportação está pronta para consulta no painel autorizado.'),
            'discontinued.notice' => ['note' => 'Peça a exportação somente pelo canal oficial (suporte@orvya.net). O Orvya não solicita senhas, códigos ou arquivos de certificado por e-mail.'] + $office('Peça a exportação dos registros de recursos descontinuados dentro do prazo.'),
            'tenant-suspended' => $office('Consulte as orientações para regularizar o acesso ao escritório.'),
            'trial-extended' => $office('Confira a nova data de fim do teste grátis.'),
            'trial-expired' => $office('O teste grátis terminou. Consulte as opções de contratação.'),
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
            'alerts.dailyDigest' => ['category' => 'Notificações', 'preheader' => 'Confira o resumo dos seus compromissos na agenda.', 'reason' => 'Você recebeu este resumo conforme a frequência definida nas suas preferências de notificações.', 'preferences' => true, 'note' => self::CONFIDENTIAL_NOTE],
            'alerts.dailyReport' => ['category' => 'Notificações', 'preheader' => 'Confira como ficaram as suas atividades do dia.', 'reason' => 'Você recebeu este relatório conforme a frequência definida nas suas preferências de notificações.', 'preferences' => true, 'note' => self::CONFIDENTIAL_NOTE],
            'ops.alert' => $operation('Confira o estado do alerta e os detalhes no painel de operação.'),
            'smtp.test' => ['category' => 'Operação da plataforma', 'preheader' => 'O envio de teste de e-mail foi concluído.', 'reason' => 'Você recebeu esta mensagem porque este endereço foi informado em um teste de envio solicitado na configuração do Orvya.'],
            'asaas.key.changed' => $operation('Uma credencial de integração da plataforma foi alterada.'),
            'superadmin.change' => $operation('Confira uma alteração de acesso administrativo à plataforma.'),
            'invoice-refund' => $operation('Um estorno parcial foi registrado para conferência.'),
            'invoice-alert' => $operation('Uma fatura exige conferência na administração da plataforma.'),
            'subscription-mismatch' => $operation('Confira a situação da assinatura e a conciliação com o provedor.'),
            'support.message' => $operation('Uma pessoa escreveu para o suporte do Orvya pelo WhatsApp.'),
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

    /** Código em destaque (sem botão): na fonte dos títulos, como os números grandes da identidade, sobre Bruma. */
    public static function mailCode(string $code): string
    {
        $t = self::theme();

        return '<p style="margin:24px 0;padding:20px 12px;background:'.$t['subtle'].';border-radius:8px;text-align:center;font-family:'.$t['fontHeading'].';font-size:32px;line-height:40px;font-weight:500;letter-spacing:6px;color:'.$t['subtleText'].'"><strong style="font-weight:500">'.self::escapeHtml($code).'</strong></p>';
    }

    /**
     * Quadro de detalhes em Bruma: rótulos em Grafite numa coluna de 120 px e valores em Marinho.
     *
     * @param  list<array{0: string, 1: string}>  $rows
     */
    public static function mailDetails(array $rows): string
    {
        return self::mailDetailsHtml(array_map(static fn (array $row) => [$row[0], self::escapeHtml($row[1])], $rows));
    }

    /**
     * O mesmo quadro de `mailDetails`, com o valor já em HTML (link, quebra de linha), escapado por quem chama.
     *
     * @param  list<array{0: string, 1: string}>  $rows
     */
    public static function mailDetailsHtml(array $rows): string
    {
        $t = self::theme();
        $cells = '';
        foreach ($rows as [$label, $value]) {
            $cells .= '<tr><td width="120" style="width:120px;padding:5px 16px 5px 0;color:'.$t['muted'].';font-size:14px;line-height:22px;vertical-align:top">'.self::escapeHtml($label).'</td><td style="padding:5px 0;font-size:14px;line-height:22px;font-weight:500;color:'.$t['text'].';vertical-align:top;word-break:break-word">'.$value.'</td></tr>';
        }

        return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="'.$t['subtle'].'" style="margin:20px 0;background:'.$t['subtle'].';border-radius:8px;border-collapse:separate"><tr><td style="padding:13px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">'.$cells.'</table></td></tr></table>';
    }

    /** Título de seção da mensagem em Noto Sans Regular de 18 px. */
    public static function mailHeading(string $text): string
    {
        $t = self::theme();

        return '<h2 style="margin:28px 0 12px;font-family:'.$t['fontHeading'].';font-size:18px;line-height:26px;font-weight:400;color:'.$t['text'].'">'.self::escapeHtml($text).'</h2>';
    }

    /**
     * A notificação como aparece no sino e na página Notificações: título, vínculo (processo, atividade, contato), texto,
     * categoria e hora, no quadro em Bruma dos detalhes.
     *
     * @param  array{title: string, context?: string|null, body?: string|null, meta?: string|null}  $n
     */
    public static function mailNotification(array $n): string
    {
        $t = self::theme();
        $html = '<p style="margin:0;font-size:15px;line-height:22px;font-weight:400;color:'.$t['text'].'">'.self::escapeHtml($n['title']).'</p>';
        if (! empty($n['context'])) {
            $html .= '<p style="margin:4px 0 0;font-size:14px;line-height:22px;font-weight:500;color:'.$t['text'].'">'.self::escapeHtml($n['context']).'</p>';
        }
        if (! empty($n['body'])) {
            $html .= '<div style="margin:8px 0 0;font-size:14px;line-height:22px;color:'.$t['body'].'">'.self::mailLongText($n['body']).'</div>';
        }
        if (! empty($n['meta'])) {
            $html .= '<p style="margin:8px 0 0;font-size:13px;line-height:20px;color:'.$t['muted'].'">'.self::escapeHtml($n['meta']).'</p>';
        }

        return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="'.$t['subtle'].'" style="margin:20px 0;background:'.$t['subtle'].';border-radius:8px;border-collapse:separate"><tr><td style="padding:16px 20px;word-break:break-word">'.$html.'</td></tr></table>';
    }

    /**
     * Registros em sequência (andamentos, publicações, atividades), separados por um fio: linha de apoio em Grafite,
     * título em Marinho, quadro de detalhes, texto completo (com o rótulo do bloco, como "Observações"), blocos
     * seguintes já em HTML (`after`) e linhas finais em Grafite.
     *
     * @param  list<array{meta?: string|null, title?: string|null, html?: string|null, text?: string|null, textLabel?: string|null, after?: string|null, footer?: list<string>|string|null}>  $entries
     */
    public static function mailEntries(array $entries): string
    {
        $t = self::theme();
        $entries = array_values($entries);
        $last = count($entries) - 1;
        $rows = '';
        foreach ($entries as $i => $entry) {
            $cell = '';
            if (! empty($entry['meta'])) {
                $cell .= '<p style="margin:0 0 4px;font-size:13px;line-height:20px;color:'.$t['muted'].'">'.self::escapeHtml($entry['meta']).'</p>';
            }
            if (! empty($entry['title'])) {
                $cell .= '<p style="margin:0 0 6px;font-size:15px;line-height:22px;font-weight:400;color:'.$t['text'].'">'.self::escapeHtml($entry['title']).'</p>';
            }
            $cell .= $entry['html'] ?? '';
            if (! empty($entry['text'])) {
                if (! empty($entry['textLabel'])) {
                    $cell .= self::mailBlockLabel($entry['textLabel']);
                }
                $cell .= '<div style="font-size:14px;line-height:22px;color:'.$t['body'].'">'.self::mailLongText($entry['text']).'</div>';
            }
            $cell .= $entry['after'] ?? '';
            $footer = array_values(array_filter((array) ($entry['footer'] ?? []), static fn ($line) => is_string($line) && $line !== ''));
            if ($footer !== []) {
                $cell .= '<p style="margin:8px 0 0;font-size:13px;line-height:20px;color:'.$t['muted'].'">'.implode('<br>', array_map(self::escapeHtml(...), $footer)).'</p>';
            }
            $padding = ($i === 0 ? '0' : '16px').' 0 '.($i === $last ? '0' : '16px');
            $border = $i === 0 ? '' : 'border-top:1px solid '.$t['border'].';';
            $rows .= '<tr><td style="'.$border.'padding:'.$padding.';vertical-align:top;word-break:break-word">'.$cell.'</td></tr>';
        }

        return $rows === '' ? '' : '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">'.$rows.'</table>';
    }

    /** Rótulo de um bloco de texto dentro de um registro ("Observações", "Resultado"), em Medium, como na página da atividade. */
    public static function mailBlockLabel(string $label): string
    {
        $t = self::theme();

        return '<p style="margin:12px 0 4px;font-size:13px;line-height:20px;font-weight:500;color:'.$t['text'].'">'.self::escapeHtml($label).'</p>';
    }

    /** Quebras de linha, espaços no fim das linhas e linhas vazias seguidas como na tela; sem caracteres de controle. */
    public static function normalizeText(string $text): string
    {
        $text = str_replace(["\r\n", "\r"], "\n", mb_scrub($text, 'UTF-8'));
        $text = (string) preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $text);
        $text = (string) preg_replace('/[ \t]+\n/', "\n", $text);

        return trim((string) preg_replace('/\n(?:[ \t]*\n)+/', "\n\n", $text));
    }

    /** Texto puro em parágrafos: a linha em branco separa parágrafos e a quebra simples vira `<br>`. */
    public static function mailParagraphs(string $text): string
    {
        $parts = array_values(array_filter(explode("\n\n", self::normalizeText($text)), static fn (string $part) => trim($part) !== ''));
        $last = count($parts) - 1;
        $html = '';
        foreach ($parts as $i => $part) {
            $html .= '<p style="margin:'.($i === $last ? '0' : '0 0 12px').'">'.nl2br(self::escapeHtml($part), false).'</p>';
        }

        return $html;
    }

    /**
     * Texto completo de uma publicação, de um andamento ou de uma observação. Acima de `COLLAPSE_AFTER` caracteres, entra
     * recolhido, com o trecho inicial e "Ver mais", onde o leitor de e-mail aceita `<details>` (ver MORE_CSS); nos demais,
     * aparece inteiro e sem o trecho repetido. O Outlook para Windows nem recebe o `<summary>` (comentário condicional).
     */
    public static function mailLongText(string $text, ?int $collapseAfter = null): string
    {
        $text = self::normalizeText($text);
        if ($text === '') {
            return '';
        }
        $full = self::mailParagraphs($text);
        if (mb_strlen($text) <= ($collapseAfter ?? self::COLLAPSE_AFTER)) {
            return $full;
        }
        $t = self::theme();
        $hidden = 'display:none;mso-hide:all';
        $label = 'color:'.$t['link'].';font-weight:500;text-decoration:underline';

        return '<details class="email-more" style="margin:0;padding:0">'
            .'<!--[if !mso]><!--><summary class="email-more-summary" style="margin:0;padding:0">'
            .'<span class="email-more-excerpt" style="'.$hidden.'">'.nl2br(self::escapeHtml(self::excerpt($text)), false).'</span>'
            .'<span class="email-more-open" style="'.$hidden.';margin:8px 0 0;'.$label.'">Ver mais</span>'
            .'<span class="email-more-close" style="'.$hidden.';margin:0 0 8px;'.$label.'">Ver menos</span>'
            .'</summary><!--<![endif]-->'
            .'<div class="email-more-body">'.$full.'</div></details>';
    }

    /** Trecho do texto recolhido, terminado numa palavra inteira. */
    private static function excerpt(string $text): string
    {
        $cut = mb_substr($text, 0, self::EXCERPT);
        $space = max((int) mb_strrpos($cut, ' '), (int) mb_strrpos($cut, "\n"));
        if ($space > self::EXCERPT * 0.6) {
            $cut = mb_substr($cut, 0, $space);
        }

        // Com `/u`: o `rtrim` com travessões cortaria bytes de letras como "Ó" e "À".
        return (string) preg_replace('/[\s,;:.–—-]+$/u', '', $cut).'…';
    }

    /**
     * Template base da identidade visual: um único layout para todos os e-mails. Cada modelo troca só os textos e o
     * botão; cabeçalho, segurança e rodapé não mudam. 600 px, HTML tabular com estilos inline (Outlook, Gmail e
     * telas estreitas). Os clientes com suporte a fontes web podem carregar a Noto Sans hospedada no Orvya (Regular no 400 e Medium no 500). Os demais
     * usam a pilha de fontes locais definida nos tokens. Mesmo desenho do
     * app: superfícies, quadros e botão com 8 px de raio e o botão com fundo em 14 px, Medium (500), sem caixa alta, com 40 px de altura e 20 px de padding lateral.
     * Imagens em PNG 2x, embutidas por Content-ID.
     *
     * 1. Cabeçalho: logo horizontal de 132 px com link para a plataforma.
     * 2. Destaque sobre Marinho: título, frase de apoio e botão principal em Céu com texto Marinho, sem ícone.
     * 3. Mensagem: saudação, texto do modelo e quadro de detalhes em Bruma.
     * 4. Segurança: o Orvya não pede senha e acesso alternativo pelo endereço do botão ou da plataforma.
     * 5. Rodapé: símbolo, copyright da Orvya Digital, motivo do envio e links.
     *
     * @param  array{label: string, url: string}|null  $cta
     * @param  array<string, mixed>|null  $info
     */
    public static function mailLayout(string $title, string $bodyHtml, ?array $cta = null, ?array $info = null): string
    {
        $info ??= ['category' => 'Gestão do escritório', 'preheader' => 'Confira uma atualização do Orvya.', 'reason' => 'Você recebeu esta mensagem em razão de uma operação relacionada ao Orvya.'];
        $t = self::theme();
        $e = self::escapeHtml(...);
        $appUrl = rtrim((string) config('orvya.app_url'), '/');
        $site = $e((string) (parse_url($appUrl, PHP_URL_HOST) ?: $appUrl));
        $app = $e($appUrl);
        $inlineLink = 'color:'.$t['link'].';font-weight:500;text-decoration:underline';
        $footerLink = 'color:'.$t['link'].';font-weight:500;text-decoration:none';
        $support = self::MAIL_SUPPORT;
        $help = 'Precisa de ajuda? Escreva para <a href="mailto:'.$support.'" style="'.$inlineLink.'">'.$support.'</a>.';

        $action = '';
        $access = '<p style="margin:0">Por segurança, o Orvya nunca pede sua senha por e-mail. Em caso de dúvida, acesse <a href="'.$app.'" style="'.$inlineLink.'">'.$site.'</a> e entre na sua conta. '.$help.'</p>';
        if ($cta) {
            $url = $e(self::safeActionUrl($cta['url']));
            $radius = 'border-radius:8px';
            $action = '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 0"><tr><td bgcolor="'.$t['action'].'" style="background-color:'.$t['action'].';'.$radius.';mso-padding-alt:12px 20px"><a class="email-action" href="'.$url.'" style="display:inline-block;padding:12px 20px;background-color:'.$t['action'].';border:1px solid '.$t['action'].';'.$radius.';color:'.$t['actionText'].';font-family:'.$t['font'].';font-size:14px;line-height:16px;font-weight:500;text-decoration:none;mso-padding-alt:0"><!--[if mso]><i style="mso-font-width:180%;mso-text-raise:18pt" hidden>&emsp;</i><![endif]-->'.$e($cta['label']).'<!--[if mso]><i style="mso-font-width:180%" hidden>&emsp;&#8203;</i><![endif]--></a></td></tr></table>';
            $access = '<p style="margin:0">Por segurança, o Orvya nunca pede sua senha por e-mail. '.$help.'</p>'."\n"
                .'<p class="email-fallback" style="margin:8px 0 0">Se o botão não funcionar, copie e cole este endereço no navegador:<br><a href="'.$url.'" style="color:'.$t['link'].';word-break:break-all;overflow-wrap:anywhere">'.$url.'</a></p>';
        }
        // A saudação ("Olá, Ana.") abre a mensagem em Medium, como no template.
        $body = preg_replace('/^<p>(Olá\b[^<]*)<\/p>/u', '<p class="email-greeting" style="margin:0 0 16px;font-size:16px;line-height:26px;font-weight:500;color:'.$t['text'].'">$1</p>', $bodyHtml, 1) ?? $bodyHtml;
        $note = ! empty($info['note']) ? '<p style="margin:24px 0 0;padding:14px 18px;background:'.$t['subtle'].';border-radius:8px;font-size:13px;line-height:20px;color:'.$t['subtleText'].'">'.$e($info['note']).'</p>' : '';
        $links = ['<a href="'.$app.'" style="'.$footerLink.'">'.$site.'</a>'];
        if (! empty($info['preferences'])) {
            $links[] = '<a href="'.$app.'/app/profile/notifications" style="'.$footerLink.'">Preferências de notificação</a>';
        }
        $links[] = '<a href="'.$e((string) config('brand.links.privacy')).'" style="'.$footerLink.'">Política de Privacidade</a>';
        $links[] = '<a href="'.$e((string) config('brand.links.terms')).'" style="'.$footerLink.'">Termos de Uso</a>';
        $service = ! empty($info['preferences'])
            ? 'Os tipos de aviso e a frequência podem ser alterados nas preferências de notificação. Comunicados de segurança e da contratação são enviados quando necessários à prestação do serviço.'
            : (string) ($info['footer'] ?? 'Esta é uma comunicação de serviço, sem conteúdo promocional.');
        $year = now('America/Sao_Paulo')->year;
        $company = self::COMPANY;
        $address = self::COMPANY_ADDRESS;
        $logoCid = self::MAIL_LOGO_CID;
        $symbolCid = self::MAIL_SYMBOL_CID;
        $securityCid = self::MAIL_SECURITY_CID;
        $linkRow = implode(' &nbsp;·&nbsp; ', $links);
        $moreCss = str_contains($body, 'class="email-more"') ? '<style>'.self::MORE_CSS.'</style>' : '';
        $fontUrl = $app.'/assets/fonts/noto-sans';
        $fontCss = <<<HTML
<!--[if !mso]><!--><style>
@font-face{font-family:'Noto Sans';font-weight:400;font-style:normal;src:url("{$fontUrl}/noto-sans-regular-latin.woff2") format("woff2")}
@font-face{font-family:'Noto Sans';font-weight:400;font-style:italic;src:url("{$fontUrl}/noto-sans-italic-latin.woff2") format("woff2")}
@font-face{font-family:'Noto Sans';font-weight:500;font-style:normal;src:url("{$fontUrl}/noto-sans-medium-latin.woff2") format("woff2")}
@font-face{font-family:'Noto Sans';font-weight:500;font-style:italic;src:url("{$fontUrl}/noto-sans-medium-italic-latin.woff2") format("woff2")}
</style><!--<![endif]-->
HTML;

        return <<<HTML
<!doctype html>
<html lang="pt-BR" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>{$e($title)} — Orvya</title>
{$fontCss}
<style>body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt}img{border:0;outline:none;text-decoration:none}a{color:{$t['link']}}.email-action:hover{background-color:{$t['actionHover']}!important;border-color:{$t['actionHover']}!important;color:{$t['actionText']}!important}.email-copy p{margin:0 0 16px}.email-copy p:last-child{margin-bottom:0}.email-copy li{margin-bottom:8px}.email-copy strong{color:{$t['text']};font-weight:500}.email-copy a{color:{$t['link']};font-weight:500}@media screen and (max-width:620px){.email-outer{padding:20px 12px!important}.email-pad{padding:28px 24px!important}.email-title{font-size:24px!important;line-height:30px!important}}@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}</style>{$moreCss}</head>
<body style="margin:0;padding:0;width:100%;background:{$t['background']};color:{$t['text']};font-family:{$t['font']};font-weight:400">
<div data-preheader="true" style="display:none!important;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all" aria-hidden="true">{$e($info['preheader'])}</div>
<div role="main" aria-label="Mensagem do Orvya">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{$t['background']}"><tr><td class="email-outer" align="center" style="padding:40px 16px">
<!--[if mso]><table role="presentation" width="600" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{$t['surface']}" style="width:100%;max-width:600px;background:{$t['surface']};border-radius:8px;border-collapse:separate;border-spacing:0;overflow:hidden;font-family:{$t['font']};font-weight:400">
<tr><td class="email-pad" style="padding:28px 40px"><a href="{$app}" style="display:inline-block;text-decoration:none"><img src="cid:{$logoCid}" alt="Orvya" width="132" height="38" style="display:block;width:132px;height:38px;color:{$t['brand']};font-family:{$t['fontHeading']};font-size:24px;font-weight:500"></a></td></tr>
<tr><td class="email-pad" bgcolor="{$t['highlight']}" style="padding:40px;background:{$t['highlight']};font-family:{$t['font']}">
<h1 class="email-title" style="margin:0;font-family:{$t['fontHeading']};font-size:28px;line-height:34px;font-weight:400;letter-spacing:-0.28px;color:{$t['highlightText']}">{$e($title)}</h1>
<p style="margin:16px 0 0;font-size:15px;line-height:24px;color:{$t['highlightMuted']}">{$e($info['preheader'])}</p>{$action}
</td></tr>
<tr><td class="email-pad" style="padding:32px 40px;color:{$t['body']};font-family:{$t['font']}">
<div class="email-copy" style="font-size:15px;line-height:24px;color:{$t['body']};word-break:break-word">{$body}</div>
{$note}
</td></tr>
<tr><td class="email-pad" style="padding:24px 40px;border-top:1px solid {$t['border']};font-family:{$t['font']}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="18" valign="top" style="width:18px;padding:1px 12px 0 0;vertical-align:top"><img src="cid:{$securityCid}" alt="" width="18" height="18" style="display:block;width:18px;height:18px"></td>
<td style="font-size:13px;line-height:20px;color:{$t['muted']};word-break:break-word">{$access}</td></tr></table>
</td></tr>
<tr><td class="email-pad" bgcolor="{$t['footer']}" style="padding:28px 40px;background:{$t['footer']};font-size:12px;line-height:18px;color:{$t['muted']};font-family:{$t['font']}">
<img src="cid:{$symbolCid}" alt="" width="20" height="20" style="display:block;width:20px;height:20px;margin:0 0 12px">
<p style="margin:0 0 12px">Copyright © {$year} {$company} Todos os direitos reservados.<br>{$address}</p>
<p style="margin:0 0 12px">{$e($info['reason'])} {$e($service)}</p>
<p style="margin:0 0 12px">Para exercer direitos sobre seus dados pessoais, escreva para <a href="mailto:{$support}?subject=Prote%C3%A7%C3%A3o%20de%20dados" style="color:{$t['link']};text-decoration:underline">{$support}</a>, com o assunto “Proteção de dados”. Se recebeu esta mensagem por engano, avise o suporte e exclua o e-mail.</p>
<p style="margin:0">{$linkRow}</p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></div></body></html>
HTML;
    }

    /**
     * @param  array{label: string, url: string}|null  $cta
     * @param  array{preheader?: string}  $overrides  frase de apoio do aviso (também a prévia na caixa de entrada)
     */
    public static function mailTemplate(string $id, string $title, string $bodyHtml, ?array $cta = null, array $overrides = []): string
    {
        $info = str_starts_with($id, 'alert.')
            ? ['category' => 'Notificações', 'preheader' => 'Há uma atualização para você no aplicativo. Acesse para conferir os detalhes.', 'reason' => 'Você recebeu este aviso por participar de um escritório e conforme suas preferências de notificações no Orvya.', 'preferences' => true, 'note' => self::CONFIDENTIAL_NOTE]
            : (self::templates()[$id] ?? null);
        if (! $info) {
            throw new InvalidArgumentException("Template de e-mail não cadastrado: $id");
        }
        if (Js::truthy($overrides['preheader'] ?? null)) {
            $info['preheader'] = (string) $overrides['preheader'];
        }

        return self::mailLayout($title, $bodyHtml, $cta, $info);
    }

    /** Alternativa textual durável, incluindo os destinos dos links e sem CSS/preheader. */
    public static function mailText(string $html): string
    {
        $prepared = preg_replace('/<head\b[^>]*>[\s\S]*?<\/head>/i', '', $html);
        $prepared = preg_replace('/<div data-preheader="true"[^>]*>[\s\S]*?<\/div>/i', '', $prepared);
        $prepared = preg_replace('/<p class="email-fallback"[^>]*>[\s\S]*?<\/p>/i', '', $prepared);
        // O trecho e os rótulos de "Ver mais" repetiriam o começo do texto, que segue inteiro logo depois.
        $prepared = preg_replace('/<summary\b[^>]*>[\s\S]*?<\/summary>/i', '', $prepared);
        $prepared = preg_replace('/<!--[\s\S]*?-->/', '', $prepared);
        // Quebra de linha dentro do texto (nl2br) é uma linha, e não um parágrafo.
        $prepared = preg_replace('/<br>\n/', "\n", $prepared);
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
