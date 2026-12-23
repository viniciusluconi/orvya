from parts import *

MODULES = [
    ('oi-processos', 'Gestão de processos', '/recursos/processos/', ['Ficha do processo com partes, andamentos e documentos.', 'Busca automática por número CNJ e pela OAB.']),
    ('oi-publicacoes', 'Publicações do DJEN', '/recursos/publicacoes/', ['Publicações dos nomes cadastrados, todos os dias.', 'Leitura do ato no contexto do processo.']),
    ('oi-agenda', 'Agenda e prazos', '/recursos/agenda-e-prazos/', ['Prazos, audiências e tarefas com responsável.', 'Agenda da equipe em uma só tela.']),
    ('oi-financeiro', 'Gestão financeira', '/recursos/financeiro/', ['Honorários vinculados aos processos.', 'Fluxo de caixa, receitas e despesas.']),
    ('oi-documentos', 'Documentos e modelos', '/recursos/documentos/', ['Modelos com variáveis do caso e do cliente.', 'Arquivos e links organizados por processo.']),
    ('oi-assinatura', 'Assinatura eletrônica', '/recursos/assinatura-eletronica/', ['Envio para assinatura com a sua conta ODSign.', 'Situação dos envelopes dentro do Orvya.']),
    ('oi-portal-do-cliente', 'Portal do cliente', '/recursos/portal-do-cliente/', ['Acesso individual para o cliente.', 'Processos, audiências, faturas e o que você compartilhar.']),
    ('oi-workflows', 'Workflows', '/recursos/workflows/', ['Etapas, datas e responsáveis padronizados.', 'Rotinas recorrentes replicadas pela equipe.']),
    ('oi-calculos', 'Cálculos jurídicos', '/recursos/calculos/', ['Atualização monetária e cálculos previdenciários.', 'Documentos dos cálculos prontos para anexar.']),
    ('oi-inteligencia', 'Assistente, a IA do Orvya', '/recursos/captain/', ['Resume processos e publicações com o contexto do escritório.', 'Redige textos e organiza a semana, com a sua confirmação.']),
]

AI = [
    ('Minha semana', 'O que vence esta semana?', 'Prazos, audiências e tarefas da semana reunidos por responsável.'),
    ('Resumir processo', 'Resuma o processo Costa × Banco Horizonte', 'Partes, últimos andamentos e próximos passos em poucas linhas.'),
    ('Triagem de publicações', 'Quais publicações pedem providência hoje?', 'As publicações recebidas, separadas pelo que precisa de atenção.'),
    ('Explicar ao cliente', 'Explique a última decisão em linguagem simples', 'Um texto claro para enviar ao cliente, revisado por você.'),
    ('Criar tarefas', 'Crie a tarefa de juntar o comprovante', 'A IA sugere a tarefa com data e responsável; você confirma.'),
]

PROFILES = [
    ('autonomos', 'Advogados autônomos', '/solucoes/advogados-autonomos/', '/telas/agenda.webp', 'Agenda do Orvya com prazos e audiências',
     'Software jurídico para quem advoga por conta própria', 'Atenda clientes, acompanhe publicações e planeje seus prazos em um só lugar, mesmo quando todas as decisões do escritório passam por você.',
     'Plano Autônomo', [('1', 'usuário'), ('150', 'processos monitorados'), ('R$ 119', 'por mês')]),
    ('pequenos', 'Pequenos escritórios', '/solucoes/pequenos-escritorios/', '/telas/processos.webp', 'Lista de processos do escritório no Orvya',
     'Gestão de processos e prazos para pequenos escritórios', 'Organize as responsabilidades em uma equipe pequena. Reúna a ficha dos casos, a agenda e as permissões que cada pessoa precisa para trabalhar.',
     'Plano Escritório', [('3', 'usuários'), ('400', 'processos monitorados'), ('2', 'nomes no DJEN')]),
    ('crescimento', 'Escritórios em crescimento', '/solucoes/escritorios-em-crescimento/', '/telas/workflows.webp', 'Workflows do escritório no Orvya',
     'Replique suas melhores rotinas quando o escritório crescer', 'Transforme procedimentos recorrentes em workflows, organize pessoas por equipe e use relatórios para acompanhar uma carteira maior.',
     'Plano Banca', [('10', 'usuários'), ('1.500', 'processos monitorados'), ('5', 'nomes no DJEN')]),
    ('equipes', 'Equipes jurídicas', '/solucoes/equipes-juridicas/', '/telas/publicacoes.webp', 'Publicações do DJEN distribuídas para a equipe',
     'Conecte quem faz a triagem a quem executa a providência', 'Distribua publicações e atividades entre as pessoas certas. Defina a visibilidade dos processos e acompanhe o trabalho pela agenda da equipe.',
     'Plano Corporativo', [('20', 'usuários'), ('3.000', 'processos monitorados'), ('10', 'nomes no DJEN')]),
]

FAQ = [
    ('O Orvya atende a quem advoga por conta própria?', 'Sim. Você pode começar pelos seus processos, publicações e agenda. Os mesmos módulos permitem organizar responsabilidades e permissões quando outras pessoas passam a trabalhar com você.'),
    ('Como funciona o teste do software?', 'O Orvya pode ser testado por 14 dias, sem cartão de crédito. Crie a conta do escritório e confirme seu acesso. Ao fim do período, você escolhe se quer contratar.'),
    ('Como recebo as publicações do DJEN?', 'Cadastre os nomes e as OABs acompanhados. O Orvya consulta o DJEN todos os dias e mostra cada publicação no contexto do processo, para você registrar a providência e o responsável.'),
    ('Posso trazer os processos de outro sistema?', 'A busca por número CNJ ou OAB ajuda a localizar processos nas fontes disponíveis. O Orvya também importa publicações em arquivo compatível. Para notas, anexos e outros históricos, confira a possibilidade de transferência com uma amostra.'),
    ('Como são definidos os acessos da equipe?', 'O administrador convida cada pessoa, define o perfil e organiza os grupos de trabalho. A visibilidade dos processos e as permissões de financeiro e honorários podem ser ajustadas separadamente.'),
    ('Quanto custa o Orvya?', 'Os planos começam em R$ 119 por mês no plano Autônomo. Compare usuários, processos monitorados e nomes no DJEN de cada plano na página de planos e preços.'),
]

def hero():
    cards = [
        ('/telas/publicacoes.webp', 'Publicações do DJEN lidas no contexto do processo.', '/recursos/publicacoes/', 'Tela de publicações do DJEN no Orvya'),
        ('/telas/agenda.webp', 'Prazos e audiências com responsável definido.', '/recursos/agenda-e-prazos/', 'Agenda de prazos e audiências no Orvya'),
        ('/telas/financeiro.webp', 'Honorários e fluxo de caixa no mesmo sistema.', '/recursos/financeiro/', 'Gestão financeira do escritório no Orvya'),
    ]
    c = ''.join(f'<a class="hs-photo hs-reveal" href="{h}"><img src="{s}" alt="{a}" width="1440" height="900" {"fetchpriority=\"high\"" if i == 0 else "loading=\"lazy\""} decoding="async"><span class="hs-photo__cap">{t}</span></a>' for i, (s, t, h, a) in enumerate(cards))
    return f'''<section class="hs-hero hs-hero--center" aria-labelledby="hs-hero-title">
<div class="hs-container hs-hero__inner">
<p class="hs-eyebrow">Software jurídico com IA para advogados e escritórios</p>
<h1 class="hs-h1" id="hs-hero-title">Processos, prazos e publicações do DJEN em um só lugar<span class="hs-dot">.</span></h1>
<p class="hs-hero__lede">Acompanhe processos, receba as publicações do DJEN pela OAB e distribua prazos com responsável — com o Assistente, a IA que conhece o seu escritório.</p>
{ctas(center=True)}
<p class="hs-fine">Teste grátis por 14 dias, sem cartão de crédito · Planos a partir de R$ 119/mês</p>
</div>
<div class="hs-container hs-photos">{c}</div>
</section>'''

def what():
    return f'''<section class="hs-section hs-what">
<div class="hs-container hs-split hs-split--what">
<h2 class="hs-h2">O que é o Orvya?</h2>
<div><p class="hs-body-lg">O Orvya é um software jurídico online que conecta processos, publicações, agenda, documentos e financeiro do escritório na mesma plataforma. Cada publicação do DJEN vira uma providência com prazo e responsável, cada caso guarda o seu histórico e cada honorário fica ligado ao processo. Funciona no navegador e nos apps para iPhone e Android, com a mesma conta.</p>
{tlink('Conheça todos os recursos', '/recursos/')}</div>
</div>
</section>'''

def platform():
    cards = ''.join(f'''<article class="hs-card hs-card--hub hs-reveal">
<h3 class="hs-card__title">{icon(i, 22, 'icon hs-card__icon')}<a href="{h}">{n}</a></h3>
{checks(items)}
{tlink('Saiba mais', h, 'hs-tlink hs-card__more')}
</article>''' for i, n, h, items in MODULES)
    return f'''<section class="hs-section hs-platform hs-bg-soft" aria-labelledby="hs-platform-title">
<div class="hs-container hs-platform__grid">
<div class="hs-platform__aside"><div class="hs-sticky">
<p class="hs-chip hs-chip--ai">{icon('oi-inteligencia', 14)}Com assistente de IA</p>
<h2 class="hs-h2" id="hs-platform-title">Gerir um escritório é trabalhoso. O Orvya simplifica.</h2>
<p class="hs-body">Planilhas, agendas separadas e a conferência manual do diário deixam tudo mais lento. O Orvya reúne processos, publicações, prazos e honorários em um só lugar.</p>
{ctas()}
</div></div>
<div class="hs-platform__cards">{cards}</div>
</div>
</section>'''

def ai():
    cards = ''.join(f'''<article class="hs-aicard" role="group" aria-roledescription="slide" aria-label="{n}">
<div class="hs-aicard__ui" aria-hidden="true"><div class="hs-bubble hs-bubble--me">{q}</div><div class="hs-bubble hs-bubble--ai"><span class="hs-ai-mark">{icon('oi-inteligencia', 14)}</span><span class="hs-typing"><i></i><i></i><i></i></span></div></div>
<h3>{n}</h3><p>{d}</p>
</article>''' for n, q, d in AI)
    return f'''<section class="hs-section hs-ai" aria-labelledby="hs-ai-title">
<div class="hs-container">
<div class="hs-head__rule hs-head__rule--ai"><span class="hs-ai__badge">{icon('oi-inteligencia', 26)}</span><span aria-hidden="true"></span>{btn('Conhecer o Assistente', '/recursos/captain/', 'secondary')}</div>
<div class="hs-head__body"><h2 class="hs-h2" id="hs-ai-title">Uma IA jurídica que trabalha com você, a qualquer hora.</h2>
<p class="hs-lede">O Assistente lê os seus processos, resume publicações, redige textos e organiza a semana da equipe — sempre com a sua confirmação antes de agir. São 100 créditos gratuitos por mês em todos os planos, por tempo limitado durante o Beta.</p></div>
<div class="hs-carousel" data-hs-carousel>
<button class="hs-carousel__nav hs-carousel__nav--prev" type="button" aria-label="Anterior" data-hs-prev>{icon('oi-chevron-esquerda', 20)}</button>
<div class="hs-carousel__track" data-hs-track>{cards}</div>
<button class="hs-carousel__nav hs-carousel__nav--next" type="button" aria-label="Próximo" data-hs-next>{icon('oi-chevron-direita', 20)}</button>
</div>
</div>
</section>'''

def integrations():
    tiles = [('oi-publicacoes', 'DJEN'), ('oi-busca-automatica', 'Tribunais'), ('oi-assinatura', 'ODSign'), ('oi-agenda', 'Agenda'), ('oi-cobrancas', 'Pix e boleto'), ('oi-portal-do-cliente', 'Portal'), ('oi-inteligencia', 'Assistente'), (('oi-escritorio', 'Workflows')), ('oi-usuario', 'iPhone e Android')]
    t = ''.join(f'<span class="hs-tile">{icon(i, 26)}<small>{n}</small></span>' for i, n in tiles)
    return f'''<section class="hs-section hs-section--tight">
<div class="hs-container">
<div class="hs-integr">
<div class="hs-integr__text"><h2 class="hs-h3">Conectado ao que o seu escritório já usa: DJEN, tribunais, ODSign e apps.</h2>
{tlink('Conhecer a busca de processos', '/recursos/busca-de-processos/', 'hs-tlink hs-tlink--underline')}</div>
<div class="hs-integr__art" aria-hidden="true">{t}</div>
</div>
</div>
</section>'''

def profiles():
    tabs = ''.join(f'<button class="hs-tab" type="button" role="tab" id="hs-tab-{k}" aria-controls="hs-panel-{k}" aria-selected="{"true" if i == 0 else "false"}" tabindex="{0 if i == 0 else -1}">{n}</button>' for i, (k, n, *_r) in enumerate(PROFILES))
    panels = ''
    for i, (k, n, h, img, alt, title, text, plan, stats) in enumerate(PROFILES):
        st = ''.join(f'<div class="hs-stat"><strong>{a}</strong><span>{b}</span></div>' for a, b in stats)
        panels += f'''<div class="hs-panel" role="tabpanel" id="hs-panel-{k}" aria-labelledby="hs-tab-{k}"{'' if i == 0 else ' hidden'}>
<div class="hs-case">
<div class="hs-case__media"><img src="{img}" alt="{alt}" width="1440" height="900" loading="lazy" decoding="async"></div>
<div class="hs-case__body"><p class="hs-case__kicker">{n}</p><h3 class="hs-h3">{title}</h3><p class="hs-body">{text}</p>{tlink('Conhecer a solução', h, 'hs-tlink hs-tlink--underline')}</div>
</div>
<div class="hs-stats" aria-label="{plan}">{st}<p class="hs-stats__note">{plan}</p></div>
</div>'''
    return f'''<section class="hs-section" aria-labelledby="hs-prof-title">
<div class="hs-container">
{section_head('Soluções', '<span id="hs-prof-title">Feito para cada fase do escritório.</span>', 'Do advogado autônomo à equipe jurídica: escolha o plano pelo número de usuários, processos monitorados e nomes acompanhados no DJEN.', ('Ver todas as soluções', '/solucoes/'))}
<div class="hs-tabs" data-hs-tabs><div class="hs-tabs__list" role="tablist" aria-label="Perfis de escritório">{tabs}</div>
<div class="hs-tabs__card">{panels}</div></div>
</div>
</section>'''

def badges():
    b = ''.join(f'<a class="hs-badge" href="{u}" target="_blank" rel="noopener" aria-label="Avaliações do Orvya no {n}"><img src="{s}" alt="{n}" width="{w}" height="{h}" loading="lazy" decoding="async"></a>' for u, n, s, w, h in DIRS)
    return f'''<section class="hs-section hs-section--tight hs-badges">
<div class="hs-container hs-badges__inner"><h2 class="hs-h3">Avalie o Orvya nos diretórios de software.</h2><div class="hs-badges__list">{b}</div></div>
</section>'''

def blog():
    return f'''<section class="hs-section hs-bg-soft" aria-labelledby="hs-blog-title">
<div class="hs-container">
{section_head('Conteúdos', '<span id="hs-blog-title">Gestão jurídica na prática.</span>', 'Artigos sobre processos, produtividade e tecnologia para a rotina da advocacia.', ('Ir para o blog', '/blog/'))}
<!-- /wp:html -->

<!-- wp:shortcode -->
[orvya_ultimos_posts quantidade="3"]
<!-- /wp:shortcode -->

<!-- wp:html -->
</div>
</section>'''

def build():
    out = ''
    for part in [hero(), logo_strip(), what(), platform(), ai(), integrations(), profiles(), badges(), blog(),
                 faq('Dúvidas antes de começar', FAQ, intro='Confira as condições do teste e como começar a usar o software no escritório.'),
                 cta_band('Organize o seu escritório a partir de hoje')]:
        out += wrap(part) + '\n'
    return out

if __name__ == '__main__':
    import sys
    open(sys.argv[1], 'w').write(build())
