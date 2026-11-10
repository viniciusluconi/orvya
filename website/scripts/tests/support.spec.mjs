import {test,expect} from '../../../../e2e/node_modules/@playwright/test/index.mjs';
test.beforeEach(async({page})=>{
 await page.route('**/planos.json',r=>r.fulfill({json:[]}));
 await page.addInitScript(()=>localStorage.setItem('orvya.website.privacy.v1',JSON.stringify({version:1,acknowledgedAt:Date.now()})));
});
test('contato por e-mail: botões levam a /contato e a página oferece o endereço do suporte',async({page})=>{
 await page.goto('/ajuda/criar-tarefa');
 await page.locator('.help-context-action a[href="/contato"]').click();
 await expect(page).toHaveURL(/\/contato$/);
 await expect(page.locator('.contact-card a[href="mailto:suporte@orvya.net"]').first()).toBeVisible();
 await expect(page.locator('a[href*="wa.me"],a[href^="/whatsapp"],a[href^="tel:"]')).toHaveCount(0);
});
test('busca geral carrega sob demanda, encontra etapas e preserva o título',async({page})=>{
 let searches=0;page.on('request',r=>{if(r.url().includes('/search-index.json'))searches++;});
 await page.goto('/contato');
 expect(searches).toBe(0);
 await page.getByRole('button',{name:'Pesquisar no site',exact:true}).first().click();
 await page.locator('#site-query').fill('faturas');
 await expect(page.locator('.search-result').first()).toBeVisible();
 expect(searches).toBe(1);
 await expect(page).toHaveTitle(/Fale conosco/);
});
test('URLs antigas e barras finais preservam navegação; 404 não é indexável',async({request})=>{
 const legacy=await request.get('/whatsapp?plano=Essencial',{maxRedirects:0});
 expect(legacy.status()).toBe(308);expect(legacy.headers().location).toBe('/contato');
 const trailing=await request.get('/ajuda/?q=fatura',{maxRedirects:0});
 expect(trailing.status()).toBe(308);expect(trailing.headers().location).toBe('/ajuda?q=fatura');
 const missing=await request.get('/pagina-inexistente');expect(missing.status()).toBe(404);
 expect(await missing.text()).toContain('noindex,nofollow');
});
test('central ampliada: pesquisa por passos, categorias e artigos sem imagens inventadas',async({page})=>{
 await page.goto('/ajuda?q=aplicar%20filtros');
 await expect(page.locator('[data-help-result]:visible').filter({hasText:'Gerar relatórios'})).toBeVisible();
 await page.locator('#help-clear').click();
 await expect(page.locator('.help-category')).toHaveCount(9);
 await page.goto('/ajuda/consultar-faturas');
 await expect(page.locator('.help-stage')).toHaveCount(2);
 await expect(page.locator('.help-screenshot')).toHaveCount(0);
 await expect(page.locator('.help-related a')).toHaveCount(3);
});
