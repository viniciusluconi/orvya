from parts import *

PLANS = [
    ('Autônomo', 'Para advogados autônomos e profissionais que estão começando.', 'R$ 119', ['1 usuário', '150 processos monitorados', '1 nome no DJEN', 'Processos cadastrados ilimitados'], False),
    ('Escritório', 'Para profissionais e pequenos escritórios que precisam de mais recursos.', 'R$ 219', ['3 usuários', '400 processos monitorados', '2 nomes no DJEN', 'Processos cadastrados ilimitados'], True),
    ('Banca', 'Para escritórios em crescimento, com equipes e operações mais complexas.', 'R$ 389', ['10 usuários', '1.500 processos monitorados', '5 nomes no DJEN', 'Processos cadastrados ilimitados'], False),
    ('Corporativo', 'Para grandes escritórios e operações jurídicas de maior porte.', 'R$ 699', ['20 usuários', '3.000 processos monitorados', '10 nomes no DJEN', 'Processos cadastrados ilimitados'], False),
]

def plans(title='Planos para cada fase do escritório'):
    cols = ''
    for n, d, p, items, feat in PLANS:
        cols += f'''<div class="hs-plan{' hs-plan--featured' if feat else ''}">{'<span class="hs-plan__flag" aria-hidden="true"></span><span class="hs-plan__tag">Mais escolhido</span>' if feat else ''}
<h3>{n}</h3><p class="hs-plan__desc">{d}</p>
<p class="hs-plan__price">A partir de<strong>{p}</strong>por mês</p>
{btn('Testar grátis', SIGNUP, 'primary' if feat else 'secondary', extra=' hs-btn--block')}
{checks(items)}
</div>'''
    return f'''<section class="hs-section hs-bg-white" id="planos" aria-labelledby="hs-plans-title">
<div class="hs-container">
{section_head('Planos e preços', f'<span id="hs-plans-title">{title}</span>', 'Todos os planos incluem armazenamento ilimitado, app para iPhone e Android, publicações do DJEN, financeiro completo e o Assistente (IA) com 100 créditos gratuitos por mês durante o Beta.', ('Comparar todos os recursos', '/planos/'))}
<div class="hs-plans">{cols}</div>
<p class="hs-plans__note">Valores mensais regulares. Teste o plano Escritório por 14 dias, sem cartão de crédito. Pix, boleto ou cartão na contratação.</p>
</div>
</section>'''

def split_hero(eyebrow, h1, lede, bullets, img, alt, secondary=('Ver planos e preços', '#planos')):
    return f'''<section class="hs-hero hs-hero--split" aria-labelledby="hs-hero-title">
<div class="hs-container hs-hero__grid">
<div>
<p class="hs-eyebrow">{eyebrow}</p>
<h1 class="hs-h1" id="hs-hero-title">{h1}<span class="hs-dot">.</span></h1>
<p class="hs-hero__lede">{lede}</p>
{ctas('Comece grátis por 14 dias', secondary)}
{checks(bullets, 'hs-checks hs-checks--lg hs-hero__checks')}
</div>
{browser(img, alt, eager=True)}
</div>
</section>'''

def benefits(chip, title, text, items):
    cards = ''.join(f'<article class="hs-benefit"><span class="hs-benefit__icon">{icon(i, 24)}</span><h3>{t}</h3><p>{d}</p></article>' for i, t, d in items)
    return f'''<section class="hs-section">
<div class="hs-container">
{section_head(chip, title, text)}
<div class="hs-benefits">{cards}</div>
</div>
</section>'''

def rows(items):
    r = ''
    for chip, title, text, bl, link, img, alt in items:
        r += f'''<div class="hs-row">
<div class="hs-row__text"><p class="hs-chip">{chip}</p><h2 class="hs-h2">{title}</h2><p class="hs-body-lg">{text}</p>{checks(bl, 'hs-checks hs-checks--lg')}{tlink(link[0], link[1], 'hs-tlink hs-tlink--underline')}</div>
<div class="hs-row__media">{browser(img, alt)}</div>
</div>'''
    return f'''<section class="hs-section hs-bg-white">
<div class="hs-container hs-rows">{r}</div>
</section>'''

def captain_strip():
    return f'''<section class="hs-section hs-ai" aria-labelledby="hs-ai-title">
<div class="hs-container">
<div class="hs-head__rule hs-head__rule--ai"><span class="hs-ai__badge">{icon('oi-inteligencia', 26)}</span><span aria-hidden="true"></span>{btn('Conhecer o Assistente', '/recursos/captain/', 'secondary')}</div>
<div class="hs-head__body"><h2 class="hs-h2" id="hs-ai-title">Com o Assistente, a IA do Orvya, o escritório anda mais rápido.</h2>
<p class="hs-lede">Pergunte o que vence na semana, peça o resumo de um processo ou a triagem das publicações do dia. O Assistente usa os dados do seu escritório e só executa uma ação depois da sua confirmação. 100 créditos gratuitos por mês em todos os planos, por tempo limitado durante o Beta.</p></div>
</div>
</section>'''

def sticky_cta():
    return f'<div class="hs-sticky-cta" data-hs-sticky-cta>{btn("Comece grátis", SIGNUP, "primary")}{btn("Ver planos", "#planos", "secondary", cta="plans")}</div>'

# ---------------- Software jurídico (grupo "Software jurídico") ----------------
SJ_FAQ = [
    ('Por onde começo o teste?', 'O botão de cadastro leva ao aplicativo Orvya. Após confirmar o acesso, escolha uma rotina que sua equipe queira avaliar: cadastre um caso, leia uma publicação e atribua a próxima entrega.'),
    ('Preciso de cartão de crédito para testar?', 'Não. O plano Escritório pode ser testado por 14 dias sem cartão de crédito. Ao fim do período, você decide se quer contratar.'),
    ('Onde confiro o custo antes de contratar?', 'A página de planos mostra as condições disponíveis. A pessoa administradora confere o ciclo, o total e os limites antes de concluir a contratação no aplicativo.'),
    ('O Orvya recebe as publicações do DJEN pela OAB?', 'Sim. Cadastre os nomes e as OABs acompanhados e o Orvya consulta o DJEN todos os dias, mostrando cada publicação no contexto do processo.'),
    ('Funciona no celular?', 'Sim. O Orvya funciona no navegador e tem apps para iPhone e Android, com a mesma conta da versão web.'),
    ('Consigo trazer meus processos de outro sistema?', 'A busca por número CNJ ou OAB ajuda a localizar processos nas fontes disponíveis, e o Orvya importa publicações em arquivo compatível. Para outros históricos, confira a transferência com uma amostra.'),
]

def software_juridico():
    parts = [
        split_hero('Software jurídico online', 'Software jurídico para advogados e escritórios de advocacia',
                   'Gestão de processos, publicações do DJEN pela OAB, controle de prazos e financeiro do escritório no mesmo sistema jurídico. Simples de começar, pronto para a equipe crescer.',
                   ['Teste grátis por 14 dias, sem cartão de crédito', 'Publicações do DJEN pela OAB, todos os dias', 'Planos a partir de R$ 119/mês, com app para iPhone e Android'],
                   '/telas/painel.webp', 'Painel do Orvya com compromissos, processos e financeiro do escritório'),
        logo_strip(),
        benefits('Por que o Orvya', 'Tudo o que o escritório precisa, em um só software jurídico.', 'Troque planilhas, agendas separadas e a conferência manual do diário por um sistema que conecta processos, prazos, pessoas e honorários.', [
            ('oi-publicacoes', 'Nenhuma publicação esquecida', 'O Orvya consulta o DJEN todos os dias pelos nomes e OABs cadastrados e mostra cada publicação no contexto do processo.'),
            ('oi-prazo', 'Prazos com responsável', 'Cada prazo, audiência e tarefa tem data e dono. A agenda da equipe mostra o que vence e quem cuida.'),
            ('oi-financeiro', 'Honorários sob controle', 'Receitas, despesas e honorários ligados aos processos, com fluxo de caixa e permissões por perfil.'),
        ]),
        rows([
            ('Gestão de processos', 'Todo o histórico do caso em uma ficha.', 'Partes, andamentos, documentos e responsáveis do processo reunidos para você retomar o contexto antes de falar com o cliente.', ['Busca automática por número CNJ e pela OAB', 'Andamentos monitorados dos processos', 'Casos em andamento separados dos encerrados'], ('Conhecer a gestão de processos', '/recursos/processos/'), '/telas/processo-ficha.webp', 'Ficha de um processo no Orvya'),
            ('Publicações do DJEN', 'Da leitura do DJEN à próxima providência.', 'Receba as publicações dos nomes cadastrados, leia o ato no contexto do processo e transforme a providência em atividade com data e responsável.', ['Publicações por nome e OAB, todos os dias', 'Triagem com registro do que foi tratado ou dispensado', 'Distribuição para a pessoa certa da equipe'], ('Conhecer as publicações do DJEN', '/recursos/publicacoes/'), '/telas/publicacoes.webp', 'Lista de publicações do DJEN no Orvya'),
            ('Agenda e prazos', 'Controle de prazos processuais sem planilha.', 'Distribua prazos por responsável e veja audiências, tarefas e vencimentos na agenda da equipe, com acesso direto à ficha do processo.', ['Prazos, audiências e tarefas no mesmo calendário', 'Visão por pessoa e por semana', 'Notificações do que está para vencer'], ('Conhecer a agenda e prazos', '/recursos/agenda-e-prazos/'), '/telas/agenda.webp', 'Agenda de prazos e audiências no Orvya'),
            ('Gestão financeira', 'O financeiro do escritório no mesmo sistema.', 'Relacione honorários aos processos e acompanhe recebimentos, despesas, faturas e saldo do escritório com as permissões certas.', ['Fluxo de caixa, receitas e despesas', 'Honorários e cobranças por cliente', 'Acesso financeiro só para os perfis autorizados'], ('Conhecer a gestão financeira', '/recursos/financeiro/'), '/telas/financeiro.webp', 'Gestão financeira do escritório no Orvya'),
        ]),
        captain_strip(),
        plans(),
        faq('Perguntas frequentes', SJ_FAQ, intro='Tudo o que você precisa saber antes de testar o software jurídico Orvya.'),
        cta_band('Teste o software jurídico Orvya por 14 dias', secondary=('Ver planos e preços', '#planos')),
    ]
    return ''.join(wrap(p) + '\n' for p in parts) + wrap(sticky_cta())

# ---------------- Monitoramento de publicações (grupo "Monitoramento de publicações (DJEN)") ----------------
PUB_FAQ = [
    ('Como funciona o monitoramento de publicações do DJEN?', 'Você cadastra os nomes e as OABs que quer acompanhar. O Orvya consulta o Diário de Justiça Eletrônico Nacional (DJEN) todos os dias e reúne as publicações encontradas, vinculadas aos processos.'),
    ('Quantos nomes posso acompanhar?', 'Depende do plano: 1 nome no Autônomo, 2 no Escritório, 5 na Banca e 10 no Corporativo. Compare os limites na página de planos.'),
    ('O que faço com cada publicação?', 'Leia o ato no contexto do processo e registre a providência como atividade, com data e responsável. Publicações que não pedem ação podem ser dispensadas e continuam disponíveis para consulta.'),
    ('Posso importar publicações de outro serviço?', 'Sim. O Orvya importa publicações em arquivo compatível. Confira o formato e verifique uma amostra antes de importar o lote.'),
    ('Preciso de cartão para testar?', 'Não. Teste o plano Escritório por 14 dias, sem cartão de crédito.'),
    ('A IA ajuda na triagem?', 'Sim. O Assistente, a IA do Orvya (Beta), resume as publicações do dia e sugere o que precisa de atenção. Toda ação depende da sua confirmação.'),
]

def publicacoes():
    parts = [
        split_hero('Monitoramento de publicações do DJEN', 'Monitoramento de publicações do DJEN pela OAB',
                   'Receba todos os dias as publicações do Diário de Justiça Eletrônico Nacional dos nomes e OABs cadastrados, leia o ato no contexto do processo e transforme cada intimação em prazo com responsável.',
                   ['Publicações do DJEN por nome e OAB, todos os dias', 'Prazo e responsável definidos na própria publicação', 'Teste grátis por 14 dias, sem cartão de crédito'],
                   '/telas/publicacoes.webp', 'Publicações do DJEN recebidas no Orvya'),
        logo_strip(),
        benefits('Por que o Orvya', 'Da intimação à providência, sem perder prazo.', 'Pare de conferir o diário manualmente. O Orvya junta captura, leitura, triagem e agenda em um só fluxo.', [
            ('oi-busca-automatica', 'Captura diária no DJEN', 'O Orvya consulta o DJEN pelos nomes e OABs cadastrados e reúne as publicações encontradas para a sua triagem.'),
            ('oi-processos', 'Leitura no contexto do processo', 'Cada publicação aparece ligada ao processo, com partes, andamentos e documentos à mão.'),
            ('oi-prazo', 'Prazo com responsável', 'Registre a providência como atividade com data e responsável e acompanhe tudo na agenda da equipe.'),
        ]),
        rows([
            ('Triagem', 'Saiba o que ainda precisa de leitura.', 'Localize as publicações pendentes, confira o vínculo com o processo e registre a providência ou dispense o que não pede ação.', ['Lista do que falta ler e do que já foi tratado', 'Histórico das publicações dispensadas', 'Importação de publicações em arquivo compatível'], ('Ver o recurso de publicações', '/recursos/publicacoes/'), '/telas/publicacao.webp', 'Leitura de uma publicação do DJEN no Orvya'),
            ('Agenda e prazos', 'A intimação vira prazo na agenda.', 'A providência registrada na publicação aparece na agenda com data e responsável, ao lado das audiências e tarefas do escritório.', ['Prazos distribuídos por pessoa', 'Agenda da equipe em uma só tela', 'Acesso direto à ficha do processo'], ('Ver a agenda e prazos', '/recursos/agenda-e-prazos/'), '/telas/agenda-prazo.webp', 'Prazo criado a partir de uma publicação no Orvya'),
            ('Configuração', 'Escolha quem acompanhar.', 'Cadastre os nomes e as OABs acompanhados nas configurações de publicações e defina quem faz a triagem no escritório.', ['De 1 a 10 nomes no DJEN, conforme o plano', 'Permissões por perfil de usuário', 'Notificações para a equipe'], ('Comparar os planos', '/planos/'), '/telas/publicacoes-config.webp', 'Configuração dos nomes acompanhados no DJEN'),
        ]),
        captain_strip(),
        plans('Monitore o DJEN a partir de R$ 119 por mês'),
        faq('Perguntas frequentes', PUB_FAQ, intro='Como o Orvya acompanha as publicações do DJEN para o seu escritório.'),
        cta_band('Comece a monitorar suas publicações do DJEN hoje', secondary=('Ver planos e preços', '#planos')),
    ]
    return ''.join(wrap(p) + '\n' for p in parts) + wrap(sticky_cta())

if __name__ == '__main__':
    open('out/27.html', 'w').write(software_juridico())
    open('out/publicacoes-lp.html', 'w').write(publicacoes())
