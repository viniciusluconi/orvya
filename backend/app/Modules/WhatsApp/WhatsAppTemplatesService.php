<?php

namespace App\Modules\WhatsApp;

use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\WhatsAppTemplate;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Modelos de mensagem da conta WhatsApp Business: sincronização com a Meta (de hora em hora e pelos
 * eventos do webhook), criação, edição, duplicação, exclusão (na Meta, sem desfazer) e os modelos recomendados: os do
 * atendimento e os de campanha (a equipe envia) e os das mensagens automáticas (Super Admin › Atendimento › Mensagens
 * automáticas). Os
 * de Marketing levam sempre o botão para parar: as jornadas só os enviam para quem aceitou novidades (OutreachConsent),
 * e a equipe, em Enviar modelo, não os envia para quem pediu para parar.
 */
class WhatsAppTemplatesService
{
    /** Rodapé dos avisos automáticos (sem variável, até 60 caracteres). */
    public const FOOTER_NOTICES = 'Responda PARAR para não receber estes avisos.';

    /** Rodapé dos modelos de campanha (sem variável, até 60 caracteres). */
    public const FOOTER_CAMPAIGNS = 'Ofertas do Orvya · condições em orvya.net/planos';

    /** Planos e preços no site: mostra a campanha vigente para quem ainda não tem conta e para quem já tem. */
    private const SITE_PLANS = '{site}/planos';

    /**
     * Modelos recomendados (pt_BR, com a marca *Orvya*): os do atendimento (a equipe envia para começar ou retomar a
     * conversa), os das mensagens automáticas, um por jornada (OutreachJourneys), e os de campanha, que a equipe envia
     * em qualquer campanha trocando só os valores (campanha, oferta, preço, prazo e cupom). Os textos passam pela
     * aprovação do responsável antes de irem para a análise da Meta (Atendimento › WhatsApp › Modelos › Recomendados);
     * os de campanha foram aprovados em 17/11/2026, e todos foram revistos em 24/11/2026 (tom mais acolhedor, sem falar
     * de fatura, cobrança ou compra no primeiro contato). Nos links, `{app}` vira o endereço do aplicativo e `{site}` o do
     * site (`config/brand.php`) na criação. A tela do plano é `/app/plan` (Plano de uso).
     *
     * @var array<string, array{label: string, group: string, journey?: string, category: string, header?: string, body: string, footer: string, buttons: list<array{type: string, text: string, url?: string}>}>
     */
    public const RECOMMENDED = [
        'orvya_retomar_atendimento' => [
            'label' => 'Retomar o atendimento depois das 24 h',
            'group' => 'support',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}! Aqui é a equipe de suporte do *Orvya* 😊\n\nQueremos continuar ajudando você. É só responder esta mensagem para retomarmos a conversa de onde paramos.",
            'footer' => 'Suporte Orvya · suporte@orvya.net',
            // A Meta reclassificou este modelo como Marketing: o botão de parar fica para valer nas duas categorias.
            'buttons' => [['type' => 'reply', 'text' => 'Continuar o atendimento'], ['type' => 'reply', 'text' => 'Parar mensagens']],
        ],
        'orvya_resposta_equipe' => [
            'label' => 'Avisar que a equipe respondeu',
            'group' => 'support',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}! A equipe do *Orvya* já respondeu ao seu pedido de suporte. 💬\n\nToque no botão abaixo para ver a resposta e seguir com o atendimento. Estamos por aqui!",
            'footer' => 'Suporte Orvya · suporte@orvya.net',
            'buttons' => [['type' => 'reply', 'text' => 'Ver a resposta']],
        ],
        // Primeira mensagem depois do cadastro: só acolhe e oferece ajuda, sem falar de fatura, cobrança ou compra.
        'orvya_boas_vindas' => [
            'label' => 'Boas-vindas ao Orvya (primeira mensagem depois do cadastro)',
            'group' => 'account', 'journey' => 'welcome',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}! 👋 Que bom ter você no *Orvya*!\n\nSeu escritório já tem um espaço pronto para reunir processos, prazos, publicações e clientes em um só lugar.\n\nPor este número, vamos mandar os avisos importantes da sua conta. E, se surgir qualquer dúvida para dar os primeiros passos, é só responder esta mensagem: a nossa equipe ajuda você com prazer.",
            'footer' => self::FOOTER_NOTICES,
            'buttons' => [['type' => 'url', 'text' => 'Começar a usar', 'url' => '{app}/app'], ['type' => 'reply', 'text' => 'Quero ajuda para começar']],
        ],
        'orvya_teste_terminando' => [
            'label' => 'Fim do teste grátis',
            'group' => 'account', 'journey' => 'trial_ending',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}! Passando para avisar que o teste grátis do *Orvya* no escritório {{escritorio}} vai até {{data}}. 🗓️\n\nPara seguir com tudo o que vocês já organizaram, sem interrupção, um administrador pode escolher o plano em Plano de uso.\n\nFicou com alguma dúvida? É só responder esta mensagem que a gente ajuda.",
            'footer' => self::FOOTER_NOTICES,
            'buttons' => [['type' => 'url', 'text' => 'Ver os planos', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Falar com a equipe']],
        ],
        'orvya_fatura_vencendo' => [
            'label' => 'Fatura vencendo',
            'group' => 'account', 'journey' => 'invoice_due',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}! Tudo bem? Um lembrete rápido do *Orvya*: a fatura da assinatura do escritório {{escritorio}}, de {{valor}}, vence em {{vencimento}}.\n\nVocê pode pagar por PIX ou boleto em Plano de uso. Se já pagou, é só desconsiderar esta mensagem. Obrigado!",
            'footer' => self::FOOTER_NOTICES,
            'buttons' => [['type' => 'url', 'text' => 'Ver a fatura', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Receber por e-mail'], ['type' => 'reply', 'text' => 'Já paguei']],
        ],
        'orvya_fatura_vence_hoje' => [
            'label' => 'Fatura vence hoje',
            'group' => 'account', 'journey' => 'invoice_due_today',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}! Só para lembrar: a fatura da assinatura do *Orvya* do escritório {{escritorio}}, de {{valor}}, vence hoje.\n\nPelo PIX, a confirmação sai em poucos minutos. Se já pagou, é só desconsiderar esta mensagem. Obrigado!",
            'footer' => self::FOOTER_NOTICES,
            'buttons' => [['type' => 'url', 'text' => 'Ver a fatura', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Receber por e-mail'], ['type' => 'reply', 'text' => 'Já paguei']],
        ],
        'orvya_fatura_vencida' => [
            'label' => 'Fatura em atraso',
            'group' => 'account', 'journey' => 'invoice_overdue',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}. Notamos que a fatura da assinatura do *Orvya* do escritório {{escritorio}}, de {{valor}}, venceu em {{vencimento}} e ainda aparece em aberto.\n\nPara manter o acesso normalmente, você pode pagar em Plano de uso. Se já pagou, toque em Já paguei que a gente confere. Qualquer dúvida, estamos por aqui.",
            'footer' => self::FOOTER_NOTICES,
            'buttons' => [['type' => 'url', 'text' => 'Ver a fatura', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Receber por e-mail'], ['type' => 'reply', 'text' => 'Já paguei']],
        ],
        'orvya_aviso_suspensao' => [
            'label' => 'Aviso de suspensão',
            'group' => 'account', 'journey' => 'suspension_warning',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}. A fatura da assinatura do *Orvya* do escritório {{escritorio}}, de {{valor}}, está em aberto desde {{vencimento}}. Sem a confirmação do pagamento, o acesso do escritório pode ser suspenso a partir de {{data}}.\n\nVocê pode pagar em Plano de uso. Se precisar de ajuda, é só responder esta mensagem: a nossa equipe ajuda você.",
            'footer' => self::FOOTER_NOTICES,
            'buttons' => [['type' => 'url', 'text' => 'Ver a fatura', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Receber por e-mail'], ['type' => 'reply', 'text' => 'Falar com a equipe']],
        ],
        'orvya_acesso_suspenso' => [
            'label' => 'Acesso suspenso',
            'group' => 'account', 'journey' => 'suspended',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}. O acesso do escritório {{escritorio}} ao *Orvya* está suspenso porque a fatura de {{valor}} segue em aberto.\n\nOs dados do escritório continuam guardados com segurança, e o acesso volta assim que o pagamento for confirmado. Um administrador pode pagar em Plano de uso, e a nossa equipe está aqui se precisar de ajuda.",
            'footer' => self::FOOTER_NOTICES,
            'buttons' => [['type' => 'url', 'text' => 'Regularizar o acesso', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Receber por e-mail'], ['type' => 'reply', 'text' => 'Falar com a equipe']],
        ],
        'orvya_pagamento_confirmado' => [
            'label' => 'Pagamento confirmado',
            'group' => 'account', 'journey' => 'payment_confirmed',
            'category' => 'UTILITY',
            'body' => "Olá, {{nome}}! Recebemos o pagamento de {{valor}} da assinatura do *Orvya* do escritório {{escritorio}}. Muito obrigado pela confiança! 💙\n\nA fatura já aparece como paga em Plano de uso. Bom trabalho por aí!",
            'footer' => self::FOOTER_NOTICES,
            'buttons' => [['type' => 'url', 'text' => 'Abrir o Orvya', 'url' => '{app}/app']],
        ],
        'orvya_dicas_primeiros_passos' => [
            'label' => 'Dicas para começar',
            'group' => 'marketing', 'journey' => 'onboarding_tips',
            'category' => 'MARKETING',
            'body' => "Olá, {{nome}}! 😊 Separamos três passos que fazem diferença nos primeiros dias com o *Orvya*:\n\n1️⃣ Cadastre ou busque os processos do escritório\n2️⃣ Ative o monitoramento das publicações\n3️⃣ Convide a equipe do escritório {{escritorio}}\n\nA central de ajuda mostra cada passo. Se preferir, é só responder esta mensagem que a gente ajuda.",
            'footer' => 'Novidades do Orvya',
            'buttons' => [['type' => 'url', 'text' => 'Abrir a central de ajuda', 'url' => '{site}/ajuda'], ['type' => 'reply', 'text' => 'Quero ajuda'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        'orvya_teste_encerrado' => [
            'label' => 'Teste encerrado',
            'group' => 'marketing', 'journey' => 'trial_offer',
            'category' => 'MARKETING',
            'body' => "Olá, {{nome}}! O teste grátis do escritório {{escritorio}} no *Orvya* terminou, e os dados continuam guardados. 💙\n\nQuando quiser voltar, é só escolher um plano e seguir de onde parou, com processos, prazos, publicações e financeiro no mesmo lugar. Se tiver qualquer dúvida, a nossa equipe responde por aqui.",
            'footer' => 'Novidades do Orvya',
            'buttons' => [['type' => 'url', 'text' => 'Ver os planos', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Quero saber mais'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        'orvya_sentimos_sua_falta' => [
            'label' => 'Sentimos sua falta',
            'group' => 'marketing', 'journey' => 'reactivation',
            'category' => 'MARKETING',
            'body' => "Olá, {{nome}}! Sentimos sua falta no *Orvya*. 👋\n\nOs processos, prazos e publicações do escritório {{escritorio}} continuam atualizados por lá, esperando por você. A central de ajuda tem guias rápidos para retomar, e a nossa equipe também ajuda por aqui.",
            'footer' => 'Novidades do Orvya',
            'buttons' => [['type' => 'url', 'text' => 'Abrir o Orvya', 'url' => '{app}/app'], ['type' => 'reply', 'text' => 'Quero saber mais'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        'orvya_plano_anual' => [
            'label' => 'Plano anual',
            'group' => 'marketing', 'journey' => 'annual_plan',
            'category' => 'MARKETING',
            'body' => "Olá, {{nome}}! Que bom ver o escritório {{escritorio}} usando o *Orvya*. 💙\n\nVocê sabia que, no plano anual, o valor fica menor do que em 12 meses do mensal e não muda durante o ano? Se fizer sentido para vocês, os detalhes estão em Plano de uso.",
            'footer' => 'Novidades do Orvya',
            'buttons' => [['type' => 'url', 'text' => 'Conhecer o plano anual', 'url' => '{app}/app/plan?cycle=YEARLY'], ['type' => 'reply', 'text' => 'Quero saber mais'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        // Campanhas: a equipe envia em Enviar modelo e digita a campanha, a oferta, o preço e o prazo (e o cupom).
        'orvya_campanha_abertura' => [
            'label' => 'Campanha: abertura',
            'group' => 'campaign',
            'category' => 'MARKETING',
            'header' => '{{campanha}} no Orvya',
            'body' => "Olá, {{nome}}! 🎉 A campanha começou, e esta é uma ótima hora para organizar processos, prazos, publicações e o financeiro do escritório pagando menos.\n\n*Agora com {{oferta}}, a partir de {{preco}}!* 💙\n\nAs condições especiais valem até {{prazo}}. Se quiser ajuda para escolher o plano ideal, é só responder esta mensagem.",
            'footer' => self::FOOTER_CAMPAIGNS,
            'buttons' => [['type' => 'url', 'text' => 'Conhecer as ofertas', 'url' => self::SITE_PLANS], ['type' => 'reply', 'text' => 'Falar com a equipe'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        'orvya_campanha_plano' => [
            'label' => 'Campanha: plano em destaque',
            'group' => 'campaign',
            'category' => 'MARKETING',
            'header' => '{{campanha}} no Orvya',
            'body' => "👀 Já conhece tudo o que o plano *{{plano}}* faz pelo seu escritório?\n\n✅ Processos monitorados, com andamentos automáticos\n✅ Publicações do DJEN pelos nomes e OABs do escritório\n✅ Prazos e tarefas com responsável\n✅ Financeiro e honorários organizados\n🎁 Portal do cliente incluso!\n\n*Nesta campanha, você tem tudo isso a partir de {{preco}} no plano anual.* Quer ajuda para decidir? É só responder esta mensagem.",
            'footer' => self::FOOTER_CAMPAIGNS,
            'buttons' => [['type' => 'url', 'text' => 'Ver a oferta', 'url' => self::SITE_PLANS], ['type' => 'reply', 'text' => 'Falar com a equipe'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        'orvya_campanha_teste' => [
            'label' => 'Campanha: quem está no teste grátis',
            'group' => 'campaign',
            'category' => 'MARKETING',
            'header' => '{{campanha}} no Orvya',
            'body' => "🚀 Olá, {{nome}}! Como está sendo testar o *Orvya* no escritório {{escritorio}}?\n\nNesta campanha, dá para continuar com tudo o que você já configurou pagando menos: *{{oferta}}, a partir de {{preco}}.*\n\nProcessos, prazos e publicações seguem do jeito que estão, sem recomeçar nada. A condição vale até {{prazo}}, e a escolha do plano fica em Plano de uso.",
            'footer' => self::FOOTER_CAMPAIGNS,
            'buttons' => [['type' => 'url', 'text' => 'Escolher meu plano', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Falar com a equipe'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        'orvya_campanha_anual' => [
            'label' => 'Campanha: do mensal para o anual',
            'group' => 'campaign',
            'category' => 'MARKETING',
            'header' => '{{campanha}} no Orvya',
            'body' => "💡 Olá, {{nome}}! Que tal pagar menos pelo mesmo *Orvya*?\n\nHoje o escritório {{escritorio}} usa o plano *{{plano}}* no ciclo mensal. Nesta campanha, o mesmo plano no anual sai por *{{preco}}*:\n\n✅ Os mesmos recursos e limites de hoje\n✅ Um pagamento por ano, sem reajuste no meio do caminho\n✅ PIX, boleto ou cartão\n\nA condição vale até {{prazo}}, e a troca leva poucos minutos em Plano de uso.",
            'footer' => self::FOOTER_CAMPAIGNS,
            'buttons' => [['type' => 'url', 'text' => 'Ver o plano anual', 'url' => '{app}/app/plan?cycle=YEARLY'], ['type' => 'reply', 'text' => 'Falar com a equipe'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        'orvya_campanha_volta' => [
            'label' => 'Campanha: volte para o Orvya',
            'group' => 'campaign',
            'category' => 'MARKETING',
            'header' => '{{campanha}} no Orvya',
            'body' => "👋 Olá, {{nome}}! Os dados do escritório {{escritorio}} continuam guardados no *Orvya*, do jeito que você deixou.\n\nE esta campanha é um ótimo momento para voltar: *{{oferta}}, a partir de {{preco}}.*\n\nÉ só escolher o plano para retomar processos, prazos e publicações de onde parou. A condição vale até {{prazo}}. Vai ser ótimo ter você de volta!",
            'footer' => self::FOOTER_CAMPAIGNS,
            'buttons' => [['type' => 'url', 'text' => 'Voltar para o Orvya', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Falar com a equipe'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        'orvya_campanha_cupom' => [
            'label' => 'Campanha: cupom de desconto',
            'group' => 'campaign',
            'category' => 'MARKETING',
            'header' => '{{campanha}}: cupom para você',
            'body' => "🎟️ Olá, {{nome}}! Separamos um cupom especial para o escritório {{escritorio}}.\n\nUse o código *{{cupom}}* na contratação e garanta *{{oferta}}*.\n\nÉ simples: copie o código no botão abaixo, escolha o plano, toque em \"Tem um cupom de desconto?\" e cole. O desconto vale enquanto o plano e o ciclo forem mantidos.\n\n⏳ Válido até {{prazo}}. Qualquer dúvida, é só responder esta mensagem.",
            'footer' => self::FOOTER_CAMPAIGNS,
            'buttons' => [['type' => 'copy_code', 'text' => TemplateBuilder::COPY_CODE_TEXT], ['type' => 'url', 'text' => 'Usar meu cupom', 'url' => '{app}/app/plan'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
        'orvya_campanha_ultimos_dias' => [
            'label' => 'Campanha: últimos dias',
            'group' => 'campaign',
            'category' => 'MARKETING',
            'header' => 'Últimos dias: {{campanha}}',
            'body' => "⏰ Olá, {{nome}}! Passando para lembrar que as condições especiais vão só até *{{prazo}}*. Depois disso, os planos do *Orvya* voltam ao preço normal.\n\n*Ainda dá tempo de garantir {{oferta}}, a partir de {{preco}}.*\n\nA contratação leva poucos minutos, por PIX, boleto ou cartão. Se quiser ajuda, é só responder esta mensagem.",
            'footer' => self::FOOTER_CAMPAIGNS,
            'buttons' => [['type' => 'url', 'text' => 'Garantir minha oferta', 'url' => self::SITE_PLANS], ['type' => 'reply', 'text' => 'Falar com a equipe'], ['type' => 'reply', 'text' => 'Parar promoções']],
        ],
    ];

    public const RECOMMENDED_GROUPS = ['support' => 'Atendimento (a equipe envia)', 'account' => 'Mensagens automáticas: conta e cobrança', 'marketing' => 'Mensagens automáticas: relacionamento e marketing', 'campaign' => 'Campanhas e ofertas (a equipe envia)'];

    /**
     * Botões do recomendado com o endereço do aplicativo no lugar de `{app}` e o do site no de `{site}`. Sem endereço
     * https (desenvolvimento e testes), os botões de link saem: a Meta só aceita https.
     *
     * @param  list<array{type: string, text: string, url?: string}>  $buttons
     * @return list<array{type: string, text: string, url?: string}>
     */
    public static function recommendedButtons(array $buttons, ?string $name = null, ?string $group = null): array
    {
        $app = rtrim((string) config('orvya.app_url'), '/');
        $site = rtrim((string) config('brand.links.site'), '/');
        $out = [];
        foreach ($buttons as $b) {
            if (isset($b['url'])) {
                $b['url'] = str_replace(['{app}', '{site}'], [$app, $site], $b['url']);
                if (! str_starts_with($b['url'], 'https://')) {
                    continue;
                }
                // Campanhas e mensagens de relacionamento levam a origem no link (relatório de aquisição por campanha).
                if ($name !== null && in_array($group, ['campaign', 'marketing'], true)) {
                    $b['url'] = self::withUtm($b['url'], $name, $group === 'campaign' ? 'campanha' : 'relacionamento');
                }
            }
            $out[] = $b;
        }

        return $out;
    }

    /** Acrescenta utm_source=whatsapp, o meio e a campanha (o nome do modelo) a um link sem UTM. */
    public static function withUtm(string $url, string $campaign, string $medium): string
    {
        if (str_contains($url, 'utm_source=')) {
            return $url;
        }
        $campaign = (string) preg_replace('/[^a-z0-9_.-]/', '-', strtolower($campaign));

        return $url.(str_contains($url, '?') ? '&' : '?').http_build_query(['utm_source' => 'whatsapp', 'utm_medium' => $medium, 'utm_campaign' => $campaign]);
    }

    public function __construct(private WhatsAppSettings $settings, private AuditService $audit) {}

    /** @return list<array<string, mixed>> */
    public function rows(): array
    {
        return WhatsAppTemplate::admin()->where('status', '!=', 'DELETED')->orderBy('name')->orderBy('language')->get()
            ->map(fn (WhatsAppTemplate $t) => $this->row($t))->values()->all();
    }

    /** @return array<string, mixed> */
    public function row(WhatsAppTemplate $t): array
    {
        $form = TemplateBuilder::form($t);

        return [
            'id' => $t->id,
            'metaId' => $t->metaId,
            'name' => $t->name,
            'language' => $t->language,
            'languageLabel' => TemplateBuilder::LANGUAGES[$t->language] ?? $t->language,
            'category' => $t->category,
            'categoryLabel' => TemplateSchema::CATEGORY_LABELS[$t->category] ?? $t->category,
            'status' => $t->status,
            'statusLabel' => TemplateSchema::STATUS_LABELS[$t->status] ?? $t->status,
            'quality' => $t->quality,
            'qualityLabel' => $t->quality ? (TemplateSchema::QUALITY_LABELS[$t->quality] ?? $t->quality) : null,
            'rejectedReason' => $t->rejectedReason ? (TemplateSchema::REJECTION_LABELS[$t->rejectedReason] ?? $t->rejectedReason) : null,
            'statusDetail' => $t->statusDetail,
            'preview' => TemplateSchema::preview($t),
            'parameters' => TemplateSchema::parameters($t),
            'form' => $form,
            'editable' => $form !== null && in_array($t->status, ['APPROVED', 'REJECTED', 'PAUSED'], true),
            'deletable' => $t->status !== 'DISABLED',
            'sendable' => $t->status === 'APPROVED' && in_array($t->category, WhatsAppChannel::TEAM_CATEGORIES, true),
            'updatedAt' => $t->syncedAt ?? $t->updatedAt,
        ];
    }

    /** @return array<string, mixed> o que a aba Modelos precisa além da lista */
    public function catalog(): array
    {
        $existing = WhatsAppTemplate::admin()->where('status', '!=', 'DELETED')->where('language', 'pt_BR')->pluck('name')->all();

        return [
            'templates' => $this->rows(),
            'languages' => array_map(static fn ($v, $l) => ['value' => $v, 'label' => $l], array_keys(TemplateBuilder::LANGUAGES), TemplateBuilder::LANGUAGES),
            'categories' => array_map(static fn ($c) => ['value' => $c, 'label' => TemplateSchema::CATEGORY_LABELS[$c]], TemplateBuilder::CATEGORIES),
            'variables' => array_values(array_map(static fn ($k, $v) => ['key' => $k] + $v, array_keys(TemplateSchema::VARIABLES), TemplateSchema::VARIABLES)),
            'recommended' => array_values(array_map(static fn ($name, $r) => [
                'name' => $name, 'label' => $r['label'], 'group' => $r['group'], 'groupLabel' => self::RECOMMENDED_GROUPS[$r['group']], 'journey' => $r['journey'] ?? null,
                'category' => $r['category'], 'categoryLabel' => TemplateSchema::CATEGORY_LABELS[$r['category']], 'header' => $r['header'] ?? null, 'body' => $r['body'], 'footer' => $r['footer'],
                // `buttons` fica como a lista de textos (telas anteriores); `buttonList` traz o tipo e o link.
                'buttons' => array_column(self::recommendedButtons($r['buttons'], $name, $r['group']), 'text'), 'buttonList' => self::recommendedButtons($r['buttons'], $name, $r['group']),
                'exists' => in_array($name, $existing, true),
            ], array_keys(self::RECOMMENDED), self::RECOMMENDED)),
            'syncedAt' => $this->settings->snapshot()['templatesSyncedAt'] ?? null,
        ];
    }

    public function find(string $id): WhatsAppTemplate
    {
        return WhatsAppTemplate::admin()->where('id', $id)->first() ?? throw Errors::notFound('Modelo não encontrado.');
    }

    /** Traz os modelos da Meta (cria, atualiza e marca como excluídos os que sumiram). Devolve quantos vieram. */
    public function sync(?MetaClient $client = null): int
    {
        $remote = ($client ?? $this->settings->client())->templates();
        $seen = [];
        foreach ($remote as $t) {
            if (is_array($t) && is_string($t['name'] ?? null) && $t['name'] !== '') {
                $seen[] = $this->upsert($t)->id;
            }
        }
        WhatsAppTemplate::admin()->when($seen, static fn ($q) => $q->whereNotIn('id', $seen))->where('status', '!=', 'DELETED')->update(['status' => 'DELETED', 'syncedAt' => Carbon::now()]);
        $snapshot = $this->settings->snapshot();
        $snapshot['templatesSyncedAt'] = WhatsAppSettings::now();
        $this->settings->saveSnapshot($snapshot);

        return count($seen);
    }

    /** @param  array<string, mixed>  $t  modelo como a Graph API devolve */
    public function upsert(array $t, ?string $by = null, ?array $variables = null): WhatsAppTemplate
    {
        $language = str_replace('-', '_', (string) ($t['language'] ?? ''));
        $name = (string) ($t['name'] ?? '');
        $row = (! empty($t['id']) ? WhatsAppTemplate::admin()->where('metaId', (string) $t['id'])->first() : null)
            ?? WhatsAppTemplate::admin()->where('name', $name)->where('language', $language)->first();
        $quality = is_array($t['quality_score'] ?? null) ? ($t['quality_score']['score'] ?? null) : null;
        $reason = is_string($t['rejected_reason'] ?? null) && $t['rejected_reason'] !== 'NONE' ? $t['rejected_reason'] : null;
        $data = [
            'metaId' => ! empty($t['id']) && is_scalar($t['id']) ? (string) $t['id'] : $row?->metaId,
            'name' => $name !== '' ? $name : $row?->name,
            'language' => $language !== '' ? $language : $row?->language,
            'category' => strtoupper((string) ($t['category'] ?? $row?->category ?? 'UTILITY')),
            'status' => strtoupper((string) ($t['status'] ?? $row?->status ?? 'PENDING')),
            'parameterFormat' => isset($t['parameter_format']) && is_string($t['parameter_format']) ? strtoupper($t['parameter_format']) : $row?->parameterFormat,
            'components' => is_array($t['components'] ?? null) ? array_values($t['components']) : ($row?->components ?? []),
            'quality' => is_string($quality) ? strtoupper($quality) : $row?->quality,
            'rejectedReason' => $reason,
            'syncedAt' => Carbon::now(),
        ] + ($variables !== null ? ['variables' => $variables ?: null] : []);
        if ($row) {
            $row->update($data);

            return $row;
        }

        return WhatsAppTemplate::admin()->create($data + ['createdById' => $by]);
    }

    /**
     * Cria o modelo na Meta (fica "Em análise" até a aprovação) e guarda a versão que a Meta gravou.
     *
     * @param  array<string, mixed>  $data  formulário validado (Schemas::template)
     */
    public function create(array $data, ?string $by = null): WhatsAppTemplate
    {
        if (! in_array($data['category'] ?? '', TemplateBuilder::CATEGORIES, true)) {
            throw Errors::field('category', 'Escolha Utilidade, Marketing ou Autenticação.');
        }
        if (WhatsAppTemplate::admin()->where('name', $data['name'])->where('language', $data['language'])->where('status', '!=', 'DELETED')->exists()) {
            throw Errors::field('name', 'Já existe um modelo com este nome neste idioma.');
        }
        $this->assertValid($data);
        $built = TemplateBuilder::build($data);
        $client = $this->settings->client();
        try {
            $res = $client->createTemplate($built['payload']);
        } catch (MetaApiException $e) {
            Log::warning('WhatsApp: a Meta recusou o modelo', ['template' => $data['name'], 'error' => $e->getMessage()]);
            throw Errors::rule('WHATSAPP_META_ERROR', $e->getMessage());
        }
        $remote = ['id' => $res['id'] ?? null, 'name' => $data['name'], 'language' => $data['language'], 'category' => $res['category'] ?? $data['category'], 'status' => $res['status'] ?? 'PENDING', 'components' => $built['payload']['components']];
        if (! empty($res['id'])) {
            try {
                // Versão "oficial" do modelo (textos de autenticação e botões como a Meta guarda).
                $remote = $client->template((string) $res['id']) + $remote;
            } catch (MetaApiException) {
            }
        }
        $t = $this->upsert($remote, $by, $built['variables']);
        $this->audit->log(['action' => 'whatsapp.template.create', 'entity' => 'WhatsAppTemplate', 'entityId' => $t->id, 'tenantId' => null, 'after' => ['name' => $t->name, 'language' => $t->language, 'category' => $t->category, 'status' => $t->status]]);

        return $t;
    }

    /**
     * Edita os components na Meta (o modelo volta para análise) e relê a versão gravada. Nome, idioma e categoria não
     * mudam. Aprovado: até 1 edição a cada 24 h e 10 a cada 30 dias.
     *
     * @param  array<string, mixed>  $data
     */
    public function update(WhatsAppTemplate $t, array $data): WhatsAppTemplate
    {
        if (! in_array($t->status, ['APPROVED', 'REJECTED', 'PAUSED'], true)) {
            throw Errors::rule('WHATSAPP_TEMPLATE_LOCKED', 'Só modelos aprovados, recusados ou pausados podem ser editados.');
        }
        if (! $t->metaId) {
            throw Errors::rule('WHATSAPP_TEMPLATE_NO_ID', 'Este modelo ainda não tem ID na Meta: sincronize antes de editar.');
        }
        $data = ['name' => $t->name, 'language' => $t->language, 'category' => in_array($t->category, TemplateBuilder::CATEGORIES, true) ? $t->category : 'UTILITY'] + $data;
        $this->assertValid($data);
        $built = TemplateBuilder::build($data);
        $payload = ['components' => $built['payload']['components']] + array_intersect_key($built['payload'], ['message_send_ttl_seconds' => true]);
        $client = $this->settings->client();
        try {
            $client->editTemplate($t->metaId, $payload);
        } catch (MetaApiException $e) {
            throw Errors::rule('WHATSAPP_META_ERROR', $e->getMessage());
        }
        try {
            $this->upsert($client->template($t->metaId), null, $built['variables']);
        } catch (MetaApiException) {
            $t->update(['components' => $payload['components'], 'status' => 'PENDING', 'variables' => $built['variables'] ?: null]);
        }
        $this->audit->log(['action' => 'whatsapp.template.update', 'entity' => 'WhatsAppTemplate', 'entityId' => $t->id, 'tenantId' => null, 'after' => ['name' => $t->name, 'language' => $t->language]]);

        return $t->refresh();
    }

    /** Exclui na Meta, sem desfazer. Excluir um modelo aprovado bloqueia o nome por 30 dias; desativado não exclui. */
    public function delete(WhatsAppTemplate $t): void
    {
        if ($t->status === 'DISABLED') {
            throw Errors::rule('WHATSAPP_TEMPLATE_DISABLED', 'A Meta não permite excluir modelos desativados.');
        }
        if ($t->status !== 'DELETED') {
            try {
                $this->settings->client()->deleteTemplate($t->name, $t->metaId ?: null);
            } catch (MetaApiException $e) {
                throw Errors::rule('WHATSAPP_META_ERROR', $e->getMessage());
            }
        }
        $this->audit->log(['action' => 'whatsapp.template.delete', 'entity' => 'WhatsAppTemplate', 'entityId' => $t->id, 'tenantId' => null, 'before' => ['name' => $t->name, 'language' => $t->language, 'status' => $t->status]]);
        $t->delete();
    }

    /**
     * Cria os recomendados que faltam (pt_BR), todos ou só os escolhidos na tela. Os textos ficam em RECOMMENDED e vão
     * para a análise da Meta.
     *
     * @param  list<string>|null  $names
     * @return array{created: list<string>, errors: list<string>}
     */
    public function createRecommended(?string $by = null, ?array $names = null): array
    {
        $created = [];
        $errors = [];
        foreach (self::RECOMMENDED as $name => $r) {
            if (($names !== null && ! in_array($name, $names, true)) || WhatsAppTemplate::admin()->where('name', $name)->where('language', 'pt_BR')->where('status', '!=', 'DELETED')->exists()) {
                continue;
            }
            try {
                $this->create(['name' => $name, 'language' => 'pt_BR', 'category' => $r['category'], 'header' => $r['header'] ?? '', 'body' => $r['body'], 'footer' => $r['footer'], 'buttons' => self::recommendedButtons($r['buttons'], $name, $r['group'])], $by);
                $created[] = $name;
            } catch (Throwable $e) {
                $errors[] = $name.': '.$e->getMessage();
            }
        }

        return ['created' => $created, 'errors' => $errors];
    }

    /** @param  array<string, mixed>  $data */
    private function assertValid(array $data): void
    {
        $problems = TemplateBuilder::problems($data);
        if ($problems) {
            throw Errors::validation(array_map(static fn ($path, $message) => ['path' => $path, 'message' => $message], array_keys($problems), $problems));
        }
    }

    // ---------------------------------------------------------------- eventos do webhook

    /** @param  array<string, mixed>  $value */
    private function findFromEvent(array $value): ?WhatsAppTemplate
    {
        $id = is_scalar($value['message_template_id'] ?? null) ? (string) $value['message_template_id'] : '';
        // Os webhooks trazem o idioma com hífen ("pt-BR"); a API e o banco usam sublinhado ("pt_BR").
        $language = str_replace('-', '_', (string) ($value['message_template_language'] ?? ''));
        $name = is_string($value['message_template_name'] ?? null) ? $value['message_template_name'] : '';

        return ($id !== '' ? WhatsAppTemplate::admin()->where('metaId', $id)->first() : null)
            ?? ($name !== '' ? WhatsAppTemplate::admin()->where('name', $name)->where('language', $language)->first() : null);
    }

    /** @param  array<string, mixed>  $value  campo message_template_status_update */
    public function statusEvent(array $value): void
    {
        $t = $this->findFromEvent($value);
        $event = strtoupper((string) ($value['event'] ?? ''));
        if (! $t || $event === 'UNARCHIVED') {
            $this->syncQuietly(); // modelo novo para o Orvya ou volta ao status anterior ao arquivamento: lê da Meta

            return;
        }
        $status = match ($event) {
            'REINSTATED' => 'APPROVED',
            'FLAGGED', '' => $t->status,
            default => $event,
        };
        $reason = is_string($value['reason'] ?? null) ? $value['reason'] : null;
        $detail = is_array($value['other_info'] ?? null) && is_string($value['other_info']['description'] ?? null) ? $value['other_info']['description'] : null;
        $t->update([
            'status' => $status,
            'rejectedReason' => $reason && $reason !== 'NONE' ? $reason : ($status === 'REJECTED' ? $t->rejectedReason : null),
            'statusDetail' => $detail ?? ($event === 'FLAGGED' ? 'Sinalizado pela Meta: qualidade em queda.' : null),
            'syncedAt' => Carbon::now(),
        ]);
    }

    /** @param  array<string, mixed>  $value  campo message_template_quality_update */
    public function qualityEvent(array $value): void
    {
        if ($t = $this->findFromEvent($value)) {
            $t->update(['quality' => strtoupper(is_string($value['new_quality_score'] ?? null) ? $value['new_quality_score'] : 'UNKNOWN'), 'syncedAt' => Carbon::now()]);
        }
    }

    /**
     * Reclassificação de categoria: o aviso prévio (24 h) traz `correct_category` e vira observação no modelo; a
     * mudança feita traz `new_category`.
     *
     * @param  array<string, mixed>  $value  campo template_category_update
     */
    public function categoryEvent(array $value): void
    {
        $t = $this->findFromEvent($value);
        if (! $t) {
            return;
        }
        if (! empty($value['correct_category']) && is_string($value['correct_category'])) {
            $when = isset($value['category_update_timestamp']) && is_numeric($value['category_update_timestamp'])
                ? ' em '.Carbon::createFromTimestamp((int) $value['category_update_timestamp'])->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i') : '';
            $label = TemplateSchema::CATEGORY_LABELS[strtoupper($value['correct_category'])] ?? $value['correct_category'];
            $t->update(['statusDetail' => "A Meta vai reclassificar este modelo para {$label}{$when}."]);

            return;
        }
        if (! empty($value['new_category']) && is_string($value['new_category'])) {
            $t->update(['category' => strtoupper($value['new_category']), 'statusDetail' => null, 'syncedAt' => Carbon::now()]);
        }
    }

    public function syncQuietly(): void
    {
        try {
            if ($this->settings->configured()) {
                $this->sync();
            }
        } catch (Throwable $e) {
            Log::warning('WhatsApp: falha ao sincronizar os modelos', ['error' => $e->getMessage()]);
        }
    }
}
