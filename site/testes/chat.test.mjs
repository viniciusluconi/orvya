import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrir, TEMA } from './apoio.mjs';

const CAIXA = '914bdb19-bffc-411f-9a63-10e20dcc1746';
const CHAT = `${TEMA}assets/js/orvya/chat.js`;
const deFora = (p) => [...p.document.querySelectorAll('script[src], iframe')].map((e) => e.src);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Faz o papel do widget depois de baixado. */
function widgetDeMentira(p) {
  const widget = { iframe: p.document.createElement('iframe'), widgetLoaded: false, aberturas: 0 };
  widget.show = () => { widget.aberturas += 1; };
  p.window.Libredesk = widget;
  return widget;
}

test('o chat só busca o serviço de atendimento depois que a pessoa clica', async () => {
  const p = abrir('https://orvya.net/');
  p.rodar(CHAT);
  assert.deepEqual(deFora(p), [], 'nada de fora carrega sozinho');
  assert.equal(p.document.cookie, '');

  const botao = p.document.querySelector('[data-chat-open]');
  assert.equal(botao.getAttribute('aria-label'), 'Abrir o chat de atendimento');
  botao.click();
  assert.deepEqual(deFora(p), ['https://atende.orvya.net/widget.js']);
  assert.equal(botao.getAttribute('aria-busy'), 'true');
  botao.click();
  assert.equal(deFora(p).length, 1, 'clicar de novo não carrega duas vezes');

  const widget = widgetDeMentira(p);
  await espera(250);
  assert.equal(widget.aberturas, 1, 'a conversa abre no mesmo clique');
  assert.ok(p.document.querySelector('[data-chat-open]'), 'o botão fica até o do atendimento aparecer');
  widget.widgetLoaded = true;
  await espera(250);
  assert.equal(p.document.querySelector('[data-chat-open]'), null);
  assert.equal(widget.aberturas, 1);
  p.window.close();
});

test('quem já conversou reencontra a conversa ao voltar, sem abrir a janela', async () => {
  const p = abrir('https://orvya.net/');
  p.document.cookie = `libredesk-session-${CAIXA}=teste`;
  p.rodar(CHAT);
  assert.deepEqual(deFora(p), ['https://atende.orvya.net/widget.js']);
  const widget = widgetDeMentira(p);
  widget.widgetLoaded = true;
  await espera(250);
  assert.equal(widget.aberturas, 0);
  assert.equal(p.document.querySelector('[data-chat-open]'), null);
  p.window.close();
});

test('se o atendimento não responde, a pessoa é avisada e recebe o caminho do contato', () => {
  const p = abrir('https://orvya.net/');
  p.rodar(CHAT);
  p.document.querySelector('[data-chat-open]').click();
  p.document.querySelector('script[src]').dispatchEvent(new p.window.Event('error'));
  const aviso = p.document.querySelector('[data-chat-error]');
  assert.equal(aviso.getAttribute('role'), 'status');
  assert.match(aviso.textContent, /O chat não abriu/);
  assert.equal(aviso.querySelector('a').getAttribute('href'), '/contato/');
  assert.equal(p.document.querySelector('[data-chat-open]').hasAttribute('aria-busy'), false, 'dá para tentar de novo');
  p.window.close();
});

test('na volta de quem já conversou, a falha do atendimento não vira aviso e o clique tenta de novo', () => {
  const p = abrir('https://orvya.net/');
  p.document.cookie = `libredesk-visitor-${CAIXA}=teste`;
  p.rodar(CHAT);
  const falhar = () => p.document.querySelector('script[src]').dispatchEvent(new p.window.Event('error'));
  falhar();
  assert.equal(p.document.querySelector('[data-chat-error]'), null, 'a pessoa não pediu o chat');
  const botao = p.document.querySelector('[data-chat-open]');
  assert.equal(botao.hasAttribute('aria-busy'), false);
  botao.click();
  assert.deepEqual(deFora(p), ['https://atende.orvya.net/widget.js']);
  falhar();
  assert.ok(p.document.querySelector('[data-chat-error]'), 'quem clicou é avisado');
  p.window.close();
});

test('o clique durante a carga de quem já conversou abre a janela, e a falha é avisada', async () => {
  const chegar = () => {
    const p = abrir('https://orvya.net/');
    p.document.cookie = `libredesk-session-${CAIXA}=teste`;
    p.rodar(CHAT);
    p.document.querySelector('[data-chat-open]').click();
    assert.equal(deFora(p).length, 1);
    return p;
  };
  const p = chegar();
  const widget = widgetDeMentira(p);
  widget.widgetLoaded = true;
  await espera(250);
  assert.equal(widget.aberturas, 1);
  assert.equal(p.document.querySelector('[data-chat-open]'), null);
  p.window.close();

  const falha = chegar();
  falha.document.querySelector('script[src]').dispatchEvent(new falha.window.Event('error'));
  assert.ok(falha.document.querySelector('[data-chat-error]'));
  falha.window.close();
});

/** Página com o relógio do chat na mão do teste: `passar(n)` faz correr n décimos de segundo. */
function comRelogio() {
  const p = abrir('https://orvya.net/');
  const relogios = new Map();
  let vez = 0;
  p.window.setInterval = (f) => { relogios.set(vez += 1, f); return vez; };
  p.window.clearInterval = (n) => void relogios.delete(n);
  p.rodar(CHAT);
  return { p, relogios, passar: (n) => { for (let i = 0; i < n; i += 1) [...relogios.values()].forEach((f) => f()); } };
}

test('se o atendimento chega depois do aviso de falha, o aviso e o botão do site saem', () => {
  const { p, relogios, passar } = comRelogio();
  p.document.querySelector('[data-chat-open]').click();
  passar(205);
  assert.ok(p.document.querySelector('[data-chat-error]'), 'depois de 20 segundos a pessoa é avisada');
  const widget = widgetDeMentira(p);
  widget.widgetLoaded = true;
  passar(1);
  assert.equal(p.document.querySelector('.orvya-chat'), null, 'fica só o botão do atendimento');
  assert.equal(widget.aberturas, 0, 'a janela não abre por conta própria tanto tempo depois');
  assert.equal(relogios.size, 0);
  p.window.close();
});

test('a nova tentativa depois da demora abre a conversa uma vez só, e a falha velha não a derruba', () => {
  const { p, relogios, passar } = comRelogio();
  const botao = p.document.querySelector('[data-chat-open]');
  botao.click();
  const velho = p.document.querySelector('script[src]');
  passar(205);
  botao.click();
  assert.equal(relogios.size, 1);
  velho.dispatchEvent(new p.window.Event('error'));
  assert.equal(botao.getAttribute('aria-busy'), 'true');
  assert.equal(p.document.querySelector('[data-chat-error]'), null);
  const widget = widgetDeMentira(p);
  passar(1);
  widget.widgetLoaded = true;
  passar(1);
  assert.equal(widget.aberturas, 1);
  assert.equal(p.document.querySelector('.orvya-chat'), null);
  p.window.close();
});
