import { initializeAcquisition } from '/acquisition.js';
void initializeAcquisition({ surface: 'website' });
import {symbols,iconDefinitions,features,groups,planFeatures,appOrigin,featureScreens} from '/site-data.js';
import {contactButton} from '/support.js';
import {blackNovemberRemaining,planOffer,campaignEligible,campaignSummary,promotionDeadline} from '/black-november.js';

let campaignPlans=[];
// Verificação em runtime: o website estático não precisa ser reconstruído ao fim da oferta.
function initBlackNovember(){
  const promotions=[...document.querySelectorAll('[data-bn-promotion]')];
  const fallback=document.querySelector('[data-bn-fallback]');
  const strip=document.querySelector('[data-bn-strip]');
  let timer,wasActive=false;
  // Faixa no topo de todas as páginas (sem fechar): rola com a página; a altura dela só limita o que abre sob o cabeçalho no início da rolagem.
  const stripHeight=()=>document.documentElement.style.setProperty('--bn-strip-h',`${strip&&!strip.hidden?strip.offsetHeight:0}px`);
  if(strip&&'ResizeObserver' in window)new ResizeObserver(stripHeight).observe(strip);
  const update=()=>{
    const remaining=blackNovemberRemaining();
    const copy=campaignSummary(campaignPlans);
    for(const key of ['annual','monthly','deadline'])document.querySelectorAll(`[data-bn-${key}]`).forEach(el=>{el.textContent=copy[key];});
    remaining.active=remaining.active&&campaignEligible(campaignPlans);
    const originalTitle=document.querySelector('title[data-bn-default-title]')?.dataset.bnDefaultTitle;
    if(originalTitle){
      const title=originalTitle;
      if(document.title!==title)document.title=title;
      const socialTitle=document.querySelector('meta[property="og:title"]');
      if(socialTitle&&socialTitle.content!==title)socialTitle.content=title;
    }
    promotions.forEach(el=>{el.hidden=!remaining.active;});
    stripHeight();
    if(fallback)fallback.hidden=remaining.active;
    // Uma única h1 visível, inclusive após o encerramento da campanha.
    document.querySelectorAll('[data-bn-timer]').forEach(el=>{
      el.setAttribute('aria-label',`${remaining.days} dias, ${remaining.hours} horas, ${remaining.minutes} minutos e ${remaining.seconds} segundos restantes`);
      el.querySelectorAll('[data-bn-unit]').forEach(unit=>{unit.textContent=remaining[unit.dataset.bnUnit];});
    });
    if(!remaining.active&&wasActive)window.dispatchEvent(new Event('black-november-ended'));
    if(!blackNovemberRemaining().active){clearInterval(timer);window.removeEventListener('focus',update);}
    const changed=remaining.active!==wasActive;
    wasActive=remaining.active;
    if(changed)window.dispatchEvent(new Event('black-november-changed'));
  };
  document.querySelector('[data-bn-motion]')?.addEventListener('click',event=>{
    const button=event.currentTarget;
    const paused=button.getAttribute('aria-pressed')!=='true';
    button.setAttribute('aria-pressed',String(paused));
    button.textContent=paused?'Retomar animações':'Pausar animações';
    document.querySelector('.bn-hero')?.classList.toggle('bn-paused',paused);
  });
  window.addEventListener('orvya-plans-loaded',update);
  update();
  if(blackNovemberRemaining().active){timer=setInterval(update,1000);window.addEventListener('focus',update);}
}
initBlackNovember();
const $=(selector,root=document)=>root.querySelector(selector);
const $$=(selector,root=document)=>[...root.querySelectorAll(selector)];
const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=name=>{
 const symbol=symbols[name]||name,glyph=iconDefinitions[symbol];
 if(!glyph)throw new Error(`Ícone sem mapeamento: ${name}`);
 return `<span class="icon fa-icon" data-symbol="${symbol}" data-glyph="${glyph.name}" data-fa-version="3.2.1" data-char="${glyph.char}" aria-hidden="true"></span>`;
};
const normalize=value=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const reduceMotion=matchMedia('(prefers-reduced-motion:reduce)');
let activeMenu=null,lastMenuTrigger=null,locked=false,previousOverflow='';
const dialogTriggers=new Map();
const mobile=$('#mobile-menu'),mobileToggle=$('.mobile-toggle');
let mobileCloseRequest=0;

function updateLock(){
  const shouldLock=!!$('dialog[open]');
  if(shouldLock&&!locked){previousOverflow=document.documentElement.style.overflow;document.documentElement.style.overflow='hidden';locked=true;}
  else if(!shouldLock&&locked){document.documentElement.style.overflow=previousOverflow;locked=false;}
}
// Dropdowns and search are disclosures: no backdrop, no scroll lock, closed by Esc, outside click or leaving focus.
const menuLinks=panel=>$$('a[href]',panel);
function closeMenu(restoreFocus=false){
  if(!activeMenu)return;
  activeMenu.hidden=true;activeMenu=null;
  $$('[data-menu]').forEach(button=>button.setAttribute('aria-expanded','false'));
  if(restoreFocus)lastMenuTrigger?.focus({preventScroll:true});
}
function openMenu(trigger,{focusFirst=false,toggle=true}={}){
  const panel=$('#menu-'+trigger.dataset.menu);
  if(activeMenu===panel){if(toggle)closeMenu(true);else if(focusFirst)menuLinks(panel)[0]?.focus();return;}
  const focusTrigger=trigger.closest('dialog')||trigger.classList.contains('help-launch')?$('.search-trigger'):trigger;
  $$('dialog[open]').forEach(dialog=>closeDialog(dialog,false,{animate:false}));
  closeMenu();activeMenu=panel;lastMenuTrigger=focusTrigger;panel.hidden=false;
  $$('[data-menu]').filter(button=>button.dataset.menu===trigger.dataset.menu).forEach(button=>button.setAttribute('aria-expanded','true'));
  if(trigger.dataset.menu==='search'){renderSearch($('#site-query').value);$('#site-query').focus({preventScroll:true});}
  else if(focusFirst)menuLinks(panel)[0]?.focus();
}
$$('[data-menu]').forEach(trigger=>{
  trigger.addEventListener('click',()=>openMenu(trigger));
  trigger.addEventListener('keydown',event=>{if(event.key==='ArrowDown'){event.preventDefault();openMenu(trigger,{focusFirst:true,toggle:false});}});
});
const hoverable=matchMedia('(hover:hover) and (pointer:fine)');
for(const item of $$('.nav-item')){
  const trigger=$('.nav-trigger',item);let leaveTimer;
  item.addEventListener('mouseenter',()=>{if(!hoverable.matches||activeMenu?.id==='menu-search')return;clearTimeout(leaveTimer);leaveTimer=setTimeout(()=>{if(activeMenu!==$('#menu-'+trigger.dataset.menu))openMenu(trigger,{toggle:false});},120);});
  item.addEventListener('mouseleave',()=>{if(!hoverable.matches)return;clearTimeout(leaveTimer);leaveTimer=setTimeout(()=>{if(activeMenu&&item.contains(activeMenu)&&!item.contains(document.activeElement))closeMenu();},180);});
}
$$('.nav-dropdown').forEach(panel=>panel.addEventListener('keydown',event=>{
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  const links=menuLinks(panel);let index=links.indexOf(document.activeElement);
  if(event.key==='ArrowDown')index=(index+1)%links.length;else if(event.key==='ArrowUp')index=index<=0?links.length-1:index-1;
  else index=event.key==='Home'?0:links.length-1;
  event.preventDefault();links[index].focus();
}));
$('.search-close')?.addEventListener('click',()=>closeMenu(true));
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&activeMenu){event.preventDefault();closeMenu(true);}});
document.addEventListener('click',event=>{if(activeMenu&&!activeMenu.contains(event.target)&&!event.target.closest('[data-menu]'))closeMenu();});
document.addEventListener('focusin',event=>{if(activeMenu&&!activeMenu.contains(event.target)&&!event.target.closest('[data-menu]'))closeMenu();});
$$('.nav-dropdown,.search-panel').forEach(panel=>panel.addEventListener('click',event=>{if(event.target.closest('a[href]'))closeMenu();}));

function openDialog(dialog,trigger){
  closeMenu();
  $$('dialog[open]').forEach(open=>closeDialog(open,false,{animate:false}));
  dialogTriggers.set(dialog,trigger||document.activeElement);
  dialog.showModal();updateLock();
  if(dialog===mobile){
    mobileToggle.setAttribute('aria-expanded','true');collapseMobileGroups();$('.mobile-levels').scrollTop=0;
    // Commit the retracted position before starting the slide below the header.
    $('.mobile-dialog-panel',dialog).getBoundingClientRect();
    dialog.classList.add('is-open');
    $('[data-dialog-close]',dialog).focus({preventScroll:true});
  }
}
function closeDialog(dialog,restoreFocus=true,{animate=true}={}){
  if(!dialog.open)return;
  const finish=()=>{
    dialog.close();if(dialog===mobile)mobileToggle.setAttribute('aria-expanded','false');updateLock();
    if(restoreFocus)dialogTriggers.get(dialog)?.focus({preventScroll:true});
  };
  if(dialog===mobile){
    const request=++mobileCloseRequest;
    dialog.classList.remove('is-open');
    if(animate&&!reduceMotion.matches){
      const transitions=$('.mobile-dialog-panel',dialog).getAnimations();
      if(transitions.length){
        Promise.allSettled(transitions.map(transition=>transition.finished)).then(()=>{if(request===mobileCloseRequest&&dialog.open)finish();});
        return;
      }
    }
  }
  finish();
}
function focusable(root){return $$('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex="0"]',root).filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');}
$$('dialog').forEach(dialog=>{
  dialog.addEventListener('cancel',event=>{event.preventDefault();closeDialog(dialog);});
  dialog.addEventListener('close',updateLock);
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();closeDialog(dialog);return;}
    if(event.key!=='Tab')return;
    const controls=focusable(dialog),first=controls[0],last=controls.at(-1),active=document.activeElement;
    if(event.shiftKey&&(active===first||!dialog.contains(active))){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&(active===last||!dialog.contains(active))){event.preventDefault();first?.focus();}
  });
  dialog.addEventListener('click',event=>{
    if(event.target.closest('[data-dialog-close]'))closeDialog(dialog);
    if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeDialog(dialog);}
    if(event.target.closest('a[href]'))closeDialog(dialog,false);
  });
});
mobileToggle?.addEventListener('click',()=>openDialog(mobile,mobileToggle));
function collapseMobileGroups(except){
  $$('[data-mobile-target]').forEach(button=>{
    const open=button===except&&button.getAttribute('aria-expanded')!=='true';
    button.setAttribute('aria-expanded',String(open));
    $('#mobile-'+button.dataset.mobileTarget).hidden=!open;
  });
}
$$('[data-mobile-target]').forEach(button=>button.addEventListener('click',()=>collapseMobileGroups(button)));
matchMedia('(min-width:1200px)').addEventListener('change',()=>{closeMenu();closeDialog(mobile,false,{animate:false});});

function setupTabs(tablist){
  const tabs=$$('[role="tab"]',tablist);
  function select(tab){
    for(const item of tabs){const selected=item===tab;item.setAttribute('aria-selected',String(selected));item.tabIndex=selected?0:-1;$('#'+item.getAttribute('aria-controls')).hidden=!selected;}
    tablist.dispatchEvent(new CustomEvent('tabchange',{bubbles:true}));
  }
  for(const tab of tabs){
    tab.addEventListener('click',()=>select(tab));
    tab.addEventListener('keydown',event=>{
      const vertical=tablist.getAttribute('aria-orientation')==='vertical';
      const previous=vertical?'ArrowUp':'ArrowLeft',next=vertical?'ArrowDown':'ArrowRight';
      let index=tabs.indexOf(tab);
      if(event.key===previous)index=(index-1+tabs.length)%tabs.length;
      else if(event.key===next)index=(index+1)%tabs.length;
      else if(event.key==='Home')index=0;else if(event.key==='End')index=tabs.length-1;else return;
      event.preventDefault();select(tabs[index]);tabs[index].focus();
    });
  }
}
$$('[role="tablist"]').forEach(setupTabs);

let searchIndexPromise,searchGeneration=0;
async function renderSearch(query=''){
  const generation=++searchGeneration;
  const terms=normalize(query.trim()).split(/\s+/).filter(Boolean);
  const results=$('#search-results');
  if(!terms.length){results.replaceChildren();results.hidden=true;$('#search-status').textContent='';return;}
  $('#search-status').textContent='Buscando…';
  let searchIndex;
  try{
    searchIndex=await (searchIndexPromise??=fetch('/search-index.json',{signal:AbortSignal.timeout(5000)}).then(response=>{if(!response.ok)throw Error();return response.json();}).catch(error=>{searchIndexPromise=null;throw error;}));
  }catch{if(generation===searchGeneration)$('#search-status').textContent='A busca está indisponível. Explore a central de ajuda pelo menu.';return;}
  if(generation!==searchGeneration)return;
  const ranked=searchIndex.map(item=>{
    const title=normalize(item.title),text=normalize(item.title+' '+item.description+' '+item.keywords);
    return {item,score:terms.every(term=>text.includes(term))?terms.reduce((sum,term)=>sum+(title.includes(term)?4:1),0):0};
  }).filter(result=>result.score>0).sort((a,b)=>b.score-a.score).slice(0,8);
  results.hidden=false;
  results.innerHTML=ranked.length?ranked.map(({item})=>`<a class="search-result" href="${esc(item.path)}">${icon(features.find(feature=>item.path==='/recursos/'+feature.slug)?.icon||'document')}<span><strong>${esc(item.title)}</strong></span>${icon('arrow')}</a>`).join(''):'<p class="search-empty">Nenhum resultado encontrado.</p>';
  $('#search-status').textContent=`${ranked.length} ${ranked.length===1?'resultado encontrado':'resultados encontrados'}.`;
}
$('#site-query').addEventListener('input',event=>renderSearch(event.target.value));
$('#search-form').addEventListener('submit',event=>{event.preventDefault();$('.search-result')?.focus();});
$$('[data-search-term]').forEach(button=>button.addEventListener('click',()=>{const field=$('#site-query');field.value=button.dataset.searchTerm;renderSearch(field.value);field.focus();}));

for(const explorer of $$('[data-explorer]')){
  const field=$('[data-resource-search]',explorer);
  function filterResources(){
    const terms=normalize(field.value.trim()).split(/\s+/).filter(Boolean);
    $$('[data-resource-label]',explorer).forEach(card=>card.hidden=!terms.every(term=>normalize(card.dataset.resourceLabel).includes(term)));
    const panel=$('[role="tabpanel"]:not([hidden])',explorer);
    const count=$$('[data-resource-label]:not([hidden])',panel).length;
    $('[data-resource-count]',explorer).textContent=`${count} ${count===1?'recurso para explorar':'recursos para explorar'}`;
    $('[data-resource-empty]',explorer).hidden=count!==0;
  }
  field.addEventListener('input',filterResources);
  explorer.addEventListener('tabchange',filterResources);
  filterResources();
}

for(const carousel of $$('[data-carousel]')){
  const slides=$$('[data-slide]',carousel),dots=$$('[data-carousel-to]',carousel);let current=0;
  function show(index){
    current=(index+slides.length)%slides.length;
    slides.forEach((slide,i)=>slide.hidden=i!==current);
    dots.forEach((dot,i)=>dot.setAttribute('aria-pressed',String(i===current)));
    $('[data-carousel-status]',carousel).textContent=`${String(current+1).padStart(2,'0')} / ${String(slides.length).padStart(2,'0')}`;
  }
  $('[data-carousel-prev]',carousel).addEventListener('click',()=>show(current-1));
  $('[data-carousel-next]',carousel).addEventListener('click',()=>show(current+1));
  dots.forEach(dot=>dot.addEventListener('click',()=>show(Number(dot.dataset.carouselTo))));
  carousel.addEventListener('keydown',event=>{if(event.key==='ArrowRight'||event.key==='ArrowLeft'){event.preventDefault();show(current+(event.key==='ArrowRight'?1:-1));}});
}

$('#need-select')?.addEventListener('change',event=>{
  $('#need-results').innerHTML=features.filter(f=>f.group===event.target.value).map(segmentCard).join('');
});

const footerMedia=matchMedia('(max-width:600px)');
function syncFooter(){
  $$('.footer-column').forEach(column=>{column.open=!footerMedia.matches;$('summary',column).tabIndex=footerMedia.matches?0:-1;});
}
$$('.footer-column summary').forEach(summary=>summary.addEventListener('click',event=>{if(!footerMedia.matches)event.preventDefault();}));
footerMedia.addEventListener('change',syncFooter);syncFooter();

// Planos vigentes do Super Admin, servidos pelo website em /planos.json.
const money=value=>Number(value).toLocaleString('pt-BR',{minimumFractionDigits:Number(value)%1?2:0,maximumFractionDigits:2});
const brl=value=>value===null||value===undefined?'—':'R$ '+money(value);
const loadPublicPlans=()=>fetch('/planos.json',{headers:{Accept:'application/json'},signal:AbortSignal.timeout(5000)}).then(response=>{if(!response.ok)throw Error();return response.json();}).then(plans=>{campaignPlans=plans;window.dispatchEvent(new Event('orvya-plans-loaded'));return plans;});
const plansRequest=loadPublicPlans();
void plansRequest.catch(()=>{campaignPlans=[];window.dispatchEvent(new Event('orvya-plans-loaded'));});
let refreshingPlans=false;
const refreshPublicPlans=()=>{if(refreshingPlans)return;refreshingPlans=true;void loadPublicPlans().then(plans=>{if($('#plan-cards'))window.dispatchEvent(new CustomEvent('orvya-plans-refreshed',{detail:plans}));}).catch(()=>{campaignPlans=[];window.dispatchEvent(new Event('orvya-plans-loaded'));window.dispatchEvent(new Event('orvya-plans-unavailable'));}).finally(()=>{refreshingPlans=false;});};
window.addEventListener('focus',refreshPublicPlans);
setInterval(refreshPublicPlans,60000);
const limit=(value,one,many)=>value<0?`${many} ilimitados`:`${value.toLocaleString('pt-BR')} ${value===1?one:many}`;
const storage=bytes=>{const gb=Number(bytes)/1024**3;return gb>=1024?money(gb/1024)+' TB':money(gb)+' GB';};
const cents=value=>brl(Math.round(value*100)/100);
const percent=value=>value.toLocaleString('pt-BR',{maximumFractionDigits:2});
function planCard(plan,yearly,single){
  const offer=planOffer(plan.prices,yearly?'YEARLY':'MONTHLY');
  const cycle=yearly?'ano':'mês';
  const detail=!offer.available?'Indisponível neste ciclo':offer.total===0?'Sem mensalidade':yearly?`${cents(offer.total)} cobrados por ano`:'Cobrança mensal';
  const saving=offer.promotion?`<div class="bn-plan-savings" data-plan-savings><strong>Economize ${percent(offer.percent)}%</strong><span>${cents(offer.savings)} de economia por ${cycle}</span></div>`:'';
  const original=offer.promotion?`<span class="bn-plan-original">De <s>${cents(offer.originalPerMonth)}/mês</s> por</span>`:'';
  const price=!offer.available?'Indisponível neste ciclo':offer.total===0?'Gratuito':`${cents(offer.perMonth)}<small>/mês</small>`;
  const items=[limit(plan.maxUsers,'usuário','usuários'),storage(plan.storageBytes)+' de armazenamento',limit(plan.monitoredLawsuits,'processo monitorado','processos monitorados'),limit(plan.publicationNames,'nome de publicação','nomes de publicação'),...(plan.features?.signatures?[plan.maxSignatureSends<0?'Envios de assinatura ilimitados':limit(plan.maxSignatureSends,'envio de assinatura por mês','envios de assinatura por mês')]:[]),...planFeatures.filter(([key])=>plan.features?.[key]&&key!=='signatures').map(([,label])=>label)];
  const signupDisabled=!offer.available||plan.offer?.signupEnabled===false;
  const signup=plan.offer?.trialEnabled?`Teste grátis por ${plan.offer.trialDays} dias`:'Criar conta';
  return `<article class="price-card plan-product ${offer.campaign?'bn-plan-card':''} ${plan.highlightTag?(offer.campaign?'bn-plan-card-featured':'featured'):''}" aria-label="Plano ${esc(plan.name)}">
    <div class="${offer.campaign?'bn-plan-top':'plan-product-top'}">
      ${offer.campaign?'<span class="bn-plan-label">Black <strong>November</strong><span>2026</span></span>':''}
      <div class="plan-product-highlight">${plan.highlightTag?`<span>${esc(plan.highlightTag)}</span>`:''}</div>
      <h3 class="bn-plan-heading">${esc(plan.name)}</h3><p class="bn-plan-description">${esc(plan.audience||plan.description||'Para organizar a rotina do seu escritório.')}</p>
      ${original}<div class="bn-plan-price">${price}</div><p class="bn-plan-detail">${detail}</p>${saving}
      ${offer.promotion?`<p class="bn-plan-validity">${esc(promotionDeadline(plan.prices[yearly?'YEARLY':'MONTHLY'],plan.offer?.timezone))}</p>`:''}
    </div>
    <div class="plan-product-body"><p class="plan-included-label">Incluído no plano</p><ul class="plan-features">${items.map(item=>`<li>${icon('check')}${esc(item)}</li>`).join('')}</ul></div>
    <div class="plan-product-footer">${signupDisabled?'<span class="button outline" aria-disabled="true">Cadastro indisponível neste ciclo</span>':`<a class="button ${offer.campaign?'bn-plan-cta':plan.highlightTag||single?'primary':'outline'}" href="${appOrigin}/signup?plan=${encodeURIComponent(plan.code)}&amp;cycle=${yearly?'YEARLY':'MONTHLY'}">${signup}${icon('arrow')}</a>`}<p>${esc(plan.offer?.billingExplanation||'Consulte as condições de contratação no aplicativo.')}</p>${contactButton('Fale com a equipe','/contato',{className:'plan-contact'})}</div>
  </article>`;
}
function renderPlans(plans,yearly){
  const grid=$('#plan-cards');
  grid.dataset.count=String(Math.min(plans.length,4));grid.removeAttribute('aria-busy');
  grid.innerHTML=plans.length?plans.map(plan=>planCard(plan,yearly,plans.length===1)).join(''):'<p class="plans-status">Nenhum plano disponível no momento. Fale com a equipe do Orvya pelo e-mail suporte@orvya.net para conhecer as condições.</p>';
  const savings=offer=>offer.promotion?`<span class="table-saving">Economize ${percent(offer.percent)}%</span><small class="table-saving-detail">${cents(offer.savings)} por ciclo</small>`:'—';
  $('#plan-table').innerHTML=plans.map(p=>{const annual=planOffer(p.prices,'YEARLY'),monthly=planOffer(p.prices,'MONTHLY');return `<tr><th scope="row">${esc(p.name)}</th><td>${p.maxUsers<0?'Ilimitados':p.maxUsers}</td><td>${storage(p.storageBytes)}</td><td>${p.monitoredLawsuits<0?'Ilimitados':p.monitoredLawsuits.toLocaleString('pt-BR')}</td><td>${p.publicationNames<0?'Ilimitados':p.publicationNames}</td><td><strong>${annual.available?cents(annual.perMonth):'—'}</strong></td><td>${annual.available?cents(annual.total):'—'}</td><td>${savings(annual)}</td><td>${monthly.available?cents(monthly.total):'—'}</td><td>${savings(monthly)}</td></tr>`;}).join('')||'<tr><td colspan="10">Nenhum plano disponível no momento.</td></tr>';
}
if($('#plan-cards'))plansRequest.then(plans=>{
  const toggle=$('.billing-toggle');let yearly=plans.some(p=>p.prices.YEARLY);
  toggle.hidden=!yearly||!plans.some(p=>p.prices.MONTHLY);
  const refreshLabels=()=>{
    toggle.classList.toggle('bn-plan-cycle',plans.some(p=>planOffer(p.prices,'YEARLY').campaign||planOffer(p.prices,'MONTHLY').campaign));
    $$('[data-cycle-saving]').forEach(pill=>{
      const offers=plans.map(p=>planOffer(p.prices,pill.dataset.cycleSaving)).filter(o=>o.available&&o.originalTotal>0);
      const best=Math.max(0,...offers.map(o=>o.percent));
      const same=offers.length&&offers.every(o=>o.percent===best);
      pill.hidden=!best;pill.textContent=best?`${same?'Economize':'Até'} ${percent(best)}%`:'';
    });
  };
  let priceExpiry;
  const setCycle=value=>{
    if(typeof available!=='undefined'&&!available)return;
    yearly=value;
    $$('[data-billing]').forEach(item=>item.setAttribute('aria-pressed',String((item.dataset.billing==='yearly')===yearly)));
    renderPlans(plans,yearly);refreshLabels();
    clearTimeout(priceExpiry);
    const next=plans.flatMap(p=>Object.values(p.prices).map(price=>Date.parse(price?.promoEndsAt))).filter(at=>at>Date.now()).sort((a,b)=>a-b)[0];
    if(next)priceExpiry=setTimeout(()=>setCycle(yearly),Math.min(next-Date.now(),2147483647));
  };
  let available=true;
  setCycle(yearly);
  window.addEventListener('orvya-plans-unavailable',()=>{available=false;const grid=$('#plan-cards');grid.innerHTML='<p class="plans-status">Não foi possível confirmar os preços. Atualize esta página para tentar novamente.</p>';$('#plan-table').innerHTML='<tr><td colspan="10">Planos indisponíveis no momento.</td></tr>';});
  window.addEventListener('orvya-plans-refreshed',event=>{available=true;plans=event.detail;setCycle(yearly);});
  window.addEventListener('black-november-ended',()=>setCycle(yearly));
  window.addEventListener('focus',()=>setCycle(yearly));
  $$('[data-billing]').forEach(button=>button.addEventListener('click',()=>setCycle(button.dataset.billing==='yearly')));
}).catch(()=>{
  const grid=$('#plan-cards');grid.removeAttribute('aria-busy');
  grid.innerHTML=`<div class="plans-status"><p>Não foi possível carregar os planos agora.</p>${contactButton('Fale com a equipe')}</div>`;
  $('#plan-table').innerHTML='<tr><td colspan="10">Planos indisponíveis no momento.</td></tr>';
});

function segmentCard(f){return `<a class="segment-card" href="/recursos/${f.slug}"><span class="segment-card-art"><img src="/assets/${featureScreens[f.slug]}.webp" alt="" width="1440" height="1000" decoding="async"></span><span class="segment-card-copy"><strong>${esc(f.label)}</strong><span>${esc(f.description)}</span><span class="card-link">Conhecer recurso ${icon('arrow')}</span></span></a>`;}
function guideCard(f){return `<a class="feature-card compact" href="/recursos/${f.slug}"><span class="feature-icon">${icon(f.icon)}</span><div><h3>${esc(f.label)}</h3><p>${esc(f.description)}</p><span class="card-link">Conhecer recurso ${icon('arrow')}</span></div></a>`;}
function selectGuide(id,updateUrl=false){
  const group=groups.find(g=>g.id===id&&g.id!=='todos')||groups[1],items=features.filter(f=>f.group===group.id);
  $$('[data-guide]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.guide===group.id)));
  $('#guide-results').innerHTML=`<h2>${esc(group.label)}</h2><p>${esc(group.description)}</p><div class="guide-cards">${items.map(guideCard).join('')}</div><div class="guide-next">${contactButton('Fale com a equipe sobre esta necessidade')}</div>`;
  if(updateUrl){const url=new URL(location.href);url.searchParams.delete('modulo');url.searchParams.set('necessidade',group.id);history.replaceState(null,'',url);}
}
if($('#guide-results')){
  const params=new URLSearchParams(location.search),feature=features.find(f=>f.slug===params.get('modulo'));
  selectGuide(params.get('necessidade')||feature?.group);
  $$('[data-guide]').forEach(button=>button.addEventListener('click',()=>selectGuide(button.dataset.guide,true)));
}

// Tudo que depende da rolagem passa por um único quadro de animação.
const scrollTasks=[()=>$('.site-header').classList.toggle('is-scrolled',scrollY>12)];
let scrollFrame;
const runScrollTasks=()=>{scrollTasks.forEach(task=>task());scrollFrame=undefined;};
const requestScrollTasks=()=>{if(!scrollFrame)scrollFrame=requestAnimationFrame(runScrollTasks);};
addEventListener('scroll',requestScrollTasks,{passive:true});
addEventListener('resize',requestScrollTasks);

// Capa em slides: troca automática pausável, gesto no toque e campanha como primeiro slide.
function initHeroSlider(){
  const root=$('[data-hero-slider]');
  if(!root)return;
  const track=$('[data-hero-track]',root),dots=$('[data-hero-dots]',root),toggle=$('[data-hero-toggle]',root);
  let slides=[],current=null,timer,paused=reduceMotion.matches,holding=false,touchStart=0;
  const render=()=>{
    slides.forEach(slide=>{
      const active=slide===current;
      slide.classList.toggle('is-active',active);
      slide.inert=!active;
    });
    track.style.transform=`translateX(${slides.indexOf(current)*-100}%)`;
    $$('button',dots).forEach((dot,index)=>dot.setAttribute('aria-current',String(slides[index]===current)));
  };
  const go=index=>{current=slides[(index+slides.length)%slides.length];render();};
  const schedule=()=>{
    clearTimeout(timer);
    if(paused||holding||document.hidden||slides.length<2)return;
    timer=setTimeout(()=>{go(slides.indexOf(current)+1);schedule();},7000);
  };
  const refresh=()=>{
    const previous=slides;
    slides=$$('[data-hero-slide]',root).filter(slide=>!slide.hidden);
    const campaign=slides.find(slide=>slide.hasAttribute('data-bn-promotion'));
    // Sem animação ao mudar o conjunto de slides: a capa inicial não desliza sozinha.
    track.style.transition='none';
    if(!slides.includes(current)||(campaign&&!previous.includes(campaign)))current=campaign||slides[0];
    dots.innerHTML=slides.map((slide,index)=>`<button type="button" aria-label="Mostrar destaque ${index+1} de ${slides.length}"><span></span></button>`).join('');
    $$('button',dots).forEach((dot,index)=>dot.addEventListener('click',()=>{go(index);schedule();}));
    dots.hidden=slides.length<2;toggle.hidden=slides.length<2;
    render();
    track.getBoundingClientRect();track.style.transition='';
    schedule();
  };
  const paint=()=>{
    toggle.setAttribute('aria-pressed',String(paused));
    toggle.setAttribute('aria-label',paused?'Retomar troca automática':'Pausar troca automática');
    toggle.innerHTML=icon(paused?'play':'pause');
  };
  toggle.addEventListener('click',()=>{paused=!paused;paint();schedule();});
  for(const [name,value] of [['mouseenter',true],['mouseleave',false],['focusin',true],['focusout',false]])root.addEventListener(name,()=>{holding=value;schedule();});
  document.addEventListener('visibilitychange',schedule);
  track.addEventListener('touchstart',event=>{touchStart=event.changedTouches[0].clientX;},{passive:true});
  track.addEventListener('touchend',event=>{
    const distance=event.changedTouches[0].clientX-touchStart;
    if(Math.abs(distance)>48){go(slides.indexOf(current)+(distance<0?1:-1));schedule();}
  },{passive:true});
  window.addEventListener('black-november-changed',refresh);
  paint();refresh();
}
initHeroSlider();

// Etapas fixas e camadas só acompanham a rolagem onde há altura e movimento disponíveis.
const pinMedia=matchMedia('(min-width:992px) and (min-height:700px) and (prefers-reduced-motion:no-preference)');
const scrollProgress=element=>{
  const box=element.getBoundingClientRect(),range=box.height-innerHeight;
  return range>0?Math.min(1,Math.max(0,-box.top/range)):0;
};
for(const section of $$('[data-pin]')){
  const blocks=$$('[data-pin-block]',section);
  scrollTasks.push(()=>{
    const index=pinMedia.matches?Math.min(blocks.length-1,Math.floor(scrollProgress(section)*blocks.length)):-1;
    blocks.forEach((block,position)=>block.classList.toggle('is-active',position===index));
  });
  // Quem navega pelo teclado leva a rolagem até o bloco que recebeu o foco.
  blocks.forEach((block,position)=>block.addEventListener('focusin',()=>{
    if(!pinMedia.matches)return;
    const box=section.getBoundingClientRect();
    scrollTo({top:scrollY+box.top+(box.height-innerHeight)*(position+.5)/blocks.length,behavior:'instant'});
  }));
}
for(const section of $$('[data-layers]')){
  const words=$$('[data-words]',section).flatMap(element=>{
    element.innerHTML=element.textContent.trim().split(/\s+/).map(word=>`<span class="word">${esc(word)}</span>`).join(' ');
    return $$('.word',element);
  });
  scrollTasks.push(()=>{
    const progress=pinMedia.matches?scrollProgress(section):.75;
    const lit=Math.ceil(Math.min(1,progress/.7)*words.length);
    section.style.setProperty('--layers-progress',progress.toFixed(3));
    words.forEach((word,index)=>word.classList.toggle('is-lit',index<lit));
  });
}
pinMedia.addEventListener('change',requestScrollTasks);
runScrollTasks();

// Linhas de cartões viram faixas horizontais no celular; só então precisam receber foco.
const snapMedia=matchMedia('(max-width:767px)');
const syncSnapRows=()=>$$('[data-snap]').forEach(row=>{if(snapMedia.matches)row.tabIndex=0;else row.removeAttribute('tabindex');});
snapMedia.addEventListener('change',syncSnapRows);syncSnapRows();

if('IntersectionObserver'in window&&!reduceMotion.matches){
  const animations=new Set();
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.isIntersecting){
      const animation=entry.target.animate([{opacity:0,transform:'translateY(40px)'},{opacity:1,transform:'none'}],{duration:600,easing:'ease'});
      animations.add(animation);animation.finished.finally(()=>animations.delete(animation)).catch(()=>{});
      observer.unobserve(entry.target);
    }
  },{threshold:.08});
  $$('[data-reveal]').forEach(element=>{if(element.getBoundingClientRect().top>=innerHeight)observer.observe(element);});
  reduceMotion.addEventListener('change',event=>{if(event.matches){observer.disconnect();animations.forEach(animation=>animation.cancel());}},{once:true});
}

// Keep the section index aligned with the sticky header at every breakpoint.
const sectionLinks=$$('.section-nav nav a');
if(sectionLinks.length){
  const sections=sectionLinks.map(link=>({link,section:document.getElementById(decodeURIComponent(link.hash.slice(1)))})).filter(item=>item.section);
  let sectionFrame;
  function updateSectionIndex(){
    const offset=$('.site-header').getBoundingClientRect().height+$('.section-nav').getBoundingClientRect().height+36;
    let active=sections[0];
    for(const item of sections)if(item.section.getBoundingClientRect().top<=offset)active=item;
    for(const item of sections){if(item===active)item.link.setAttribute('aria-current','location');else item.link.removeAttribute('aria-current');}
    sectionFrame=undefined;
  }
  addEventListener('scroll',()=>{if(!sectionFrame)sectionFrame=requestAnimationFrame(updateSectionIndex);},{passive:true});
  addEventListener('resize',updateSectionIndex);updateSectionIndex();
}



// Reserva no fim da página o espaço da barra de contato fixa em telas menores.
const mobileBar=$('.mobile-cta-bar');
const updateContactPosition=()=>document.documentElement.style.setProperty('--mobile-bar-h',`${mobileBar.offsetHeight}px`);
addEventListener('resize',updateContactPosition);
updateContactPosition();
