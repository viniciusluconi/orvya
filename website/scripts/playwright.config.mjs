import {defineConfig} from '../../../e2e/node_modules/@playwright/test/index.mjs';
const baseURL=process.env.BASE_URL||'http://127.0.0.1:4173';
if(!['localhost','127.0.0.1'].includes(new URL(baseURL).hostname))throw Error('Use a local website.');
export default defineConfig({
 timeout:30000,workers:1,retries:0,reporter:'list',outputDir:'/tmp/orvya-website-tests',
 use:{baseURL,viewport:{width:1366,height:900},locale:'pt-BR',screenshot:'only-on-failure'},
 projects:[
  {name:'website',testDir:'./tests'},
  {name:'navigation',testDir:'../../../e2e/tests',testMatch:'website-experience.spec.ts',use:{reducedMotion:'reduce'}},
  {name:'help',testDir:'../../../e2e/tests',testMatch:'website-help.spec.ts',grep:/imagem amplia pelo teclado|busca trata|leitura e pesquisa/,use:{reducedMotion:'reduce'}},
 ],
});
