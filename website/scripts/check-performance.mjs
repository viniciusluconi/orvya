import{readFile,writeFile}from'node:fs/promises';
import{resolve}from'node:path';
import{createHash}from'node:crypto';
const root=resolve(import.meta.dirname,'..');
const origin=process.env.BASE_URL||'http://127.0.0.1:4173';
const results=[];
for(const path of ['/styles.css?v=performance-check','/app.js?v=performance-check','/site-data.js','/vendor/fontawesome/3.2.1/fontawesome-webfont.woff']){
  const response=await fetch(origin+path,{headers:{'Accept-Encoding':'gzip'}});
  const decoded=Buffer.from(await response.arrayBuffer());
  const original=await readFile(resolve(root,'dist','.'+path.split('?')[0]));
  const revalidation=await fetch(origin+path,{headers:{'Accept-Encoding':'gzip','If-None-Match':response.headers.get('etag')}});
  results.push({path,status:response.status,encoding:response.headers.get('content-encoding'),transferBytes:Number(response.headers.get('content-length')),decodedBytes:decoded.length,cache:response.headers.get('cache-control'),conditionalStatus:revalidation.status,contentMatches:createHash('sha256').update(decoded).digest('hex')===createHash('sha256').update(original).digest('hex')});
}
const notFound=await fetch(origin+'/pagina-inexistente');
const invalidMethod=await fetch(origin+'/',{method:'POST'});
const report={date:new Date().toISOString().slice(0,10),assets:results,notFound:notFound.status,invalidMethod:invalidMethod.status};
await writeFile(resolve(root,'verificacao-performance.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
if(results.some(r=>r.status!==200||r.conditionalStatus!==304||!r.contentMatches)||notFound.status!==404||![403,405].includes(invalidMethod.status))process.exitCode=1;
