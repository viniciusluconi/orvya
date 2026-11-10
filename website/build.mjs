import {mkdir,writeFile,cp,readFile,rm,readdir} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {pages} from './src/pages.mjs';
import {features,groups,planFeatures} from './src/data.mjs';
import {header,footer,button,symbols,iconDefinitions,esc,appOrigin,featureScreens,compactHero} from './src/components.mjs';
import {createRequire} from 'node:module';
import {dirname} from 'node:path';
const root=import.meta.dirname,out=resolve(root,'dist');
await rm(out,{recursive:true,force:true});
await mkdir(out,{recursive:true});
await cp(resolve(root,'public'),out,{recursive:true});
await cp(resolve(root,'../../packages/ui/promotions/black-november.css'),resolve(out,'black-november.css'));
await writeFile(resolve(out,'black-november.js'),(await readFile(resolve(root,'../../packages/ui/promotions/black-november.mjs'),'utf8')).replace('../../shared/src/planPricingRuntime.js','./plan-pricing.js'));
await cp(resolve(root,'../../packages/shared/src/planPricingRuntime.js'),resolve(out,'plan-pricing.js'));
for (const [source, target] of [['browser.mjs','acquisition.js'],['consent.css','acquisition.css'],['pixel.html','acquisition-pixel.html'],['pixel.js','acquisition-pixel.js']]) await cp(resolve(root,'../../packages/ui/acquisition',source),resolve(out,target));
// Font Awesome 3.2.1, servido localmente com a documentação de licença do pacote.
const faRoot=dirname(createRequire(import.meta.url).resolve('font-awesome/package.json'));
const faFont=resolve(faRoot,'font/fontawesome-webfont.woff');
const faOut=resolve(out,'vendor/fontawesome/3.2.1');
await mkdir(faOut,{recursive:true});
await cp(faFont,resolve(faOut,'fontawesome-webfont.woff'));
await cp(resolve(faRoot,'README.md'),resolve(faOut,'README.md'));
const versionHash=createHash('sha256');
for(const file of ['styles.css','help.css','app.js','help.js','support.js','icons.css','orvya-tokens.css','orvya-identity.css','assets/dm-sans-latin-wght-normal.woff2','assets/dm-sans-latin-wght-italic.woff2'])versionHash.update(await readFile(resolve(root,'public',file)));
versionHash.update(await readFile(faFont));
versionHash.update(await readFile(resolve(out,'black-november.css')));
versionHash.update(await readFile(resolve(out,'black-november.js')));
for(const file of ['plan-pricing.js','acquisition.js','acquisition.css','acquisition-pixel.html','acquisition-pixel.js'])versionHash.update(await readFile(resolve(out,file)));
versionHash.update(JSON.stringify(iconDefinitions));
const version=versionHash.digest('hex').slice(0,12);
const origin=process.env.SITE_ORIGIN?new URL(process.env.SITE_ORIGIN).origin:null;
const searchIndex=pages.filter(p=>!p.noindex&&p.path!=='/acessar').map(p=>({path:p.path,title:p.title,description:p.description,keywords:p.keywords||features.find(f=>p.path==='/recursos/'+f.slug)?.keywords||''}));
await writeFile(resolve(out,'search-index.json'),JSON.stringify(searchIndex));
await writeFile(resolve(out,'site-data.js'),`export const symbols=${JSON.stringify(symbols)};\nexport const iconDefinitions=${JSON.stringify(iconDefinitions)};\nexport const features=${JSON.stringify(features)};\nexport const groups=${JSON.stringify(groups)};\nexport const planFeatures=${JSON.stringify(planFeatures)};\nexport const appOrigin=${JSON.stringify(appOrigin)};\nexport const featureScreens=${JSON.stringify(featureScreens)};\n`);
function document(page,body){
 const defaultTitle=page.title+' | Orvya',title=defaultTitle,canonical=origin?new URL(page.path,origin).href:null;
 return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title data-bn-default-title="${esc(defaultTitle)}">${esc(title)}</title><meta name="description" content="${esc(page.description)}"><meta name="site-version" content="${version}"><meta name="theme-color" content="#002336"><meta name="color-scheme" content="light">${origin&&!page.noindex?`<link rel="canonical" href="${canonical}"><meta property="og:url" content="${canonical}">`:'<meta name="robots" content="noindex,nofollow">'}<meta property="og:type" content="website"><meta property="og:locale" content="pt_BR"><meta property="og:site_name" content="Orvya"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(page.description)}"><meta name="twitter:card" content="summary_large_image">${origin?`<meta property="og:image" content="${origin}/assets/mockups/area-de-trabalho.webp"><meta property="og:image:alt" content="Área de trabalho do Orvya com dados de demonstração">`:''}<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="preload" href="/assets/dm-sans-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/vendor/fontawesome/3.2.1/fontawesome-webfont.woff" as="font" type="font/woff" crossorigin><link rel="stylesheet" href="/orvya-tokens.css?v=${version}"><link rel="stylesheet" href="/icons.css?v=${version}">${page.path.startsWith('/ajuda')?`<link rel="stylesheet" href="/help.css?v=${version}">`:''}<link rel="stylesheet" href="/acquisition.css"><link rel="stylesheet" href="/styles.css?v=${version}"><link rel="stylesheet" href="/black-november.css?v=${version}"><script type="module" src="/app.js?v=${version}"></script>${page.path.startsWith('/ajuda')?`<script type="module" src="/help.js?v=${version}"></script>`:''}${origin&&page.path==='/'?`<script type="application/ld+json">${JSON.stringify({'@context':'https://schema.org','@type':'WebSite',name:'Orvya',url:origin,inLanguage:'pt-BR',description:page.description}).replaceAll('<','\\u003c')}</script>`:''}</head><body id="top"${page.path==='/'?' class="page-home"':page.path==='/planos'?' class="page-pricing"':page.path==='/seguranca'?' class="page-security"':''}>${header(page.path)}<main id="conteudo" tabindex="-1">${body}</main>${footer()}</body></html>`;
}
for(const page of pages){const dir=resolve(out,'.'+page.path);await mkdir(dir,{recursive:true});await writeFile(resolve(dir,'index.html'),document(page,page.render()));}
await writeFile(resolve(out,'404.html'),document({path:'/404',noindex:true,title:'Página não encontrada',description:'Encontre os recursos e informações do Orvya.'},compactHero('PÁGINA NÃO ENCONTRADA','Vamos encontrar<br>o próximo caminho.','Explore os recursos do Orvya ou retorne à página inicial.',`<div class="button-row">${button('Voltar ao início','/')}${button('Conhecer recursos','/plataforma','outline-light')}</div>`)));
// Favicon: símbolo do logotipo (anel e ponto do "o").
await cp(resolve(root,'public/assets/orvya-symbol.svg'),resolve(out,'assets/favicon.svg'));
await writeFile(resolve(out,'routes.json'),JSON.stringify(pages.map(({path,title,description})=>({path,title,description})),null,2));
await writeFile(resolve(out,'robots.txt'),origin?`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`:'User-agent: *\nDisallow: /\n');
if(origin)await writeFile(resolve(out,'sitemap.xml'),`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.filter(p=>!p.noindex&&p.path!=='/acessar').map(p=>`<url><loc>${origin}${p.path}</loc></url>`).join('')}</urlset>`);
async function compress(directory){for(const entry of await readdir(directory,{withFileTypes:true})){const path=resolve(directory,entry.name);if(entry.isDirectory())await compress(path);else if(/\.(html|css|js|json|svg|xml|txt)$/.test(path))await writeFile(path+'.gz',gzipSync(await readFile(path),{level:9}));}}
await compress(out);
console.log(`Orvya: ${pages.length} páginas · estilos unificados · versão ${version}`);
