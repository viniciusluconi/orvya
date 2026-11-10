import faIcons from '../../../packages/ui/fa-symbols.json' with { type: 'json' };
import { features, audiences } from './data.mjs';
import { blackNovemberStrip } from './black-november.mjs';
import { contactButton } from '../public/support.js';
export { contactButton } from '../public/support.js';

export const symbols={arrow:'arrow_forward',up:'arrow_upward',back:'arrow_back',down:'keyboard_arrow_down',chevron:'chevron_right',check:'check',plus:'add',close:'close',folder:'folder',calendar:'calendar_month',people:'group',person:'person',building:'apartment',chart:'show_chart',insights:'show_chart',shield:'shield',document:'description',sign:'draw',lock:'lock',clock:'schedule',search:'search',menu:'menu',info:'info',download:'download',link:'link',grid:'space_dashboard',mail:'mail',send:'send',settings:'settings',globe:'travel_explore',pause:'pause',play:'play_arrow',star:'stars',book:'menu_book',balance:'balance',kanban:'view_kanban',newspaper:'newspaper',calculate:'calculate',paid:'paid'};
// Mesmo catálogo do app: Font Awesome 3.2.1.
export const iconDefinitions=faIcons;
// Aplicativo do Orvya (login, cadastro); definido no build por APP_ORIGIN.
export const appOrigin=new URL(process.env.APP_ORIGIN||'https://app.orvya.net').origin;
export const appUrl=path=>appOrigin+path;
export const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const icon=(name,cls='')=>{
 const symbol=symbols[name]||name,glyph=iconDefinitions[symbol];
 if(!glyph)throw new Error(`Ícone sem mapeamento: ${name}`);
 return `<span class="icon fa-icon ${cls}" data-symbol="${symbol}" data-glyph="${glyph.name}" data-fa-version="3.2.1" data-char="${glyph.char}" aria-hidden="true"></span>`;
};
export const logo=(white=true)=>`<img class="brand-logo" src="/assets/orvya-logo${white?'-white':''}.svg" width="124" height="36" alt="Orvya" fetchpriority="high">`;
export const button=(text,href='/contato',variant='primary')=>`<a class="button ${variant}" href="${href}">${text}${icon('arrow')}</a>`;
export const textLink=(text,href)=>`<a class="text-link" href="${href}"><span class="text-link-label">${text}</span>${icon('arrow')}</a>`;
export const eyebrow=text=>`<p class="eyebrow">${text}</p>`;
export const breadcrumb=(label,parent)=>`<nav class="breadcrumb" aria-label="Navegação estrutural"><ol class="container"><li><a href="/">Início</a></li>${parent?'<li><a href="/plataforma">Plataforma</a></li>':''}<li aria-current="page">${label}</li></ol></nav>`;
export const faq=items=>`<div class="faq-list">${items.map(([q,a])=>`<details><summary><h3>${q}</h3>${icon('down')}</summary><div class="faq-answer"><p>${a}</p></div></details>`).join('')}</div>`;
export const sectionTitle=(tag,title,desc='',link='')=>`<div class="section-heading"><div>${tag?eyebrow(tag):''}<h2>${title}</h2>${desc?`<p>${desc}</p>`:''}</div>${link}</div>`;
export const featureCard=(f,compact=false)=>`<a class="feature-card ${compact?'compact':''}" href="/recursos/${f.slug}" data-resource-label="${esc(f.label+' '+f.keywords)}"><span class="feature-icon">${icon(f.icon)}</span><div><h3>${f.label}</h3><p>${f.description}</p><span class="card-link">Conhecer recurso ${icon('arrow')}</span></div></a>`;
export const appMockup=(file,alt,caption='',directory='mockups')=>`<figure class="app-mockup"><div class="app-mockup-visual"><div class="app-mockup-browser"><div class="app-mockup-bar" aria-hidden="true"><span class="app-mockup-dots"><i></i><i></i><i></i></span><span>${new URL(appOrigin).hostname}</span>${icon('lock')}</div><img src="/assets/${esc(directory)}/${esc(file)}.webp" alt="${esc(alt)}" width="1440" height="1000" loading="lazy" decoding="async"></div></div>${caption?`<figcaption>${caption}</figcaption>`:''}</figure>`;

// Captura real usada por cada recurso; o cartão também é montado no navegador ao trocar a necessidade.
export const featureScreens={processos:'mockups/processos',agenda:'mockups/agenda',financeiro:'mockups/financeiro',documentos:'mockups/documentos',crm:'mockups/crm',inteligencia:'ajuda/calculos'};
export const segmentCard=f=>`<a class="segment-card" href="/recursos/${f.slug}"><span class="segment-card-art"><img src="/assets/${featureScreens[f.slug]}.webp" alt="" width="1440" height="1000" loading="lazy" decoding="async"></span><span class="segment-card-copy"><strong>${f.label}</strong><span>${f.description}</span><span class="card-link">Conhecer recurso ${icon('arrow')}</span></span></a>`;

// Product visuals always use captures of the actual interface with demonstration data.
export function productVisual(kind='connection') {
 const screens={connection:['area-de-trabalho','Visão geral da Área de trabalho do Orvya.'],documents:['documentos','Documentos e arquivos do escritório.'],people:['crm','Quadro CRM e etapas de acompanhamento.'],cases:['processos','Lista de processos do escritório.'],security:['usuarios-equipe','Perfis e permissões dos usuários do escritório.','ajuda'],agenda:['agenda','Agenda semanal com compromissos e responsáveis.'],financeiro:['financeiro','Entradas e saídas financeiras do escritório.'],inteligencia:['calculos','Critérios e dados do cálculo de débitos.','ajuda']};
 const [file,alt,directory='mockups']=screens[kind]||screens.connection;
 return `<div class="product-visual">${appMockup(file,alt,'',directory)}</div>`;
}

export const shortDescriptions={processos:'Casos, publicações e próximos passos.',agenda:'Tarefas, prazos e compromissos da equipe.',financeiro:'Receitas, despesas, contratos e cobranças.',documentos:'Arquivos, modelos e assinaturas digitais.',crm:'Contatos, atendimentos e etapas de trabalho.',inteligencia:'Indicadores e cálculos para a operação.'};
const discoverLinks=[['/plataforma','Visão geral da plataforma','As áreas que conectam sua operação.','grid'],['/sobre','Sobre o Orvya','Tecnologia para a rotina jurídica.','people'],['/seguranca','Segurança e controle','Conheça a estrutura de acesso.','shield'],['/integracoes','Integrações e serviços','Entenda as conexões do ambiente.','link']];
// Painéis ancorados ao item do menu, com título e descrição curta em cada entrada.
const dropdowns={
 descubra:discoverLinks.map(([href,title])=>[href,title]),
 recursos:[...features.map(f=>['/recursos/'+f.slug,f.label]),['/plataforma','Ver todos os recursos',true]],
 solucoes:[...audiences.map(a=>['/solucoes#'+a.anchor,a.label]),['/planos','Planos e preços'],['/solucoes','Ver todas as soluções',true]]
};
const dropdown=(id,label,path)=>{
 const items=dropdowns[id];
 const description=href=>{
  const feature=features.find(item=>href==='/recursos/'+item.slug);
  const audience=audiences.find(item=>href==='/solucoes#'+item.anchor);
  const entry=discoverLinks.find(item=>item[0]===href);
  return feature?shortDescriptions[feature.slug]:audience?audience.description:entry?entry[2]:href==='/contato'?'Fale com a equipe do Orvya por e-mail.':href==='/ajuda'?'Passo a passo e respostas para sua rotina.':href==='/planos'?'Compare os recursos e limites dos planos.':'Encontre o próximo passo para seu escritório.';
 };
 return `<div class="nav-item"><button type="button" class="nav-trigger" data-menu="${id}" aria-expanded="false" aria-controls="menu-${id}"${items.some(([href])=>href===path)?' data-current="true"':''}>${label}</button><div class="nav-dropdown nav-dropdown-${id}" id="menu-${id}" hidden><ul aria-label="${label}">${items.map(([href,title,all])=>`<li${all?' class="nav-dropdown-footer"':''}><a href="${href}"${all?' class="nav-dropdown-all"':''}${path===href?' aria-current="page"':''}><strong>${esc(title)}</strong>${all?icon('arrow'):`<small>${esc(description(href))}</small>`}</a></li>`).join('')}</ul></div></div>`;
};

const searchTrigger=`<button type="button" class="search-trigger" data-menu="search" aria-expanded="false" aria-controls="menu-search" aria-label="Pesquisar no site">${icon('search')}</button>`;
export function header(path){
 const active=href=>path===href?' aria-current="page"':'';
 return `<a class="skip" href="#conteudo">Pular para o conteúdo</a>${blackNovemberStrip()}<header class="site-header"><div class="header-inner container"><a href="/" class="brand" aria-label="Orvya, início">${logo()}</a><nav class="desktop-nav" aria-label="Navegação principal">${[['recursos','Recursos'],['solucoes','Soluções']].map(([id,label])=>dropdown(id,label,path)).join('')}<a href="/planos"${active('/planos')}>Planos</a>${dropdown('descubra','Conheça o Orvya',path)}<a href="/ajuda"${active('/ajuda')}>Central de ajuda</a></nav><div class="header-utility">${searchTrigger}<div class="nav-actions">${button('Entrar',appUrl('/login'),'outline-light')}${button('Criar conta',appUrl('/signup'))}</div><button class="mobile-toggle" type="button" aria-label="Abrir menu" aria-expanded="false" aria-controls="mobile-menu"><span class="hamburger" aria-hidden="true"></span></button></div></div>${searchPanel()}</header>${mobileMenu()}`;
}
function mobileMenu(){
 const row=(href,title)=>`<a href="${href}" class="mobile-row"><span>${title}</span></a>`;
 const group=(id,title,links)=>`<div class="mobile-group"><button type="button" class="mobile-row" data-mobile-target="${id}" aria-expanded="false" aria-controls="mobile-${id}"><span>${title}</span>${icon('down')}</button><div class="mobile-sub" id="mobile-${id}" hidden>${links}</div></div>`;
 return `<dialog id="mobile-menu" class="mobile-dialog" aria-label="Menu principal"><div class="mobile-dialog-header"><a href="/" aria-label="Orvya, início">${logo()}</a><div><button type="button" class="icon-button" data-menu="search" aria-expanded="false" aria-controls="menu-search" aria-label="Pesquisar no site">${icon('search')}</button><button type="button" class="icon-button" data-dialog-close aria-label="Fechar menu">${icon('close')}</button></div></div><div class="mobile-dialog-panel"><div class="mobile-levels">${group('recursos','Recursos',features.map(f=>row('/recursos/'+f.slug,f.label)).join(''))}${group('solucoes','Soluções',audiences.map(a=>row('/solucoes#'+a.anchor,a.label)).join(''))}${row('/planos','Planos')}${row('/ajuda','Central de ajuda')}${row('/seguranca','Segurança')}${row('/integracoes','Integrações')}${group('descubra','Conheça o Orvya',discoverLinks.map(([h,t])=>row(h,t)).join(''))}</div><div class="mobile-dialog-footer">${button('Criar conta',appUrl('/signup'))}${button('Entrar','/acessar','outline-light')}${button('Fale conosco','/contato','light')}</div></div></dialog>`;
}
function searchPanel(){return `<section class="search-panel" id="menu-search" aria-label="Pesquisa do website" hidden><form role="search" id="search-form"><label class="search-field">${icon('search')}<span class="sr-only">Pesquisar no site</span><input type="search" id="site-query" name="q" autocomplete="off" maxlength="200" aria-controls="search-results"></label><button type="button" class="search-close icon-button" aria-label="Fechar pesquisa">${icon('close')}</button></form><p id="search-status" class="sr-only" role="status" aria-live="polite"></p><div id="search-results" class="search-results" hidden></div></section>`;}
export const subnav=(title,links)=>`<div class="section-nav"><div class="container"><a class="section-nav-title" href="#top">${title}</a><nav aria-label="Nesta página">${links.map(([id,label])=>`<a href="#${id}">${label}</a>`).join('')}</nav></div></div>`;
export function pageHero(tag,title,description,{art='connection',cta='Fale conosco',href='/contato',secondary='Conhecer recursos',secondaryHref='/plataforma',screen}={}){return `<section class="page-hero page-hero-${art} theme-dark"><div class="container page-hero-inner"><div class="page-hero-copy">${eyebrow(tag)}<h1>${title}</h1><p>${description}</p><div class="button-row">${button(cta,href)}${button(secondary,secondaryHref,'outline-light')}</div></div><div class="page-hero-art">${productVisual(screen||art)}</div></div></section>`;}
// Hero sem imagem do produto, para páginas de contato, acesso e documentos.
export const compactHero=(tag,title,description='',extra='')=>`<section class="page-hero page-hero-compact theme-dark"><div class="container page-hero-inner"><div class="page-hero-copy">${tag?eyebrow(tag):''}<h1>${title}</h1>${description?`<p>${description}</p>`:''}${extra}</div></div></section>`;
export const cta=()=>`<section class="closing-cta theme-dark"><div class="container"><div>${eyebrow('VAMOS CONECTAR O PRÓXIMO PASSO?')}<h2>Mais contexto para o trabalho.<br> Mais clareza para a gestão.</h2><p>Encontre a estrutura que faz sentido para o seu escritório e compare as condições disponíveis.</p></div><div class="cta-actions">${button('Fale conosco','/contato','light')}${button('Compare os planos','/planos','outline-light')}</div></div></section>`;
export function footer(){
 const columns=[['Explore a plataforma',features.map(f=>['/recursos/'+f.slug,f.label])],['Para seu escritório',[...audiences.map(a=>['/solucoes#'+a.anchor,a.label]),['/planos','Planos e preços'],['/demonstracao','Guia de recursos']]],['Conheça o Orvya',[['/sobre','Sobre o Orvya'],['/plataforma','Visão geral da plataforma'],['/seguranca','Segurança e controle'],['/integracoes','Integrações e serviços']]],['Podemos ajudar?',[['/ajuda','Central de ajuda'],['/contato','Fale conosco'],['/acessar','Entrar'],['/demonstracao','Encontre um recurso']]]];
 return `<footer class="footer theme-dark"><div class="container footer-grid">${columns.map(([title,links])=>`<details class="footer-column" open><summary><h2>${title}</h2>${icon('plus')}</summary><div class="footer-links">${links.map(([h,t])=>`<a href="${h}">${t}</a>`).join('')}</div></details>`).join('')}</div><div class="container footer-actions"><span>${icon('globe')} Português · Brasil</span><a href="#top">Voltar ao início ${icon('up')}</a></div><div class="container footer-legal"><a href="/" aria-label="Orvya, início">${logo()}</a><div class="footer-company"><strong>Orvya Digital Ltda.</strong><span>CNPJ 69.553.603/0001-17 · Cascavel, PR</span><span>© 2026 Orvya. Todos os direitos reservados.</span></div><nav class="footer-policies" aria-label="Informações legais"><a href="/privacidade">Política de Privacidade</a><a href="/termos">Termos de Uso</a><button type="button" data-cookie-settings>Cookies</button></nav></div></footer><aside class="mobile-cta-bar theme-dark" aria-label="Fale conosco"><span>Precisa de ajuda?</span>${contactButton('Fale conosco','/contato',{className:'mobile-cta-button'})}</aside>`;
}
