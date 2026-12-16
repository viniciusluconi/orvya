"""Blocos reutilizáveis para montar o conteúdo das páginas no novo layout (classes hs-*)."""
SPRITE = '/_astro/interface.BiVxwsbT.svg'
SIGNUP = 'https://app.orvya.net/signup'

def icon(i, s=20, cls='icon'):
    return (f'<svg aria-hidden="true" class="{cls}" focusable="false" height="{s}" viewbox="0 0 24 24" width="{s}">'
            f'<use height="24" href="{SPRITE}#{i}" width="24"></use></svg>')

ARROW = ('<svg aria-hidden="true" class="hs-arrow" focusable="false" width="16" height="16" viewBox="0 0 24 24">'
         '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>')
CHECK = ('<svg aria-hidden="true" class="hs-check" focusable="false" width="16" height="16" viewBox="0 0 24 24">'
         '<path d="M4.5 12.5l5 5 10-11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>')

def btn(label, href, kind='primary', cta=None, extra=''):
    c = f' data-cta="{cta}"' if cta else (' data-cta="trial"' if href == SIGNUP else '')
    return f'<a class="hs-btn hs-btn--{kind}{extra}" href="{href}"{c}>{label}</a>'

def tlink(label, href, cls='hs-tlink'):
    return f'<a class="{cls}" href="{href}">{label}{ARROW}</a>'

def ctas(primary='Comece grátis', secondary=('Ver planos', '/planos/'), center=False):
    s = btn(primary, SIGNUP, 'primary')
    if secondary:
        s += btn(secondary[0], secondary[1], 'secondary', cta='plans' if 'planos' in secondary[1] else None)
    return f'<div class="hs-ctas{" hs-ctas--center" if center else ""}">{s}</div>'

def checks(items, cls='hs-checks'):
    return f'<ul class="{cls}">' + ''.join(f'<li>{CHECK}<span>{t}</span></li>' for t in items) + '</ul>'

def wrap(html):
    return '<!-- wp:html -->\n' + html.strip() + '\n<!-- /wp:html -->\n'

DIRS = [
    ('https://www.g2.com/products/orvya/reviews', 'G2', '/marca/diretorios/g2.svg', 34, 34),
    ('https://www.capterra.com/p/10297366/Orvya/', 'Capterra', '/marca/diretorios/capterra.svg', 135, 31),
    ('https://www.getapp.com/all-software/a/orvya/', 'GetApp', '/marca/diretorios/getapp.svg', 130, 27),
    ('https://www.softwareadvice.com/product/804676-Orvya/', 'Software Advice', '/marca/diretorios/software-advice.svg', 150, 24),
    ('https://www.b2bstack.com.br/product/orvya', 'B2B Stack', '/marca/diretorios/b2bstack.svg', 150, 25),
]

def logo_strip(label='Presente nos principais diretórios de software'):
    one = ''.join(f'<a href="{u}" target="_blank" rel="noopener" aria-label="Ver o perfil do Orvya no {n}"><img src="{s}" alt="{n}" width="{w}" height="{h}" loading="lazy" decoding="async"></a>' for u, n, s, w, h in DIRS)
    dup = one.replace('<a href=', '<a tabindex="-1" aria-hidden="true" href=')
    return f'''<section class="hs-logos" aria-label="{label}">
<div class="hs-container hs-logos__inner">
<p class="hs-logos__label">{label}</p>
<div class="hs-marquee" data-hs-marquee><div class="hs-marquee__track">{one}{dup}</div></div>
<button class="hs-pause" type="button" aria-label="Pausar a animação" aria-pressed="false" data-hs-pause><span aria-hidden="true"></span></button>
</div>
</section>'''

def browser(img, alt, w=1440, h=900, eager=False):
    load = 'fetchpriority="high"' if eager else 'loading="lazy"'
    return (f'<figure class="hs-shot"><div class="hs-shot__bar" aria-hidden="true"><i></i><i></i><i></i><span>app.orvya.net</span></div>'
            f'<img src="{img}" alt="{alt}" width="{w}" height="{h}" {load} decoding="async"></figure>')

def faq(title, items, eyebrow='Dúvidas frequentes', intro=''):
    qs = ''.join(f'<details class="hs-faq__item"><summary>{q}<span class="hs-faq__icon" aria-hidden="true"></span></summary><div class="hs-faq__a"><p>{a}</p></div></details>' for q, a in items)
    intro_html = f'<p class="hs-lede">{intro}</p>' if intro else ''
    return f'''<section class="hs-section hs-faq">
<div class="hs-container hs-split">
<div class="hs-split__head"><p class="hs-chip">{eyebrow}</p><h2 class="hs-h2">{title}</h2>{intro_html}</div>
<div class="hs-faq__list">{qs}</div>
</div>
</section>'''

def cta_band(title, text='Teste grátis por 14 dias. Sem cartão de crédito.', secondary=('Ver planos', '/planos/')):
    return f'''<section class="hs-band" aria-label="Comece agora">
<div class="hs-container">
<h2 class="hs-band__title">{title}<span class="hs-dot">.</span></h2>
<p class="hs-band__text">{text}</p>
{ctas(secondary=secondary).replace('hs-btn--secondary', 'hs-btn--secondary hs-btn--on-dark')}
</div>
</section>'''

def section_head(chip, title, text='', button=None):
    b = btn(button[0], button[1], 'secondary') if button else ''
    t = f'<p class="hs-lede">{text}</p>' if text else ''
    return f'''<div class="hs-head">
<div class="hs-head__rule"><p class="hs-chip">{chip}</p><span aria-hidden="true"></span>{b}</div>
<div class="hs-head__body"><h2 class="hs-h2">{title}</h2>{t}</div>
</div>'''
