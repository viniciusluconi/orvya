// Local QA only: plans requests are intercepted; no production data.
import {chromium} from '../../../e2e/node_modules/@playwright/test/index.mjs';
import AxeBuilder from '../../../e2e/node_modules/@axe-core/playwright/dist/index.mjs';
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const base=process.env.BASE_URL||'http://127.0.0.1:4173';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('Use a local website.');
const routes=await (await fetch(base+'/routes.json')).json();
const browser=await chromium.launch({headless:true});
const issues=[],checks=[];
try{
 const context=await browser.newContext();
 const page=await context.newPage();
 await page.route('**/planos.json',r=>r.fulfill({json:[]}));
 await page.addInitScript(()=>localStorage.setItem('orvya.website.privacy.v1',JSON.stringify({version:1,acknowledgedAt:Date.now()})));
 page.on('pageerror',e=>issues.push({page:page.url(),error:e.message}));
 for(const width of [360,768,1440]){
  await page.setViewportSize({width,height:900});
  for(const route of routes){
   await page.goto(base+route.path);
   const result=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,brokenImages:[...document.images].filter(i=>i.complete&&i.naturalWidth===0&&i.src).map(i=>i.src),h1:[...document.querySelectorAll('h1')].filter(e=>e.checkVisibility()).length,alternative:document.querySelectorAll('a[href*="wa.me"],a[href^="/whatsapp"],a[href^="tel:"]').length}));
   if(result.overflow||result.brokenImages.length||result.h1!==1||result.alternative)issues.push({path:route.path,width,...result});
   checks.push({path:route.path,width});
  }
 }
 // Avoid sampling temporary fade-in colors while axe walks off-screen sections.
 await page.emulateMedia({reducedMotion:'reduce'});
 for(const path of ['/','/contato','/planos','/ajuda','/ajuda/recuperar-acesso','/ajuda/criar-tarefa','/privacidade','/plataforma']){
  await page.goto(base+path);
  const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
  for(const v of result.violations)issues.push({path,id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))});
 }
 // O contato acontece por e-mail, a partir da página /contato.
 await page.goto(base+'/contato');
 assert.ok(await page.locator('.contact-card a[href="mailto:suporte@orvya.net"]').count()>0);
 await page.goto(base+'/ajuda?q=fatura');
 assert.ok(await page.locator('[data-help-result]:visible').count()>0);
 await page.locator('#help-query').fill('nenhumresultadoxyz');
 await page.locator('#help-empty').waitFor({state:'visible'});
 await page.locator('[data-help-reset]').click();
 assert.equal(await page.locator('#help-overview').isVisible(),true);
 await page.goto(base+'/contato');
 await page.screenshot({path:'/tmp/orvya-contato-desktop.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});
 await page.screenshot({path:'/tmp/orvya-contato-mobile.png',fullPage:true});
 console.log(JSON.stringify({checks:checks.length,issues},null,2));
 await writeFile(new URL('../verificacao-browser.json',import.meta.url),JSON.stringify({date:new Date().toISOString(),checks,issues},null,2));
 if(issues.length)process.exitCode=1;
}finally{await browser.close();}
