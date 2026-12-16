(()=>{const root=document.querySelector('[data-pricing]');if(!root)return;
const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const cents=v=>Math.round(Number(v)*100);
let catalog=null;
function promoYearly(p){const y=p.prices&&p.prices.YEARLY;if(!y)return null;let v=cents(y.value);if(y.promoValue&&(!y.promoEndsAt||Date.parse(y.promoEndsAt)>Date.now())){const pv=cents(y.promoValue);if(pv>=0&&pv<v)v=pv}return v}
function savingFor(code){if(!catalog)return 0;const p=catalog.plans.find(x=>x.code===code);if(!p||!p.prices.MONTHLY)return 0;const y=promoYearly(p);if(y==null)return 0;return Math.max(0,cents(p.prices.MONTHLY.value)*12-y)}
let busy=false;
function apply(){if(busy)return;busy=true;try{
const yearly=root.querySelector('[data-cycle-toggle="YEARLY"]')?.getAttribute('aria-pressed')==='true';let best=0;
root.querySelectorAll('.plan-grid .plan-card').forEach(card=>{const code=card.querySelector('[data-f=signup]')?.dataset.plan;const price=card.querySelector('.plan-price');if(!price)return;let b=price.querySelector('.plan-save');if(!b){b=document.createElement('span');b.className='plan-save';price.append(b)}
const s=savingFor(code);const m=catalog&&catalog.plans.find(x=>x.code===code);const pct=s&&m?Math.floor(s*100/(cents(m.prices.MONTHLY.value)*12)):0;if(pct>best)best=pct;
const txt=s>0?(yearly?'Economize '+brl.format(s/100)+'/ano':'No anual, economize '+brl.format(s/100)+'/ano'):'';if(b.textContent!==txt)b.textContent=txt;b.hidden=!s});
const btn=root.querySelector('[data-cycle-toggle="YEARLY"]');if(btn){let c=btn.querySelector('.cycle-save');if(best>0){if(!c){c=document.createElement('span');c.className='cycle-save';btn.append(c)}const t='-'+best+'%';if(c.textContent!==t)c.textContent=t}else if(c)c.remove()}
}finally{busy=false}}
new MutationObserver(()=>apply()).observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['aria-pressed']});
fetch((window.__ORVYA_API__||'/api/orvya.php')+'?action=catalog',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(j=>{if(j&&j.plans&&j.plans.length){catalog=j;apply()}}).catch(()=>{});
apply()})();
