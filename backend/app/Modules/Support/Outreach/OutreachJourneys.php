<?php

namespace App\Modules\Support\Outreach;

/**
 * Jornadas das mensagens automáticas (a estratégia de relacionamento e cobrança pelo WhatsApp do Orvya). Cada uma tem
 * a finalidade do consentimento (ACCOUNT para os avisos da conta e da assinatura, MARKETING para novidades e ofertas),
 * o modelo recomendado (WhatsAppTemplatesService::RECOMMENDED), quando sai e quem recebe. Os dias de cada uma são
 * ajustados no Super Admin › Atendimento › Mensagens automáticas.
 *
 * Conta e cobrança (Utilidade): boas-vindas ao ativar os avisos, fim do teste grátis, fatura vencendo, vence hoje, em
 * atraso (nos dias da régua de inadimplência), aviso de suspensão, acesso suspenso e pagamento confirmado depois do
 * atraso. Relacionamento e marketing (só com o aceite de novidades): dicas para começar, teste encerrado, quem não
 * entra há um tempo e o plano anual.
 */
final class OutreachJourneys
{
    public const GROUPS = [
        'account' => 'Conta e cobrança',
        'marketing' => 'Relacionamento e marketing',
    ];

    /**
     * @var array<string, array{label: string, group: string, purpose: string, template: string, description: string, audience: string, enabled: bool, days: list<int>|null, daysLabel?: string, daysMax?: int}>
     */
    public const JOURNEYS = [
        'welcome' => [
            'label' => 'Boas-vindas',
            'group' => 'account', 'purpose' => 'ACCOUNT', 'template' => 'orvya_boas_vindas',
            'description' => 'A primeira mensagem, logo depois do cadastro: ao concluir o cadastro, a pessoa aceita os avisos da conta pelo texto legal da tela. Também sai para quem ativa os avisos no app (aviso do primeiro acesso ou Meu perfil › Notificações). Uma vez por número; quem já respondeu PARAR não recebe.',
            'audience' => 'Quem se cadastrou ou ativou os avisos da conta',
            'enabled' => true, 'days' => null,
        ],
        'trial_ending' => [
            'label' => 'Fim do teste grátis',
            'group' => 'account', 'purpose' => 'ACCOUNT', 'template' => 'orvya_teste_terminando',
            'description' => 'Nos dias antes do fim do teste grátis, se o escritório ainda não assinou.',
            'audience' => 'Administradores do escritório em teste',
            'enabled' => true, 'days' => [3, 1], 'daysLabel' => 'Dias antes do fim do teste', 'daysMax' => 30,
        ],
        'invoice_due' => [
            'label' => 'Fatura vencendo',
            'group' => 'account', 'purpose' => 'ACCOUNT', 'template' => 'orvya_fatura_vencendo',
            'description' => 'Nos dias antes do vencimento da fatura da assinatura em aberto, paga por PIX ou boleto (no cartão, a cobrança é automática).',
            'audience' => 'Administradores do escritório',
            'enabled' => true, 'days' => [3], 'daysLabel' => 'Dias antes do vencimento', 'daysMax' => 15,
        ],
        'invoice_due_today' => [
            'label' => 'Fatura vence hoje',
            'group' => 'account', 'purpose' => 'ACCOUNT', 'template' => 'orvya_fatura_vence_hoje',
            'description' => 'No dia do vencimento, se a fatura por PIX ou boleto ainda estiver em aberto.',
            'audience' => 'Administradores do escritório',
            'enabled' => true, 'days' => null,
        ],
        'invoice_overdue' => [
            'label' => 'Fatura em atraso',
            'group' => 'account', 'purpose' => 'ACCOUNT', 'template' => 'orvya_fatura_vencida',
            'description' => 'Nos dias de atraso dos avisos da régua de inadimplência (Financeiro › Inadimplência), junto com o e-mail. Régua pausada para o escritório: não sai.',
            'audience' => 'Administradores do escritório',
            'enabled' => true, 'days' => null,
        ],
        'suspension_warning' => [
            'label' => 'Aviso de suspensão',
            'group' => 'account', 'purpose' => 'ACCOUNT', 'template' => 'orvya_aviso_suspensao',
            'description' => 'No último aviso da régua, antes da suspensão, com a data a partir da qual o acesso pode ser suspenso. Só com a régua ligada.',
            'audience' => 'Administradores do escritório',
            'enabled' => true, 'days' => null,
        ],
        'suspended' => [
            'label' => 'Acesso suspenso',
            'group' => 'account', 'purpose' => 'ACCOUNT', 'template' => 'orvya_acesso_suspenso',
            'description' => 'Quando a régua suspende o escritório por falta de pagamento.',
            'audience' => 'Administradores do escritório',
            'enabled' => true, 'days' => null,
        ],
        'payment_confirmed' => [
            'label' => 'Pagamento confirmado',
            'group' => 'account', 'purpose' => 'ACCOUNT', 'template' => 'orvya_pagamento_confirmado',
            'description' => 'Quando é paga uma fatura que estava vencida. Os pagamentos em dia não recebem mensagem (o e-mail continua).',
            'audience' => 'Administradores do escritório',
            'enabled' => true, 'days' => null,
        ],
        'onboarding_tips' => [
            'label' => 'Dicas para começar',
            'group' => 'marketing', 'purpose' => 'MARKETING', 'template' => 'orvya_dicas_primeiros_passos',
            'description' => 'Alguns dias depois do cadastro do escritório, durante o teste grátis: os primeiros passos que mais ajudam. Uma vez por pessoa.',
            'audience' => 'Quem aceitou novidades, no escritório em teste',
            'enabled' => false, 'days' => [2], 'daysLabel' => 'Dias depois do cadastro', 'daysMax' => 14,
        ],
        'trial_offer' => [
            'label' => 'Teste encerrado',
            'group' => 'marketing', 'purpose' => 'MARKETING', 'template' => 'orvya_teste_encerrado',
            'description' => 'Depois do fim do teste grátis sem assinatura: os dados continuam guardados e é só escolher um plano.',
            'audience' => 'Administradores que aceitaram novidades',
            'enabled' => false, 'days' => [1], 'daysLabel' => 'Dias depois do fim do teste', 'daysMax' => 30,
        ],
        'reactivation' => [
            'label' => 'Sentimos sua falta',
            'group' => 'marketing', 'purpose' => 'MARKETING', 'template' => 'orvya_sentimos_sua_falta',
            'description' => 'Para quem não entra no app há um tempo, com o escritório ativo e em dia. No máximo uma vez a cada 60 dias.',
            'audience' => 'Quem aceitou novidades',
            'enabled' => false, 'days' => [21], 'daysLabel' => 'Dias sem entrar', 'daysMax' => 180,
        ],
        'annual_plan' => [
            'label' => 'Plano anual',
            'group' => 'marketing', 'purpose' => 'MARKETING', 'template' => 'orvya_plano_anual',
            'description' => 'Para o escritório no plano mensal, em dia, há algum tempo: a vantagem do plano anual. Uma vez por pessoa.',
            'audience' => 'Administradores que aceitaram novidades',
            'enabled' => false, 'days' => [90], 'daysLabel' => 'Dias de assinatura mensal', 'daysMax' => 720,
        ],
    ];

    /** Rótulo da jornada (para a tela e o assistente). */
    public static function label(string $key): string
    {
        return self::JOURNEYS[$key]['label'] ?? $key;
    }

    public static function category(string $key): string
    {
        return (self::JOURNEYS[$key]['purpose'] ?? 'ACCOUNT') === 'MARKETING' ? 'MARKETING' : 'UTILITY';
    }

    /**
     * O que cada botão de resposta rápida de um modelo faz quando a pessoa toca: pelo texto do botão (os modelos podem
     * ser editados). Sem correspondência, o toque vira uma mensagem comum.
     */
    public static function buttonAction(string $text): ?string
    {
        $t = mb_strtolower(trim($text));
        $t = strtr($t, ['á' => 'a', 'à' => 'a', 'ã' => 'a', 'â' => 'a', 'é' => 'e', 'ê' => 'e', 'í' => 'i', 'ó' => 'o', 'õ' => 'o', 'ô' => 'o', 'ú' => 'u', 'ç' => 'c']);

        return match (true) {
            (bool) preg_match('/\b(parar|sair|nao quero|cancelar inscricao|descadastr)/u', $t) => 'stop',
            (bool) preg_match('/e-?mail/u', $t) => 'email',
            (bool) preg_match('/\bja pag|\bpaguei\b/u', $t) => 'paid',
            (bool) preg_match('/\b(equipe|atendente|suporte|pessoa)\b|\bquero ajuda\b/u', $t) => 'team',
            (bool) preg_match('/\b(saber mais|tenho interesse|quero|me conta|conhecer)\b/u', $t) => 'more',
            default => null,
        };
    }
}
