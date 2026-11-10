import http from 'node:http';
import https from 'node:https';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'dist'),port=Number(process.env.PORT||4173),host=process.env.HOST||'127.0.0.1';
const types={'.webp':'image/webp','.png':'image/png','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.json':'application/json; charset=utf-8','.txt':'text/plain; charset=utf-8','.xml':'application/xml; charset=utf-8'};
const common={'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'};
// Catálogo público mantido no Super Admin (GET /api/v1/plans), com cache curto; falha de atualização não confirma uma oferta anterior.
const plansSource=process.env.PLANS_API_URL||'',plansTtl=Number(process.env.PLANS_CACHE_SECONDS||60)*1000;
let plansCache=null,plansAt=0,plansPending=null;
async function loadPlans(){
  if(plansCache&&Date.now()-plansAt<plansTtl)return plansCache;
  if(!plansSource)return null;
  plansPending??=fetch(plansSource,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(4000)}).then(async response=>{
    if(!response.ok)throw new Error('HTTP '+response.status);
    const list=await response.json();if(!Array.isArray(list))throw new Error('Resposta inválida');
    plansCache=Buffer.from(JSON.stringify(list));plansAt=Date.now();return plansCache;
  }).catch(error=>{console.error('Planos indisponíveis:',error.message);return null;}).finally(()=>{plansPending=null;});
  return plansPending;
}
// Só em desenvolvimento: em produção o nginx leva este caminho direto à API (infra/nginx/orvya.net.conf).
const acquisitionSource=process.env.ACQUISITION_API_URL||'',acquisitionPrefix='/api/v1/public/acquisition';
function proxyAcquisition(req,res){
  const target=new URL(req.url,acquisitionSource);
  if(!target.pathname.startsWith(acquisitionPrefix)){res.writeHead(404,common).end();return;}
  // Depois de iniciada a resposta, só resta cortar a conexão: o navegador trata a resposta como interrompida.
  const fail=()=>{if(res.headersSent){res.destroy();return;}res.writeHead(502,{...common,'Content-Type':'application/json; charset=utf-8'});res.end('{"error":{"code":"UPSTREAM_ERROR","message":"Serviço indisponível."}}');};
  const upstream=(target.protocol==='https:'?https:http).request(target,{method:req.method,headers:{...req.headers,host:target.host}},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);reply.on('error',fail);});
  upstream.setTimeout(90_000,()=>upstream.destroy(new Error('Tempo limite do serviço.')));
  upstream.on('error',fail);
  res.on('close',()=>upstream.destroy());
  req.pipe(upstream);
}
http.createServer(async(req,res)=>{
  if(acquisitionSource&&req.url.startsWith(acquisitionPrefix)){proxyAcquisition(req,res);return;}
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{...common,Allow:'GET, HEAD'}).end();return;}
  try{
    const url=new URL(req.url,'http://localhost');
    if(/^\/whatsapp\/?$/.test(url.pathname)){
      res.writeHead(308,{...common,Location:'/contato','Cache-Control':'public, max-age=3600'}).end();return;
    }
    if(url.pathname.length>1&&url.pathname.endsWith('/')){
      res.writeHead(308,{...common,Location:url.pathname.replace(/\/+$/,'')+url.search}).end();return;
    }
    if(url.pathname==='/planos.json'){
      const data=await loadPlans();
      if(!data){res.writeHead(503,{...common,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(req.method==='HEAD'?undefined:'{"message":"Planos indisponíveis."}');return;}
      res.writeHead(200,{...common,'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=60','Content-Length':data.length});res.end(req.method==='HEAD'?undefined:data);return;
    }
    const path=resolve(root,'.'+decodeURIComponent(url.pathname));
    if(path!==root&&!path.startsWith(root+sep)){res.writeHead(403,common).end();return;}
    let file=path;
    try{if((await stat(file)).isDirectory())file=resolve(file,'index.html');}catch{file=resolve(path,'index.html');}
    const original=await readFile(file);let data=original,gzipped=false;
    if(/\bgzip\b/.test(req.headers['accept-encoding']||''))try{data=await readFile(file+'.gz');gzipped=true;}catch{}
    const etag='"'+createHash('sha256').update(data).digest('hex').slice(0,24)+'"';
    const headers={...common,'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':extname(file)==='.html'?'no-store':url.pathname.startsWith('/vendor/fontawesome/')?'public, max-age=31536000, immutable':url.searchParams.has('v')?'public, max-age=31536000, immutable':'public, max-age=0, must-revalidate',ETag:etag,Vary:'Accept-Encoding'};
    if(gzipped)headers['Content-Encoding']='gzip';
    if(req.headers['if-none-match']===etag){res.writeHead(304,headers).end();return;}
    res.writeHead(200,{...headers,'Content-Length':data.length});res.end(req.method==='HEAD'?undefined:data);
  }catch{res.writeHead(404,{...common,'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:await readFile(resolve(root,'404.html')).catch(()=> 'Página não encontrada'));}
}).listen(port,host,()=>console.log(`Orvya — Servidor: http://${host}:${port}`));
