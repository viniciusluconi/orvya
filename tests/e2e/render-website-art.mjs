// Fundos decorativos do website, gerados por código somente com as cores da identidade Orvya.
// Uso, na raiz do repositório: node e2e/render-website-art.mjs
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const output = resolve(import.meta.dirname, '../apps/website/public/assets/site');
const palette = { ink: '#002336', deep: '#003551', navy: '#00466A', blue: '#005682', royal: '#006599', primary: '#007EBD', sky: '#44A6D4', mist: '#8FCBE6', support: '#12B1D1', pale: '#C4E3F1' };

// Cada ribbon é um feixe de curvas finas somadas em modo aditivo; o anel vem do símbolo do logotipo.
const painter = `
const hex=c=>[parseInt(c.slice(1,3),16),parseInt(c.slice(3,5),16),parseInt(c.slice(5,7),16)];
const mix=(a,b,t)=>a.map((v,i)=>Math.round(v+(b[i]-v)*t));
function ramp(stops,t){const n=stops.length-1,p=Math.min(n-1e-6,Math.max(0,t*n)),i=Math.floor(p);return mix(hex(stops[i]),hex(stops[i+1]),p-i);}
function base(ctx,w,h,from,to,angle=.35){const g=ctx.createLinearGradient(0,0,w*Math.cos(angle)+h*Math.sin(angle),w*Math.sin(angle)+h*Math.cos(angle));g.addColorStop(0,from);g.addColorStop(1,to);ctx.fillStyle=g;ctx.fillRect(0,0,w,h);}
function glow(ctx,x,y,r,color,alpha){const g=ctx.createRadialGradient(x,y,0,x,y,r),[a,b,c]=hex(color);g.addColorStop(0,'rgba('+a+','+b+','+c+','+alpha+')');g.addColorStop(1,'rgba('+a+','+b+','+c+',0)');ctx.save();ctx.globalCompositeOperation='lighter';ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);ctx.restore();}
function ring(ctx,{cx,cy,radius,twist=1,bands=220,width=1,alpha=.05,spread=.42,stops,tilt=0,squash=.9,start=0,sweep=Math.PI*2,seed=0}){
  ctx.save();ctx.globalCompositeOperation='lighter';ctx.lineWidth=width;ctx.translate(cx,cy);ctx.rotate(tilt);
  for(let b=0;b<bands;b++){
    const o=b/(bands-1),rgb=ramp(stops,o);ctx.strokeStyle='rgba('+rgb.join(',')+','+alpha+')';ctx.beginPath();
    for(let s=0;s<=320;s++){
      const t=start+sweep*s/320;
      const wave=Math.sin(t*twist+seed+o*2.4)*spread*(o-.5)*2+Math.sin(t*2+seed*1.7)*.05;
      const r=radius*(1+wave),x=Math.cos(t)*r,y=Math.sin(t)*r*squash;
      s?ctx.lineTo(x,y):ctx.moveTo(x,y);
    }
    ctx.stroke();
  }
  ctx.restore();
}
function streaks(ctx,{w,h,count,stops,angle,alpha}){
  ctx.save();ctx.globalCompositeOperation='lighter';ctx.translate(w/2,h/2);ctx.rotate(angle);
  let seed=7;const rnd=()=>{seed=(seed*16807)%2147483647;return (seed-1)/2147483646;};
  for(let i=0;i<count;i++){
    const y=(rnd()-.5)*h*1.5,len=w*(.35+rnd()*.8),x=(rnd()-.5)*w,thick=rnd()*rnd()*7+.6,rgb=ramp(stops,rnd());
    const g=ctx.createLinearGradient(x,0,x+len,0),c=rgb.join(',');g.addColorStop(0,'rgba('+c+',0)');g.addColorStop(.5,'rgba('+c+','+alpha*(.4+rnd())+')');g.addColorStop(1,'rgba('+c+',0)');
    ctx.fillStyle=g;ctx.fillRect(x,y,len,thick);
  }
  ctx.restore();
}
function vignette(ctx,w,h,color,alpha){const g=ctx.createRadialGradient(w/2,h/2,Math.min(w,h)*.2,w/2,h/2,Math.max(w,h)*.62),[a,b,c]=hex(color);g.addColorStop(0,'rgba('+a+','+b+','+c+','+alpha+')');g.addColorStop(1,'rgba('+a+','+b+','+c+',0)');ctx.fillStyle=g;ctx.fillRect(0,0,w,h);}
`;

const scenes = {
  // Hero da home: anéis nas bordas, centro livre para o texto.
  'hero-rings': { width: 2400, height: 1100, quality: .72, draw: `
    base(ctx,w,h,p.ink,p.deep);
    glow(ctx,w*.08,h*.2,w*.42,p.primary,.55);glow(ctx,w*.95,h*.75,w*.42,p.support,.42);glow(ctx,w*.5,h*1.05,w*.4,p.royal,.5);
    ring(ctx,{cx:w*1.0,cy:h*.42,radius:h*.62,twist:3,stops:[p.royal,p.support,p.mist,p.pale],seed:.4,tilt:.5,alpha:.075});
    ring(ctx,{cx:w*-.02,cy:h*.62,radius:h*.58,twist:2,stops:[p.pale,p.sky,p.primary,p.royal],seed:2.1,tilt:-.6,alpha:.075});
    ring(ctx,{cx:w*.97,cy:h*.5,radius:h*.34,twist:4,bands:120,stops:[p.primary,p.support],seed:1.2,tilt:1,alpha:.06});
    vignette(ctx,w,h,p.ink,.82);` },
  // Heros internos: anel à direita, atrás da imagem do produto.
  'page-rings': { width: 2400, height: 900, quality: .72, draw: `
    base(ctx,w,h,p.ink,p.deep,.1);
    glow(ctx,w*.88,h*.4,w*.42,p.primary,.62);glow(ctx,w*.1,h*1.1,w*.34,p.royal,.5);
    ring(ctx,{cx:w*.82,cy:h*.5,radius:h*.56,twist:3,stops:[p.royal,p.support,p.mist,p.pale],seed:.9,tilt:.4,alpha:.07});
    ring(ctx,{cx:w*.82,cy:h*.5,radius:h*.9,twist:2,bands:150,stops:[p.primary,p.sky],seed:2.6,tilt:-.3,alpha:.04});` },
  // Faixas escuras: feixes diagonais de luz.
  'band-lights': { width: 2200, height: 1000, quality: .7, draw: `
    base(ctx,w,h,p.ink,p.navy,.5);
    glow(ctx,w*.2,h*.1,w*.4,p.royal,.6);glow(ctx,w*.9,h*.9,w*.4,p.support,.26);
    streaks(ctx,{w,h,count:300,stops:[p.primary,p.support,p.mist,p.pale],angle:-.5,alpha:.2});
    vignette(ctx,w,h,p.ink,.5);` },
  // Seção de etapas fixas: dois anéis largos sobre gradiente.
  'steps-rings': { width: 2200, height: 1200, quality: .7, draw: `
    base(ctx,w,h,p.deep,p.navy,.9);
    glow(ctx,w*.16,h*.82,w*.42,p.primary,.7);glow(ctx,w*.86,h*.12,w*.4,p.royal,.6);
    ring(ctx,{cx:w*.3,cy:h*.56,radius:h*.42,twist:3,stops:[p.royal,p.sky,p.pale],seed:1.4,tilt:.2,alpha:.05});
    ring(ctx,{cx:w*.62,cy:h*.5,radius:h*.34,twist:2,bands:150,stops:[p.primary,p.support,p.mist],seed:3,tilt:-.4,alpha:.04});
    vignette(ctx,w,h,p.deep,.35);` },
  // Azulejo iridescente dos cards que viram.
  tile: { width: 560, height: 560, quality: .7, draw: `
    base(ctx,w,h,p.blue,p.ink,.8);
    glow(ctx,w*.12,h*.1,w*.7,p.support,.7);glow(ctx,w*.95,h*.2,w*.6,p.primary,.8);glow(ctx,w*.7,h*1,w*.8,p.sky,.5);
    streaks(ctx,{w,h,count:60,stops:[p.mist,p.pale,p.support],angle:-.8,alpha:.3});` },
  // Anel recortado da camada central, com transparência.
  'ring-cutout': { width: 900, height: 900, quality: .78, transparent: true, draw: `
    ring(ctx,{cx:w/2,cy:h/2,radius:w*.3,twist:3,bands:260,stops:[p.royal,p.support,p.mist,p.pale,p.primary],seed:.7,alpha:.11,squash:1,spread:.3});` },
};

await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<!doctype html><title>Arte</title>');
for (const [name, scene] of Object.entries(scenes)) {
  const data = await page.evaluate(({ scene, painter, palette }) => {
    const canvas = document.createElement('canvas');
    canvas.width = scene.width; canvas.height = scene.height;
    const render = new Function('ctx', 'w', 'h', 'p', painter + scene.draw);
    render(canvas.getContext('2d'), scene.width, scene.height, palette);
    return canvas.toDataURL('image/webp', scene.quality);
  }, { scene, painter, palette });
  const bytes = Buffer.from(data.split(',')[1], 'base64');
  await writeFile(resolve(output, `${name}.webp`), bytes);
  console.log(`${name}.webp ${scene.width}x${scene.height} ${Math.round(bytes.length / 1024)} KB`);
}
await browser.close();
