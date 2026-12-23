<?php

namespace App\Core\Services;

use App\Core\Support\Js;
use App\Core\Support\Sanitize;
use App\Modules\Email\Unsubscribe;
use InvalidArgumentException;

/** Layout e inventário dos e-mails transacionais (core/mail-templates.ts). */
final class MailTemplates
{
    public const MAIL_SUPPORT = 'suporte@orvya.net';

    public const MAIL_LOGO_CID = 'orvya-logo@orvya.net';

    /** Símbolo e cadeado do layout anterior: só para as mensagens já gravadas na fila, que ainda os referenciam. */
    private const MAIL_SYMBOL_CID = 'orvya-simbolo@orvya.net';

    private const MAIL_SECURITY_CID = 'orvya-seguranca@orvya.net';

    /** Copyright do rodapé. */
    private const COMPANY = 'Orvya Digital Ltda.';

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

    /** Os avisos e o resumo da agenda reproduzem dados do escritório: lembrete na nota depois do botão. */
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
                'brand' => $tokens['identity-brand'], 'link' => $tokens['identity-primary-text'],
                'text' => $tokens['email-text'], 'body' => $tokens['email-body'], 'muted' => $tokens['email-muted'],
                'surface' => $tokens['email-surface'], 'border' => $tokens['email-border'],
                'action' => $tokens['email-action'], 'actionText' => $tokens['email-action-text'], 'font' => $tokens['email-font-family'],
            ];
        }

        return $theme;
    }

    /**
     * Imagens embutidas por Content-ID referenciadas no HTML (o logo e, nas mensagens do layout anterior, símbolo e cadeado).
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
            'password.reset' => ['category' => 'Segurança da conta', 'preheader' => 'Redefina sua senha com um link de uso único, válido por 1 hora.', 'reason' => self::ACCOUNT_REASON, 'note' => self::PERSONAL_LINK, 'fallback' => true],
            'login-code' => ['category' => 'Segurança da conta', 'preheader' => 'Seu link temporário para acessar o Orvya.', 'reason' => 'Você recebeu esta mensagem porque foi solicitado um link de acesso ao Orvya para este endereço.', 'fallback' => true],
            'signup-verification' => ['category' => 'Segurança da conta', 'preheader' => 'Confirme seu endereço de e-mail para continuar o cadastro.', 'reason' => 'Você recebeu esta mensagem porque este endereço foi informado em uma solicitação de cadastro no Orvya.'],
            'support.verification' => ['category' => 'Segurança da conta', 'preheader' => 'Seu código para confirmar que é você no atendimento do Orvya.', 'reason' => 'Você recebeu esta mensagem porque este endereço foi informado em uma conversa com o atendimento do Orvya.', 'note' => 'O Orvya nunca pede sua senha. Informe o código somente na conversa que você mesmo iniciou.'],
            'phone.changed' => ['category' => 'Segurança da conta', 'preheader' => 'Confira a alteração do celular que recebe os códigos da sua conta.', 'reason' => self::ACCOUNT_REASON, 'note' => 'Se não reconhece esta alteração, redefina sua senha e entre em contato com o suporte em suporte@orvya.net. Não envie sua senha.'],
            'user.email.changed' => ['category' => 'Segurança da conta', 'preheader' => 'Confira a alteração do endereço usado para acessar sua conta.', 'reason' => self::ACCOUNT_REASON, 'note' => 'Se não reconhece esta alteração, entre em contato imediatamente com o suporte em suporte@orvya.net. Não envie sua senha.'],
            'account.deleted' => ['category' => 'Segurança da conta', 'preheader' => 'A exclusão da sua conta no Orvya foi concluída.', 'reason' => self::ACCOUNT_REASON, 'note' => 'Se não reconhece esta exclusão, entre em contato imediatamente com o suporte em suporte@orvya.net.'],
            'account.deletion.requested' => ['category' => 'Segurança da conta', 'preheader' => 'Recebemos um pedido de exclusão de conta.', 'reason' => self::ACCOUNT_REASON, 'note' => 'Se não reconhece este pedido, entre em contato com o suporte em suporte@orvya.net.'],
            'membership.invite' => ['category' => 'Convite de acesso', 'preheader' => 'Um escritório convidou você para trabalhar no Orvya.', 'reason' => 'Você recebeu esta mensagem porque um administrador informou este e-mail em um convite para um escritório no Orvya.', 'note' => self::INVITATION_NOTE, 'fallback' => true],
            'portal.invite' => ['category' => 'Convite de acesso', 'preheader' => 'Um escritório liberou um convite para o Portal do Cliente.', 'reason' => 'Você recebeu esta mensagem porque um escritório informou este e-mail para convidar você ao Portal do Cliente.', 'note' => self::INVITATION_NOTE, 'fallback' => true],
            'superadmin.invite' => ['category' => 'Convite de acesso', 'preheader' => 'Defina sua senha para acessar a administração da plataforma.', 'reason' => 'Você recebeu esta mensagem porque um administrador da plataforma concedeu acesso a este endereço.', 'note' => self::INVITATION_NOTE, 'fallback' => true],
            'tenant.owner' => $office('Seu acesso como titular de um escritório foi registrado.'),
            'tenant.owner.transfer' => $office('A titularidade de um escritório foi transferida.') + ['note' => 'Se não reconhece esta transferência, contate o suporte em suporte@orvya.net para verificar a operação.'],
            'tenant.deleted' => $office('A exclusão definitiva de um escritório foi concluída.'),
            'export.done' => ['reason' => 'Você recebeu esta mensagem porque solicitou uma exportação de dados no painel de administração do Orvya.', 'note' => 'A exportação pode conter dados pessoais e informações confidenciais. Baixe em um dispositivo protegido e compartilhe somente com pessoas autorizadas.'] + $office('Sua exportação está pronta para consulta no painel autorizado.'),
            'discontinued.notice' => ['note' => 'Peça a exportação somente pelo canal oficial (suporte@orvya.net). O Orvya não solicita senhas, códigos ou arquivos de certificado por e-mail.'] + $office('Peça a exportação dos registros de recursos descontinuados dentro do prazo.'),
            'tenant-suspended' => $office('Consulte as orientações para regularizar o acesso ao escritório.'),
            'trial-welcome' => $office('Em três passos, seus processos e publicações chegam sozinhos.'),
            'trial-oab' => $office('Informe a sua OAB para trazer os processos e acompanhar as publicações do DJEN.'),
            'trial-ending' => $office('Seu teste grátis termina em 2 dias. Confira os planos.'),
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
            'cli.alert' => $operation('Confira um acesso ao servidor pela CLI do Super Admin.'),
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

    /** Código em destaque pelo tamanho e pelo espaçamento, sem fundo. */
    public static function mailCode(string $code): string
    {
        $t = self::theme();

        return '<p style="margin:0 0 16px;font-size:24px;line-height:32px;font-weight:500;letter-spacing:4px;color:'.$t['text'].'"><strong style="font-weight:500">'.self::escapeHtml($code).'</strong></p>';
    }

    /**
     * Tabela de detalhes com fios entre as linhas, sem fundo: rótulos em cinza numa coluna de 140 px e valores no tom do texto.
     *
     * @param  list<array{0: string, 1: string}>  $rows
     */
    public static function mailDetails(array $rows): string
    {
        return self::mailDetailsHtml(array_map(static fn (array $row) => [$row[0], self::escapeHtml($row[1])], $rows));
    }

    /**
     * A mesma tabela de `mailDetails`, com o valor já em HTML (link, quebra de linha), escapado por quem chama.
     *
     * @param  list<array{0: string, 1: string}>  $rows
     */
    public static function mailDetailsHtml(array $rows): string
    {
        $t = self::theme();
        $cells = '';
        foreach ($rows as [$label, $value]) {
            $cells .= '<tr><td width="140" style="width:140px;padding:10px 16px 10px 0;border-bottom:1px solid '.$t['border'].';color:'.$t['muted'].';font-size:14px;line-height:22px;vertical-align:top">'.self::escapeHtml($label).'</td><td style="padding:10px 0;border-bottom:1px solid '.$t['border'].';font-size:14px;line-height:22px;color:'.$t['text'].';vertical-align:top;word-break:break-word">'.$value.'</td></tr>';
        }

        return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;border-top:1px solid '.$t['border'].'">'.$cells.'</table>';
    }

    /** Título de seção da mensagem, em Medium de 16 px. */
    public static function mailHeading(string $text): string
    {
        $t = self::theme();

        return '<h2 style="margin:28px 0 12px;font-size:16px;line-height:24px;font-weight:500;color:'.$t['text'].'">'.self::escapeHtml($text).'</h2>';
    }

    /**
     * A notificação como aparece no sino e na página Notificações: título, vínculo (processo, atividade, contato), texto,
     * categoria e hora, entre dois fios.
     *
     * @param  array{title: string, context?: string|null, body?: string|null, meta?: string|null}  $n
     */
    public static function mailNotification(array $n): string
    {
        $t = self::theme();
        $html = '<p style="margin:0;font-size:15px;line-height:22px;font-weight:500;color:'.$t['text'].'">'.self::escapeHtml($n['title']).'</p>';
        if (! empty($n['context'])) {
            $html .= '<p style="margin:4px 0 0;font-size:14px;line-height:22px;color:'.$t['text'].'">'.self::escapeHtml($n['context']).'</p>';
        }
        if (! empty($n['body'])) {
            $html .= '<div style="margin:8px 0 0;font-size:14px;line-height:22px;color:'.$t['body'].'">'.self::mailLongText($n['body']).'</div>';
        }
        if (! empty($n['meta'])) {
            $html .= '<p style="margin:8px 0 0;font-size:13px;line-height:20px;color:'.$t['muted'].'">'.self::escapeHtml($n['meta']).'</p>';
        }

        return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td style="padding:16px 0;border-top:1px solid '.$t['border'].';border-bottom:1px solid '.$t['border'].';word-break:break-word">'.$html.'</td></tr></table>';
    }

    /**
     * Registros em sequência (andamentos, publicações, atividades), separados por um fio: linha de apoio em cinza,
     * título em Medium, tabela de detalhes, texto completo (com o rótulo do bloco, como "Observações"), blocos
     * seguintes já em HTML (`after`) e linhas finais em cinza.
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
                $cell .= '<p style="margin:0 0 6px;font-size:15px;line-height:22px;font-weight:500;color:'.$t['text'].'">'.self::escapeHtml($entry['title']).'</p>';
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
     * Layout único de todos os e-mails, corporativo e sem fundos, quadros ou ícones: só o botão tem cor. Cada modelo troca os
     * textos e o botão. Coluna de 560 px sobre branco, HTML tabular com estilos inline (Outlook, Gmail e telas estreitas) e
     * a Inter hospedada no Orvya onde o leitor aceita fontes web; os demais usam a pilha de fontes dos tokens.
     *
     * 1. Cabeçalho: logo de 96 px (PNG embutido por Content-ID) e um fio.
     * 2. Mensagem: título, texto do modelo, botão, endereço do botão por extenso (só nos modelos com `fallback`, que
     *    dependem do link) e nota.
     * 3. Rodapé: segurança e suporte, motivo do envio, copyright e links, sem o endereço do aplicativo nem o da empresa.
     *    Nos avisos a quem não tem conta (o cliente do escritório), `help` troca a linha de segurança e suporte e
     *    `unsubscribe` é o rótulo do único link de descadastro, trocado no envio.
     *
     * O `preheader` só aparece na prévia da caixa de entrada.
     *
     * @param  array{label: string, url: string}|null  $cta
     * @param  array<string, mixed>|null  $info
     */
    public static function mailLayout(string $title, string $bodyHtml, ?array $cta = null, ?array $info = null): string
    {
        $info ??= ['category' => 'Gestão do escritório', 'preheader' => 'Confira uma atualização do Orvya.', 'reason' => 'Você recebeu esta mensagem em razão de uma operação relacionada ao Orvya.'];
        $t = self::theme();
        $e = self::escapeHtml(...);
        $app = $e(rtrim((string) config('orvya.app_url'), '/'));
        $small = 'font-size:13px;line-height:20px;color:'.$t['muted'];
        $footerLink = 'color:'.$t['muted'].';text-decoration:underline';
        $support = self::MAIL_SUPPORT;

        $action = '';
        if ($cta) {
            $url = $e(self::safeActionUrl($cta['url']));
            $action = '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 0"><tr><td bgcolor="'.$t['action'].'" style="background-color:'.$t['action'].';border-radius:4px;mso-padding-alt:12px 20px"><a class="email-action" href="'.$url.'" style="display:inline-block;padding:12px 20px;border-radius:4px;color:'.$t['actionText'].';font-family:'.$t['font'].';font-size:14px;line-height:16px;font-weight:500;text-decoration:none;mso-padding-alt:0"><!--[if mso]><i style="mso-font-width:180%;mso-text-raise:18pt" hidden>&emsp;</i><![endif]-->'.$e($cta['label']).'<!--[if mso]><i style="mso-font-width:180%" hidden>&emsp;&#8203;</i><![endif]--></a></td></tr></table>';
            if (! empty($info['fallback'])) {
                $action .= "\n".'<p class="email-fallback" style="margin:16px 0 0;'.$small.'">Se o botão não funcionar, copie e cole este endereço no navegador:<br><a href="'.$url.'" style="color:'.$t['link'].';word-break:break-all;overflow-wrap:anywhere">'.$url.'</a></p>';
            }
        }
        $note = ! empty($info['note']) ? '<p style="margin:24px 0 0;'.$small.'">'.$e($info['note']).'</p>' : '';
        $links = [];
        if (! empty($info['preferences'])) {
            $links[$app.'/app/profile/notifications'] = 'Preferências de notificação';
            // Trocado no envio (MailService) pelo descadastro em um clique deste aviso.
            $links[Unsubscribe::PLACEHOLDER] = 'Parar de receber este aviso';
        } elseif (! empty($info['unsubscribe'])) {
            // Aviso a quem não tem conta (o cliente do escritório): só o descadastro em um clique, também trocado no envio.
            $links[Unsubscribe::PLACEHOLDER] = $e((string) $info['unsubscribe']);
        }
        // Quem não tem conta não fala com o suporte do Orvya: o aviso diz com quem falar (`help`).
        $help = ! empty($info['help'])
            ? $e((string) $info['help'])
            : 'Por segurança, o Orvya nunca pede sua senha por e-mail. Precisa de ajuda? Escreva para <a href="mailto:'.$support.'" style="'.$footerLink.'">'.$support.'</a>.';
        $links[$e((string) config('brand.links.privacy'))] = 'Política de Privacidade';
        $links[$e((string) config('brand.links.terms'))] = 'Termos de Uso';
        $linkRow = implode(' &nbsp;|&nbsp; ', array_map(static fn (string $href, string $label) => '<a href="'.$href.'" style="'.$footerLink.';white-space:nowrap">'.$label.'</a>', array_keys($links), $links));
        $year = now('America/Sao_Paulo')->year;
        $company = self::COMPANY;
        $logoCid = self::MAIL_LOGO_CID;
        $moreCss = str_contains($bodyHtml, 'class="email-more"') ? '<style>'.self::MORE_CSS.'</style>' : '';
        $fontUrl = $app.'/assets/fonts/inter';
        $fontCss = <<<HTML
<!--[if !mso]><!--><style>
@font-face{font-family:'Inter';font-weight:100 900;font-style:normal;src:url("{$fontUrl}/inter-4.1-variable.woff2") format("woff2")}
@font-face{font-family:'Inter';font-weight:100 900;font-style:italic;src:url("{$fontUrl}/inter-4.1-italic-variable.woff2") format("woff2")}
</style><!--<![endif]-->
HTML;

        return <<<HTML
<!doctype html>
<html lang="pt-BR" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>{$e($title)} — Orvya</title>
{$fontCss}
<style>body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt}img{border:0;outline:none;text-decoration:none}.email-copy p{margin:0 0 16px}.email-copy>:last-child{margin-bottom:0!important}.email-copy li{margin-bottom:8px}.email-copy strong{color:{$t['text']};font-weight:500}.email-copy a{color:{$t['link']}}@media screen and (max-width:620px){.email-outer{padding:24px 20px!important}}</style>{$moreCss}</head>
<body style="margin:0;padding:0;width:100%;background:{$t['surface']};color:{$t['body']};font-family:{$t['font']};font-weight:400">
<div data-preheader="true" style="display:none!important;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all" aria-hidden="true">{$e($info['preheader'])}</div>
<div role="main" aria-label="Mensagem do Orvya">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="email-outer" align="center" style="padding:40px 24px">
<!--[if mso]><table role="presentation" width="560" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;text-align:left;font-family:{$t['font']};font-weight:400">
<tr><td style="padding:0 0 20px;border-bottom:1px solid {$t['border']}"><img src="cid:{$logoCid}" alt="Orvya" width="96" height="28" style="display:block;width:96px;height:28px;color:{$t['brand']};font-family:{$t['font']};font-size:20px;font-weight:500"></td></tr>
<tr><td style="padding:32px 0;color:{$t['body']};font-family:{$t['font']}">
<h1 style="margin:0 0 20px;font-size:20px;line-height:28px;font-weight:500;color:{$t['text']}">{$e($title)}</h1>
<div class="email-copy" style="font-size:15px;line-height:24px;color:{$t['body']};word-break:break-word">{$bodyHtml}</div>
{$action}
{$note}
</td></tr>
<tr><td style="padding:20px 0 0;border-top:1px solid {$t['border']};font-size:12px;line-height:18px;color:{$t['muted']};font-family:{$t['font']}">
<p style="margin:0 0 10px">{$help}</p>
<p style="margin:0 0 10px">{$e($info['reason'])}</p>
<p style="margin:0 0 10px">© {$year} {$company}</p>
<p style="margin:0">{$linkRow}</p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></div></body></html>
HTML;
    }

    /**
     * @param  array{label: string, url: string}|null  $cta
     * @param  array{preheader?: string}  $overrides  prévia do aviso na caixa de entrada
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
