import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrir, moduloDoTema } from './apoio.mjs';

const DO_SERVIDOR = 'Experimente o plano Escritório por 14 dias, sem cartão. Texto escrito na página.';
const CARTAO = `<article class="plan-card"><h2 data-f="name"></h2>${[
  'badge', 'audience', 'offer', 'discount', 'previous', 'regular', 'price', 'total', 'benefit', 'users', 'users-label',
  'monitored', 'names', 'names-label',
].map((f) => `<span data-f="${f}"></span>`).join('')}<a data-f="signup"></a><a data-f="checkout"></a></article>`;
const CORPO = `<section data-pricing=""><script data-commercial-schema="" type="application/json">{}</script>
<aside data-offer-banner="" hidden=""><strong data-offer-title=""></strong><p data-offer-terms=""></p></aside>
<p data-trial="">${DO_SERVIDOR}</p><button data-cycle-toggle="YEARLY"></button><button data-cycle-toggle="MONTHLY"></button>
<div class="plan-grid"></div><template data-plan-template="">${CARTAO}</template><p data-pricing-state=""></p>
<table><thead><tr><th>Recurso</th></tr></thead><tbody>${'<tr><th></th></tr>'.repeat(11)}</tbody></table></section>`;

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
