"""Converte as páginas de recursos e soluções (e seus índices) para o layout novo (classes hs-*)."""
import json, re, sys
from bs4 import BeautifulSoup
from parts import *

TELAS = {
    'documentos': 'documentos', 'equipe-e-permissoes': 'equipe', 'financeiro': 'financeiro', 'notificacoes': 'notificacoes',
    'portal-do-cliente': 'portal', 'processos': 'processos', 'publicacoes': 'publicacoes', 'relatorios': 'relatorios',
    'workflows': 'workflows', 'agenda-e-prazos': 'agenda', 'assinatura-eletronica': 'assinaturas', 'atendimentos': 'atendimentos',
    'busca-de-processos': 'busca-monitoramento', 'calculos-previdenciarios': 'previdenciario', 'calculos': 'calculos-atualizacao',
    'cobrancas': 'cobrancas', 'contatos': 'contatos',
    'advogados-autonomos': 'agenda', 'equipes-juridicas': 'publicacoes', 'escritorios-em-crescimento': 'workflows',
    'gestao-de-escritorios': 'painel', 'organizacao-da-rotina': 'atendimentos', 'pequenos-escritorios': 'processos',
    'produtividade-juridica': 'documentos-modelos',
}

def inner(el):
    return ''.join(str(c) for c in el.contents).strip() if el else ''

def text(el):
    return el.get_text(' ', strip=True) if el else ''

HREF_ICON = {'/recursos/captain/': 'oi-inteligencia'}

def icon_id(a):
    if a.get('href') in HREF_ICON:
        return HREF_ICON[a['href']]
    u = a.select_one('use')
    i = (u.get('href') or u.get('xlink:href') or '').split('#')[-1] if u else ''
    return i if i.startswith('oi-') and i != 'oi-confirmar' else 'oi-confirmar'

def detail(page):
    slug = page['url'].rstrip('/').split('/')[-1]
    s = BeautifulSoup(page['content'], 'html.parser')
    hero = s.select_one('.detail-hero')
    crumb = str(hero.select_one('nav.crumb'))
    eyebrow = text(hero.select_one('.eyebrow'))
    h1 = inner(hero.select_one('h1'))
    lede = inner(hero.select_one('.lede'))
    trial = text(hero.select_one('.detail-trial'))
    fig = hero.select_one('figure')
    if fig and fig.select_one('video'):
        fig['class'] = (fig.get('class') or []) + ['hs-shot', 'hs-shot--video']
        bar = BeautifulSoup('<div class="hs-shot__bar" aria-hidden="true"><i></i><i></i><i></i><span>app.orvya.net</span></div>', 'html.parser')
        fig.insert(0, bar)
        media = str(fig)
    else:
        media = browser(f'/telas/{TELAS.get(slug, "painel")}.webp', f'{re.sub("<[^>]+>", "", h1)} no Orvya', eager=True)
    hero_html = f'''<section class="hs-hero hs-hero--split hs-hero--page" aria-labelledby="hs-hero-title">
<div class="hs-container">{crumb}</div>
<div class="hs-container hs-hero__grid">
<div>
<p class="hs-eyebrow">{eyebrow}</p>
<h1 class="hs-h1" id="hs-hero-title">{h1}<span class="hs-dot">.</span></h1>
<p class="hs-hero__lede">{lede}</p>
{ctas('Comece grátis por 14 dias', ('Ver planos', '/planos/'))}
<p class="hs-fine">{trial}</p>
</div>
{media}
</div>
</section>'''

    # Na prática + Como funciona
    pg = s.select_one('.practice-grid')
    sec = pg.find('section')
    p_chip = text(sec.select_one('.eyebrow')) or 'Na prática'
    p_h2 = inner(sec.find('h2'))
    p_lede = inner(sec.select_one('.lede'))
    ex = sec.select_one('.example')
    ex_t = text(ex.find('strong')) if ex else 'Aplicação no escritório'
    ex_p = inner(ex.find('p')) if ex else ''
    steps = pg.select_one('.steps-panel')
    st_h = text(steps.find('h2')) if steps else 'Como funciona'
    st_items = [inner(li) for li in steps.select('li')] if steps else []
    st_html = ''.join(f'<li><span class="hs-step__n">{i + 1:02d}</span><span>{t}</span></li>' for i, t in enumerate(st_items))
    practice = f'''<section class="hs-section hs-bg-white" aria-labelledby="hs-practice-title">
<div class="hs-container">
{section_head(p_chip, f'<span id="hs-practice-title">{p_h2}</span>', p_lede)}
<div class="hs-practice">
<article class="hs-benefit hs-practice__example"><span class="hs-benefit__icon">{icon('oi-escritorio', 26)}</span><h3>{ex_t}</h3><p>{ex_p}</p></article>
<article class="hs-steps"><h3>{st_h}</h3><ol>{st_html}</ol></article>
</div>
</div>
</section>'''

    # Benefícios
    soft = s.select_one('.soft-section')
    benefits = ''
    if soft:
        b_chip = text(soft.select_one('.eyebrow')) or 'Benefícios'
        b_h2 = inner(soft.find('h2'))
        items = [re.sub(r'^\s*<svg.*?</svg>\s*', '', inner(li), flags=re.S) for li in soft.select('.benefit-list li')]
        cards = ''.join(f'<article class="hs-benefit"><span class="hs-benefit__icon">{icon("oi-confirmar", 24)}</span><p class="hs-benefit__lead">{t}</p></article>' for t in items)
        guide = soft.select_one('a.text-link')
        gl = tlink(text(guide), guide['href'], 'hs-tlink hs-tlink--underline') if guide else ''
        benefits = f'''<section class="hs-section hs-bg-cream">
<div class="hs-container">
{section_head(b_chip, b_h2)}
<div class="hs-benefits">{cards}</div>
<div class="hs-after">{gl}</div>
</div>
</section>'''

    # Perguntas
    fs = s.select_one('.faq-section')
    faq_html = ''
    if fs:
        qs = []
        for d in fs.select('.faqs details'):
            q = text(d.find('summary'))
            a = ' '.join(inner(x) for x in d.find_all('p'))
            qs.append((q, a))
        faq_html = faq(text(fs.find('h2')) or 'Perguntas frequentes', qs, eyebrow=text(fs.select_one('.eyebrow')) or 'Dúvidas frequentes')

    # Relacionados + leitura complementar
    rel = s.select_one('.details-related')
    rel_html = ''
    if rel:
        cards = ''
        for a in rel.select('.directory > a'):
            t = text(a.select_one('.directory-title'))
            cards += f'''<article class="hs-card hs-card--link"><h3 class="hs-card__title">{icon(icon_id(a), 26, 'icon hs-card__icon')}<a href="{a["href"]}">{t}</a></h3>{tlink('Saiba mais', a['href'], 'hs-tlink hs-card__more')}</article>'''
        more = rel.select_one('details.reading-more')
        more_html = ''
        if more:
            summ = text(more.find('summary'))
            body = inner(more.select_one('.prose'))
            more_html = f'<details class="hs-more"><summary>{summ}<span class="hs-faq__icon" aria-hidden="true"></span></summary><div class="hs-more__body prose">{body}</div></details>'
        rel_html = f'''<section class="hs-section hs-bg-soft" aria-labelledby="hs-related-title">
<div class="hs-container">
{section_head('Continue explorando', f'<span id="hs-related-title">{text(rel.find("h2")) or "Relacionados"}</span>')}
<div class="hs-related">{cards}</div>
{more_html}
</div>
</section>'''

    band = s.select_one('.action-band')
    b_t = text(band.find('h2')).rstrip('.') if band else 'Experimente o Orvya no seu escritório'
    b_p = text(band.find('p')) if band else 'Teste grátis por 14 dias. Sem cartão de crédito.'

    parts = [hero_html, logo_strip(), practice, benefits, faq_html, rel_html, cta_band(b_t, b_p)]
    return ''.join(wrap(p) + '\n' for p in parts if p)

def index(page):
    s = BeautifulSoup(page['content'], 'html.parser')
    head = s.select_one('.index-intro')
    crumb = str(head.select_one('nav.crumb'))
    h1 = inner(head.select_one('h1'))
    lede = inner(head.select_one('.lede'))
    hero = f'''<section class="hs-hero hs-hero--center hs-hero--page" aria-labelledby="hs-hero-title">
<div class="hs-container">{crumb}</div>
<div class="hs-container hs-hero__inner">
<h1 class="hs-h1" id="hs-hero-title">{h1}<span class="hs-dot">.</span></h1>
<p class="hs-hero__lede">{lede}</p>
{ctas('Comece grátis', ('Ver planos', '/planos/'), center=True)}
<p class="hs-fine">Teste grátis por 14 dias, sem cartão de crédito</p>
</div>
</section>'''
    topics = s.select('.topic-links a')
    tabs = ''
    if topics:
        tabs = '<nav class="hs-anchors" aria-label="Categorias"><div class="hs-container hs-anchors__inner">' + ''.join(f'<a href="{a["href"]}">{text(a)}</a>' for a in topics) + '</div></nav>'
    groups = ''
    for g in s.select('.directory-group'):
        h2 = g.find('h2', recursive=False)
        cards = ''
        for a in g.select('.directory > a'):
            t = text(a.select_one('.directory-title'))
            d = text(a.select_one('.directory-main p'))
            cards += f'''<article class="hs-card hs-card--hub"><h3 class="hs-card__title">{icon(icon_id(a), 26, 'icon hs-card__icon')}<a href="{a["href"]}">{t}</a></h3><p class="hs-card__desc">{d}</p>{tlink('Saiba mais', a['href'], 'hs-tlink hs-card__more')}</article>'''
        title = f'<h2 class="hs-h2 hs-group__title" id="{h2.get("id", "")}">{text(h2)}</h2>' if h2 else ''
        groups += f'<div class="hs-group">{title}<div class="hs-catalog">{cards}</div></div>'
    body = f'''<section class="hs-section hs-bg-soft">
<div class="hs-container">{groups}</div>
</section>'''
    band = s.select_one('.action-band')
    b_t = text(band.find('h2')).rstrip('.') if band else 'Experimente o Orvya no seu escritório'
    b_p = text(band.find('p')) if band else 'Teste grátis por 14 dias. Sem cartão de crédito.'
    parts = [hero, logo_strip(), tabs, body, cta_band(b_t, b_p)]
    return ''.join(wrap(p) + '\n' for p in parts if p)

if __name__ == '__main__':
    pages = json.load(open(sys.argv[1]))
    out = sys.argv[2]
    n = 0
    for pg in pages:
        u = pg['url']
        if re.match(r'https://orvya.net/(recursos|solucoes)/[^/]+/$', u) and not u.endswith('/captain/'):
            open(f'{out}/{pg["ID"]}.html', 'w').write(detail(pg)); n += 1
        elif u in ('https://orvya.net/recursos/', 'https://orvya.net/solucoes/'):
            open(f'{out}/{pg["ID"]}.html', 'w').write(index(pg)); n += 1
    print(n, 'páginas convertidas')
