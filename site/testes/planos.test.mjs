import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrir, estilo, ler, moduloDoTema, TEMA } from './apoio.mjs';

const DO_SERVIDOR = 'Experimente o plano Escritório por 14 dias, sem cartão. Texto escrito na página.';
const CARTAO = `<article class="plan-card"><h2 data-f="name"></h2>${[
  'badge', 'audience', 'offer', 'discount', 'previous', 'regular', 'price', 'total', 'benefit', 'users', 'users-label',
  'monitored', 'names', 'names-label',
].map((f) => `<span data-f="${f}"></span>`).join('')}<a data-f="signup"></a><a data-f="checkout"></a></article>`;
const CORPO = `<section class="pricing" data-pricing=""><script data-commercial-schema="" type="application/json">{}</script>
<aside data-offer-banner="" hidden=""><strong data-offer-title=""></strong><p data-offer-terms=""></p></aside>
<p data-trial="">${DO_SERVIDOR}</p><button data-cycle-toggle="YEARLY"></button><button data-cycle-toggle="MONTHLY"></button>
<div class="plan-grid"></div><template data-plan-template="">${CARTAO}</template><p class="pricing-source" data-pricing-state=""></p>
<table><thead><tr><th>Recurso</th></tr></thead><tbody>${'<tr><th></th></tr>'.repeat(11)}</tbody></table><p class="pricing-source">A contratação aceita Pix, boleto e cartão.</p></section>`;

const respiro = () => new Promise((r) => setTimeout(r, 20));

async function planos(catalogo) {
  const p = abrir('https://orvya.net/planos/', { corpo: CORPO });
  p.window.performance.now = () => 1000;
  p.window.IntersectionObserver = class {
    constructor(f) { this.f = f; }
    observe() { this.f([{ isIntersecting: true }]); }
    disconnect() {}
  };
  p.window.AbortSignal.timeout = () => undefined;
  let responder;
  p.window.fetch = () => new Promise((r) => (responder = r));
  p.rodar(moduloDoTema('Pricing'));
  const teste = () => p.document.querySelector('[data-trial]').textContent;
  const antes = teste();
  responder(catalogo ? { ok: true, json: async () => catalogo } : { ok: false });
  await respiro();
  const depois = teste();
  const cartoes = p.document.querySelectorAll('.plan-card').length;
  p.window.close();
  return { antes, depois, cartoes };
}

test('a página de planos não troca o prazo do teste enquanto o catálogo não chega', async () => {
  const { antes, depois, cartoes } = await planos(null);
  assert.equal(antes, DO_SERVIDOR);
  assert.equal(depois, DO_SERVIDOR, 'sem catálogo, vale o texto da página');
  assert.equal(cartoes, 4);
});

test('o prazo do teste vem do catálogo quando ele responde', async () => {
  const plano = {
    code: 'PROFISSIONAL', name: 'Escritório', maxUsers: 3, monitoredLawsuits: 400, publicationNames: 2, features: {},
    prices: { MONTHLY: { value: '219.00' }, YEARLY: { value: '2628.00' } },
  };
  const { depois, cartoes } = await planos({
    plans: [plano],
    offer: { trialEnabled: true, signupEnabled: true, trialDays: 21, trialPlanCode: 'PROFISSIONAL' },
    validForMs: 60000,
  });
  assert.match(depois, /plano Escritório por 21 dias, sem cartão/);
  assert.equal(cartoes, 1);
});

const PRECOS = { ESSENCIAL: ['Autônomo', 119, 1142.4], PROFISSIONAL: ['Escritório', 219, 2102.4], BUSINESS: ['Banca', 389, 3734.4], ENTERPRISE: ['Corporativo', 699, 6710.4] };
const catalogo = (validForMs = 60000, fimDaOferta = null) => ({
  plans: Object.entries(PRECOS).map(([code, [name, mes, ano]]) => ({
    code, name, maxUsers: 1, monitoredLawsuits: 150, publicationNames: 1, features: {},
    prices: { MONTHLY: { value: mes.toFixed(2) }, YEARLY: { value: (mes * 12).toFixed(2), promoValue: ano.toFixed(2), promoEndsAt: fimDaOferta } },
  })),
  offer: { trialEnabled: true, signupEnabled: true, trialDays: 14, trialPlanCode: 'PROFISSIONAL' },
  validForMs,
});

/** Página de planos com o módulo e o selo de economia do tema; `responder` atende a próxima busca do catálogo. */
async function abrirPlanos() {
  const p = abrir('https://orvya.net/planos/', { corpo: CORPO.replace('data-f="price"></span>', 'data-f="price"></span><div class="plan-price"></div>') });
  p.window.IntersectionObserver = class {
    constructor(f) { this.f = f; }
    observe() { this.f([{ isIntersecting: true }]); }
    disconnect() {}
  };
  p.window.AbortSignal.timeout = () => undefined;
  const buscas = [];
  p.window.fetch = () => new Promise((certo, errado) => buscas.push({ certo, errado }));
  p.rodar(moduloDoTema('Pricing'));
  p.rodar(`${TEMA}assets/js/orvya/planos.js`);
  await respiro();
  const aviso = p.document.querySelector('[data-pricing-state]');
  return {
    p,
    buscas,
    total: () => p.document.querySelector('.plan-card [data-f=total]').textContent.replace(/\s/g, ' '),
    economia: () => p.document.querySelector('.plan-card .plan-save:not([hidden])')?.textContent.replace(/\s/g, ' ') ?? '',
    avisoNaTela: () => (estilo(aviso, 'display', { folha: 'orvya-planos.css' }) === 'none' ? '' : aviso.textContent),
    fraseFixa: () => estilo(p.document.querySelector('.pricing-source:not([data-pricing-state])'), 'display', { folha: 'orvya-planos.css' }),
    dados: () => JSON.parse(p.document.querySelector('[data-commercial-schema]').textContent).offers,
    responder: async (dados) => {
      while (buscas.length) {
        const b = buscas.shift();
        if (dados) b.certo({ ok: true, json: async () => dados }); else b.errado(new Error('sem rede'));
      }
      await respiro();
    },
  };
}
const ANUAL = 'R$ 1.142,40 em uma cobrança anual';
const ECONOMIA = 'Economize R$ 285,60/ano';

test('antes de o catálogo responder e sem ele, o anual aparece com o desconto, e a falha é avisada', async () => {
  const t = await abrirPlanos();
  assert.equal(t.total(), ANUAL);
  assert.equal(t.avisoNaTela(), '');
  await t.responder(null);
  assert.equal(t.total(), ANUAL);
  assert.equal(t.economia(), ECONOMIA);
  assert.match(t.avisoNaTela(), /catálogo ao vivo está indisponível.*Confirme o preço no aplicativo/);
  assert.equal(t.fraseFixa(), 'none', 'a frase fixa sobre pagamento, depois da tabela, segue escondida');
  assert.equal(t.dados(), undefined, 'sem catálogo, nenhum preço vai para os buscadores');
  t.p.window.close();
});

test('na renovação do catálogo, o preço não oscila nem se a resposta falhar', async () => {
  const t = await abrirPlanos();
  await t.responder(catalogo(1));
  assert.equal(t.total(), ANUAL);
  assert.equal(t.avisoNaTela(), '');
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(t.buscas.length, 1, 'renovação em andamento');
  assert.equal(t.total(), ANUAL, 'enquanto a resposta não chega');
  await t.responder(null);
  assert.equal(t.total(), ANUAL);
  assert.equal(t.economia(), ECONOMIA);
  assert.notEqual(t.avisoNaTela(), '');
  t.p.window.close();
});

test('ao esconder a aba, o preço continua o mesmo', async () => {
  const t = await abrirPlanos();
  await t.responder(catalogo());
  Object.defineProperty(t.p.document, 'hidden', { configurable: true, value: true });
  t.p.document.dispatchEvent(new t.p.window.Event('visibilitychange'));
  assert.equal(t.total(), ANUAL);
  t.p.window.close();
});

test('oferta que acaba com o catálogo fora do ar deixa de aparecer', async () => {
  const t = await abrirPlanos();
  await t.responder(catalogo(1, new Date(Date.now() + 200).toISOString()));
  assert.equal(t.total(), ANUAL);
  await new Promise((r) => setTimeout(r, 300));
  await t.responder(null);
  assert.equal(t.total(), 'R$ 1.428,00 em uma cobrança anual');
  assert.equal(t.economia(), '');
  t.p.window.close();
});

test('o selo de economia usa o mesmo catálogo dos cartões', async () => {
  const t = await abrirPlanos();
  await t.responder(catalogo(1));
  await new Promise((r) => setTimeout(r, 250));
  const novo = catalogo();
  novo.plans[0].prices.YEARLY.promoValue = '1000.00';
  await t.responder(novo);
  assert.equal(t.total(), 'R$ 1.000,00 em uma cobrança anual');
  assert.equal(t.economia(), 'Economize R$ 428,00/ano');
  t.p.window.close();
});

test('o preço escrito na página, que vale até o catálogo chegar, é o mesmo dos cartões', async () => {
  const t = await abrirPlanos();
  const cartoes = [...t.p.document.querySelectorAll('.plan-card')].map((c) => ['price', 'total'].map((f) => c.querySelector(`[data-f=${f}]`).textContent));
  t.p.window.close();
  const trocas = JSON.parse(ler('site/conteudo/textos/2026-12-23.json')).find((p) => p.caminho === '/planos/').pares
    .filter((x) => x.antes.includes('data-f="total"'));
  assert.deepEqual(trocas.map((x) => [x.depois.split('<')[0], x.depois.split('>').pop()]), cartoes);
});
