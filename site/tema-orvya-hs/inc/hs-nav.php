<?php
/**
 * Navegação no padrão do novo layout: barra utilitária, menu principal com painéis (mega menu),
 * gaveta do celular e rodapé em colunas.
 *
 * A estrutura fica aqui, em código, para que cabeçalho e rodapé sigam sempre a mesma organização:
 * Recursos (produto), Soluções, Planos e Conteúdos, como nos sites de software B2B de referência.
 */

if (!defined('ABSPATH')) {
    exit;
}

const ORVYA_HS_SIGNUP = 'https://app.orvya.net/signup';
const ORVYA_HS_LOGIN  = 'https://app.orvya.net/login';
const ORVYA_HS_HELP   = 'https://ajuda.orvya.net/hc/orvya/pt_BR';

/** Itens do menu principal. Painéis: título, descrição, botões de destaque, grade e linha inferior. */
function orvya_hs_menu(): array
{
    return [
        [
            'label' => 'Recursos',
            'id'    => 'recursos',
            'title' => 'A plataforma Orvya',
            'desc'  => 'Processos, publicações, agenda, documentos, financeiro e IA do escritório em um só software jurídico.',
            'feature' => [
                ['Teste grátis por 14 dias', ORVYA_HS_SIGNUP, 'oi-confirmar'],
                ['Ver todos os recursos', '/recursos/', 'oi-visao-lista'],
            ],
            'grid' => [
                ['oi-processos', 'Gestão de processos', 'Ficha do caso, andamentos e busca por CNJ e OAB', '/recursos/processos/'],
                ['oi-publicacoes', 'Publicações do DJEN', 'Publicações dos nomes cadastrados, todos os dias', '/recursos/publicacoes/'],
                ['oi-agenda', 'Agenda e prazos', 'Prazos, audiências e tarefas com responsável', '/recursos/agenda-e-prazos/'],
                ['oi-financeiro', 'Gestão financeira', 'Honorários, receitas, despesas e fluxo de caixa', '/recursos/financeiro/'],
                ['oi-documentos', 'Documentos e modelos', 'Modelos com variáveis do caso e do cliente', '/recursos/documentos/'],
                ['oi-assinatura', 'Assinatura eletrônica', 'Envelopes da sua conta ODSign no Orvya', '/recursos/assinatura-eletronica/'],
                ['oi-portal-do-cliente', 'Portal do cliente', 'Acesso individual para o cliente acompanhar o caso', '/recursos/portal-do-cliente/'],
                ['oi-workflows', 'Workflows', 'Etapas e responsáveis das rotinas do escritório', '/recursos/workflows/'],
            ],
            'bottom' => [
                ['oi-inteligencia', 'Captain, a IA do Orvya', 'Pergunte, resuma e organize com a IA que conhece o seu escritório (Beta)', '/recursos/captain/'],
                ['oi-calculos', 'Cálculos jurídicos', 'Atualização monetária e cálculos previdenciários', '/recursos/calculos/'],
                ['oi-escritorio', 'API Jurídica', 'Processos e publicações para integrar ao seu sistema', '/api/'],
            ],
        ],
        [
            'label' => 'Soluções',
            'id'    => 'solucoes',
            'title' => 'Soluções para cada escritório',
            'desc'  => 'Do advogado autônomo à equipe jurídica: veja como o Orvya se encaixa na sua rotina.',
            'feature' => [
                ['Encontre seu plano', '/planos/', 'oi-planos'],
                ['Ver todas as soluções', '/solucoes/', 'oi-visao-lista'],
            ],
            'grid' => [
                ['oi-usuario', 'Advogados autônomos', 'Clientes, publicações e prazos em um só lugar', '/solucoes/advogados-autonomos/'],
                ['oi-escritorio', 'Pequenos escritórios', 'Responsabilidades claras em uma equipe pequena', '/solucoes/pequenos-escritorios/'],
                ['oi-grafico', 'Escritórios em crescimento', 'Workflows, equipes e relatórios para uma carteira maior', '/solucoes/escritorios-em-crescimento/'],
                ['oi-equipe', 'Equipes jurídicas', 'Publicações e atividades com as pessoas certas', '/solucoes/equipes-juridicas/'],
                ['oi-agenda', 'Organizar a rotina', 'Conversas com clientes viram registros e tarefas', '/solucoes/organizacao-da-rotina/'],
                ['oi-painel', 'Gerir o escritório', 'Carteira, agenda da equipe e honorários a faturar', '/solucoes/gestao-de-escritorios/'],
                ['oi-workflows', 'Aumentar a produtividade', 'Modelos e rotinas recorrentes padronizadas', '/solucoes/produtividade-juridica/'],
                ['oi-visao-lista', 'Comparar softwares', 'Orvya, Astrea, Projuris ADV e ADVBOX lado a lado', '/comparacoes/'],
            ],
            'bottom' => [],
        ],
        ['label' => 'Planos', 'url' => '/planos/'],
        [
            'label' => 'Conteúdos',
            'id'    => 'conteudos',
            'title' => 'Aprenda e tire suas dúvidas',
            'desc'  => 'Artigos, guias e ferramentas gratuitas para a rotina da advocacia.',
            'feature' => [
                ['Central de ajuda', ORVYA_HS_HELP, 'oi-ajuda'],
                ['Ir para o blog', '/blog/', 'oi-documentos'],
            ],
            'grid' => [
                ['oi-documentos', 'Blog de gestão jurídica', 'Processos, produtividade e tecnologia na advocacia', '/blog/'],
                ['oi-modelo', 'Guias de gestão', 'Percursos de leitura para decisões do escritório', '/guias/'],
                ['oi-prazo', 'Calculadora de prazos', 'Calcule prazos processuais em dias úteis, grátis', '/ferramentas/calculadora-de-prazos/'],
                ['oi-busca-automatica', 'Processos pela OAB', 'Consulte publicações do DJEN no seu nome', '/ferramentas/processos-pela-oab/'],
                ['oi-visao-lista', 'Cobertura dos tribunais', 'Fontes consultadas pelo Orvya em cada tribunal', '/cobertura-dos-tribunais/'],
                ['oi-ajuda', 'Perguntas frequentes', 'Teste gratuito, migração, permissões e contratação', '/perguntas-frequentes/'],
                ['oi-recebidas', 'Migração para o Orvya', 'Como trazer os dados de outro sistema', '/migracao/'],
                ['oi-atendimento', 'Fale com a equipe', 'Planos, dúvidas sobre recursos e suporte', '/contato/'],
            ],
            'bottom' => [],
        ],
    ];
}

/** Links da barra utilitária: [rótulo, url, ícone, externo]. */
function orvya_hs_utility(): array
{
    return [
        'left'  => [
            ['Central de ajuda', ORVYA_HS_HELP, 'oi-ajuda', true],
            ['API Jurídica', '/api/', 'oi-escritorio', false],
            ['Fale com a equipe', '/contato/', 'oi-atendimento', false],
        ],
        'right' => [
            ['Sobre a Orvya', '/sobre/', '', false],
            ['Fazer login', ORVYA_HS_LOGIN, '', false],
        ],
    ];
}

function orvya_hs_url(string $url): string
{
    return str_starts_with($url, '/') ? home_url($url) : $url;
}

/** Atributos do link: destino, aba nova para domínios externos, marcação de conversão e página atual. */
function orvya_hs_attrs(string $url): string
{
    $abs = orvya_hs_url($url);
    $a = ' href="' . esc_url($abs) . '"';
    if (str_contains($abs, 'app.orvya.net/signup')) {
        $a .= ' data-cta="trial"';
    } elseif (str_contains($abs, 'app.orvya.net/login')) {
        $a .= ' data-cta="login"';
    } elseif (str_contains($abs, 'ajuda.orvya.net')) {
        $a .= ' target="_blank" rel="noopener"';
    }
    if (function_exists('orvya_tr_is_current') && orvya_tr_is_current($abs)) {
        $a .= ' aria-current="page"';
    }
    return $a;
}

function orvya_hs_item(array $it, string $cls = 'hs-mega__item'): string
{
    [$icon, $title, $desc, $url] = $it;
    return '<li><a class="' . $cls . '"' . orvya_hs_attrs($url) . '>'
        . '<span class="hs-mega__icon">' . orvya_tr_icon($icon, 24) . '</span>'
        . '<span class="hs-mega__text"><strong>' . esc_html($title) . '</strong><small>' . esc_html($desc) . '</small>'
        . '<em>Saiba mais</em></span></a></li>';
}

/** Menu principal (desktop: painéis; celular: a mesma lista vira gaveta com subníveis). */
function orvya_hs_primary_nav(): string
{
    $html = '<ul class="hs-nav__list">';
    foreach (orvya_hs_menu() as $m) {
        if (!empty($m['url'])) {
            $html .= '<li class="hs-nav__item"><a class="hs-nav__link"' . orvya_hs_attrs($m['url']) . '>' . esc_html($m['label']) . '</a></li>';
            continue;
        }
        $pid = 'hs-mega-' . $m['id'];
        $html .= '<li class="hs-nav__item hs-nav__item--mega">';
        $html .= '<button class="hs-nav__link" type="button" aria-expanded="false" aria-controls="' . $pid . '" data-hs-mega>'
            . esc_html($m['label']) . '<svg class="hs-chev" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
        $html .= '<div class="hs-mega" id="' . $pid . '" data-hs-panel><div class="hs-mega__inner">';
        $html .= '<button class="hs-mega__back" type="button" data-hs-back>' . orvya_tr_icon('oi-chevron-esquerda', 16) . 'Voltar</button>';
        $html .= '<div class="hs-mega__top"><div><p class="hs-mega__title">' . esc_html($m['title']) . '</p><p class="hs-mega__desc">' . esc_html($m['desc']) . '</p></div><div class="hs-mega__features">';
        foreach ($m['feature'] as [$label, $url, $icon]) {
            $html .= '<a class="hs-feature"' . orvya_hs_attrs($url) . '>' . orvya_tr_icon($icon, 22) . '<span>' . esc_html($label) . '</span></a>';
        }
        $html .= '</div></div>';
        $html .= '<ul class="hs-mega__grid">';
        foreach ($m['grid'] as $it) {
            $html .= orvya_hs_item($it);
        }
        $html .= '</ul>';
        if ($m['bottom']) {
            $html .= '<ul class="hs-mega__grid hs-mega__grid--bottom">';
            foreach ($m['bottom'] as $it) {
                $html .= orvya_hs_item($it);
            }
            $html .= '</ul>';
        }
        $html .= '</div></div></li>';
    }
    return $html . '</ul>';
}

function orvya_hs_utility_links(string $side): string
{
    $html = '';
    foreach (orvya_hs_utility()[$side] as [$label, $url, $icon, $ext]) {
        $html .= '<a class="hs-utility__link"' . orvya_hs_attrs($url) . '>'
            . ($icon ? orvya_tr_icon($icon, 15) : '') . esc_html($label) . '</a>';
    }
    return $html;
}

/** Colunas do rodapé: [título, [[rótulo, url], ...], subcolunas]. */
function orvya_hs_footer_cols(): array
{
    return [
        ['Recursos populares', [
            ['Gestão de processos', '/recursos/processos/'],
            ['Publicações do DJEN', '/recursos/publicacoes/'],
            ['Agenda e prazos', '/recursos/agenda-e-prazos/'],
            ['Busca e monitoramento', '/recursos/busca-de-processos/'],
            ['Workflows', '/recursos/workflows/'],
            ['Notificações', '/recursos/notificacoes/'],
            ['Atendimentos', '/recursos/atendimentos/'],
            ['Clientes e contatos', '/recursos/contatos/'],
            ['Captain, a IA do Orvya', '/recursos/captain/'],
            ['Documentos e modelos', '/recursos/documentos/'],
            ['Assinatura eletrônica', '/recursos/assinatura-eletronica/'],
            ['Gestão financeira', '/recursos/financeiro/'],
            ['Honorários e cobranças', '/recursos/cobrancas/'],
            ['Atualização monetária', '/recursos/calculos/'],
            ['Cálculos previdenciários', '/recursos/calculos-previdenciarios/'],
            ['Portal do cliente', '/recursos/portal-do-cliente/'],
            ['Relatórios', '/recursos/relatorios/'],
            ['Equipe e permissões', '/recursos/equipe-e-permissoes/'],
        ], 2],
        ['Ferramentas gratuitas', [
            ['Calculadora de prazos', '/ferramentas/calculadora-de-prazos/'],
            ['Processos pela OAB', '/ferramentas/processos-pela-oab/'],
            ['Cobertura dos tribunais', '/cobertura-dos-tribunais/'],
            ['API Jurídica', '/api/'],
            ['Todas as ferramentas', '/ferramentas/'],
        ], 1],
        ['Empresa', [
            ['Sobre a Orvya', '/sobre/'],
            ['Blog', '/blog/'],
            ['Guias de gestão', '/guias/'],
            ['Comparar softwares', '/comparacoes/'],
            ['Segurança', '/seguranca/'],
            ['Migração', '/migracao/'],
            ['Contato', '/contato/'],
        ], 1],
        ['Clientes', [
            ['Central de ajuda', ORVYA_HS_HELP],
            ['Perguntas frequentes', '/perguntas-frequentes/'],
            ['Planos e preços', '/planos/'],
            ['Fazer login', ORVYA_HS_LOGIN],
            ['Status do sistema', 'https://status.orvya.net/'],
        ], 1, ['Soluções', [
            ['Advogados autônomos', '/solucoes/advogados-autonomos/'],
            ['Pequenos escritórios', '/solucoes/pequenos-escritorios/'],
            ['Escritórios em crescimento', '/solucoes/escritorios-em-crescimento/'],
            ['Equipes jurídicas', '/solucoes/equipes-juridicas/'],
        ]]],
    ];
}

function orvya_hs_footer_list(array $links, int $cols = 1): string
{
    $html = '<ul class="hs-foot__links"' . ($cols > 1 ? ' style="--cols:' . $cols . '"' : '') . '>';
    foreach ($links as [$label, $url]) {
        $html .= '<li><a' . orvya_hs_attrs($url) . '>' . esc_html($label) . '</a></li>';
    }
    return $html . '</ul>';
}
