import {readFile,writeFile,stat}from'node:fs/promises';
import{resolve}from'node:path';
const base=resolve(import.meta.dirname,'..');
const origin=process.env.BASE_URL||'http://127.0.0.1:4173';
const routes=JSON.parse(await readFile(resolve(base,'dist/routes.json'),'utf8'));
const targets=new Set(['/site-data.js','/search-index.json','/support.js','/robots.txt','/vendor/fontawesome/3.2.1/fontawesome-webfont.woff']);
const problems=[];
const titles=new Set();
for(const route of routes){
  const html=await readFile(resolve(base,'dist','.'+route.path,'index.html'),'utf8');
  // A capa temporária começa oculta; o navegador garante uma única h1 visível.
  const baseHtml=html.replace(/<section class="bn bn-hero"[^>]*hidden[\s\S]*?<\/section>/,'');
  if((baseHtml.match(/<h1[\s>]/g)||[]).length!==1)problems.push(route.path+': h1');
  const title=html.match(/<title[^>]*>(.*?)<\/title>/)?.[1];
  // O HTML inicial mantém o título da página; a campanha depende da confirmação do catálogo no navegador.
  const defaultTitle=html.match(/data-bn-default-title="([^"]+)"/)?.[1];
  if(!title||title!==defaultTitle||titles.has(title))problems.push(route.path+': title');
  titles.add(title);
  if(!html.includes('<meta name="description"'))problems.push(route.path+': description');
  if(/href="(?:https:\/\/(?:wa.me|api.whatsapp)|\/whatsapp|tel:)/.test(html))problems.push(route.path+': alternative support channel');
  if(/data-product-preview|product-window|crm-board|task-row|preview-kpis|matter-row|class="concept-art|src="\/assets\/orvya-(?:cases|workflow|growth|security|connected)\.svg/.test(html))problems.push(route.path+': forbidden application representation');
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);if(new Set(ids).size!==ids.length)problems.push(route.path+': duplicate ids');
  for(const match of html.matchAll(/(?:href|src)="([^"]+)"/g)){
    const url=new URL(match[1],'http://127.0.0.1:4173'+route.path);
    if(url.origin==='http://127.0.0.1:4173'){
      targets.add(url.pathname);
      if(url.hash){const targetHtml=await readFile(resolve(base,'dist','.'+url.pathname,'index.html'),'utf8');if(!targetHtml.includes(`id="${decodeURIComponent(url.hash.slice(1))}"`))problems.push(route.path+': broken anchor '+match[1]);}
    }
  }
}
const http=[];
for(const path of targets){const response=await fetch(origin+path,{method:'HEAD',redirect:'manual'});http.push({path,status:response.status});if(response.status!==200)problems.push(path+': HTTP '+response.status);}
const cssFiles=['public/orvya-tokens.css','public/icons.css','public/styles.css','public/help.css','../../packages/ui/promotions/black-november.css','public/orvya-identity.css'];
const sources=await Promise.all(cssFiles.map(file=>readFile(resolve(base,file),'utf8')));
const definitions=new Set([...sources.join('\n').matchAll(/(--[\w-]+)\s*:/g)].map(m=>m[1]));
const unresolved=[...new Set([...sources.join('\n').matchAll(/var\((--[\w-]+)\s*\)/g)].map(m=>m[1]))].filter(name=>!definitions.has(name));
if(unresolved.length)problems.push('unresolved tokens: '+unresolved.join(','));
if(/#[a-f\d]{3,8}\b/i.test(sources[2]))problems.push('literal colors in composition CSS');
const assets={cssBytes:(await stat(resolve(base,'public/styles.css'))).size,scriptBytes:(await stat(resolve(base,'public/app.js'))).size,faFontBytes:(await stat(resolve(base,'dist/vendor/fontawesome/3.2.1/fontawesome-webfont.woff'))).size,dmSansBytes:(await stat(resolve(base,'public/assets/dm-sans-latin-wght-normal.woff2'))).size};
const report={date:new Date().toISOString().slice(0,10),pages:routes.length,checkedTargets:http.length,http,problems,unresolvedTokens:unresolved,assets};
await writeFile(resolve(base,'verificacao-estatica.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({pages:routes.length,targets:http.length,problems,assets}));
if(problems.length)process.exitCode=1;
