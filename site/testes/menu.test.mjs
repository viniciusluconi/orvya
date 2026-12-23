import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrir, doTema, TEMA } from './apoio.mjs';

/** Página com o cabeçalho e o rodapé do tema e o hs.js, na largura pedida. `medir` recebe a página antes do hs.js. */
function pagina(largura, conteudo = '<a href="#x" id="conteudo">Conteúdo</a>', medir = () => {}) {
  const html = doTema(['header.php', 'footer.php']).replace('</main>', `${conteudo}</main>`);
  const p = abrir('https://orvya.net/', { corpo: html.match(/<body[^>]*>([\s\S]*?<\/footer>)/)[1] });
  p.window.matchMedia = (q) => {
    const [, lado, n] = q.match(/(min|max)-width: (\d+)px/) ?? [];
    return { matches: lado === 'min' ? largura >= n : lado === 'max' ? largura <= n : false, addEventListener() {} };
  };
  p.$ = (s) => p.document.querySelector(s);
  medir(p);
  p.rodar(`${TEMA}assets/js/hs.js`);
  p.tecla = (key) => p.document.activeElement.dispatchEvent(new p.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  return p;
}

test('no computador, o painel do menu fecha quando o foco do teclado passa para a página', () => {
  const p = pagina(1280);
  const [recursos, solucoes] = p.document.querySelectorAll('[data-hs-mega]');
  recursos.focus();
  recursos.click();
  const dentro = p.$('#hs-mega-recursos a');
  dentro.focus();
  assert.ok(p.$('.hs-nav__item.is-open'), 'andar pelo painel não o fecha');
  solucoes.focus();
  assert.ok(p.$('.hs-nav__item.is-open'), 'o botão ao lado troca o painel no clique');
  p.$('#conteudo').focus();
  assert.equal(p.$('.hs-nav__item.is-open'), null);
  assert.equal(recursos.getAttribute('aria-expanded'), 'false');
  assert.equal(p.$('[data-hs-overlay]').classList.contains('is-visible'), false);
  assert.equal(p.document.activeElement.id, 'conteudo', 'o foco segue onde a pessoa o levou');
  p.window.close();
});

test('no celular, o menu aberto recebe o foco e a página de trás fica fora do alcance', () => {
  const p = pagina(375);
  const menu = p.$('[data-hs-burger]');
  menu.focus();
  menu.click();
  assert.equal(p.document.activeElement.id, 'hs-nav', 'o próximo Tab entra nos itens do menu');
  for (const s of ['main', 'footer']) assert.ok(p.$(s).hasAttribute('inert'), s);
  assert.equal(p.$('header').closest('[inert]'), null);

  const recursos = p.$('[data-hs-mega]');
  recursos.focus();
  recursos.click();
  assert.equal(p.document.activeElement, p.$('#hs-mega-recursos [data-hs-back]'), 'o subnível também recebe o foco');
  p.document.querySelectorAll('[data-hs-mega]')[1].focus();
  assert.equal(p.$('.hs-nav__item.is-open'), null, 'o foco que volta à lista de trás recolhe o subnível');

  p.tecla('Escape');
  assert.equal(p.document.activeElement, menu);
  for (const s of ['main', 'footer']) assert.equal(p.$(s).hasAttribute('inert'), false, s);
  p.window.close();
});

test('no computador, o título das colunas do rodapé não recolhe os links nem recebe foco; no celular, sim', () => {
  const largo = pagina(1280);
  for (const titulo of largo.document.querySelectorAll('.hs-foot__title')) {
    titulo.click();
    assert.equal(titulo.parentElement.open, true, titulo.textContent);
    assert.equal(titulo.tabIndex, -1);
  }
  largo.window.close();
  const estreito = pagina(375);
  const titulo = estreito.$('.hs-foot__title');
  assert.equal(titulo.parentElement.open, false);
  titulo.click();
  assert.equal(titulo.parentElement.open, true);
  assert.notEqual(titulo.tabIndex, -1);
  estreito.window.close();
});
