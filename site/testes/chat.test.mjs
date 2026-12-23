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
