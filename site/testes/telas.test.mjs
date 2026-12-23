import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrir, doTema, estilo, ler, TEMA } from './apoio.mjs';

const pagina = (corpo) => abrir('https://orvya.net/', { corpo }).document;
const LARGURAS = [320, 375, 430, 767];

test('no celular, o botão ao lado do selo da seção passa para a linha de baixo em vez de alargar a página', () => {
  for (const arquivo of ['27.html', 'publicacoes-lp.html', '8.html']) {
    const cabecas = [...pagina(ler(`site/conteudo/gerado/${arquivo}`)).querySelectorAll('.hs-head__rule:has(.hs-btn)')];
    assert.ok(cabecas.length, arquivo);
    for (const cabeca of cabecas) {
      for (const largura of LARGURAS) assert.equal(estilo(cabeca, 'flex-wrap', { largura }), 'wrap', `${arquivo} em ${largura} px`);
    }
  }
});

test('em 320 px, a barra do cabeçalho cabe na tela', () => {
  const acoes = pagina(doTema('header.php')).querySelector('.hs-bar__actions');
  assert.equal(estilo(acoes, 'gap', { largura: 375 }), '14px');
  assert.equal(estilo(acoes, 'gap', { largura: 320 }), '6px', 'com 14px, o menu passa 1 px da tela');
});

const TABELA = '<details class="plan-compare" open><div class="plan-table"><table><thead><tr><th>Recurso</th></tr></thead></table></div></details>';

test('a comparação dos planos rola dentro dela enquanto não cabe na tela', () => {
  const doc = pagina(TABELA);
  doc.body.className = 'hs-site';
  const [caixa, titulo] = [doc.querySelector('.plan-table'), doc.querySelector('th')];
  for (const largura of [320, 768, 900, 1024, 1091, 1199]) {
    assert.equal(estilo(caixa, ['overflow-x', 'overflow'], { largura }), 'auto', `${largura} px`);
    assert.equal(estilo(titulo, 'position', { largura }), 'static', `${largura} px`);
  }
  assert.equal(estilo(caixa, ['overflow-x', 'overflow'], { largura: 1280 }), 'visible', 'com a tabela inteira na tela, o título das colunas acompanha a página');
  assert.equal(estilo(titulo, 'position', { largura: 1280 }), 'sticky');
});

test('nas campanhas, o botão do chat fica acima da barra fixa do celular', () => {
  const p = abrir('https://orvya.net/campanhas/software-juridico/', { corpo: ler('site/conteudo/gerado/27.html') });
  p.rodar(`${TEMA}assets/js/orvya/chat.js`);
  const raiz = p.document.documentElement;
  const barra = p.document.querySelector('.hs-sticky-cta');
  const espaco = () => estilo(raiz, '--cta-space', { largura: 375 });
  assert.equal(espaco(), '', 'barra recolhida');
  barra.classList.add('is-visible');
  const altura = parseInt(estilo(barra.querySelector('.hs-btn'), 'min-height', { largura: 375 }), 10) + 2 * 10;
  assert.equal(espaco(), `calc(${altura}px + env(safe-area-inset-bottom))`);
  assert.equal(estilo(raiz, '--cta-space', { largura: 1280 }), '', 'no computador a barra não existe');
  const regras = [...p.document.querySelectorAll('style')].map((s) => s.textContent).join('');
  for (const alvo of ['.orvya-chat{', 'div:has(> [aria-controls^="libredesk-widget-"]){bottom']) {
    assert.match(regras.slice(regras.indexOf(alvo)).split('}')[0], /bottom:max\(.*var\(--cta-space,0px\) \+ 8px/, alvo);
  }
  p.window.close();
});

test('com menos movimento, a faixa de diretórios mostra todos os logotipos, sem repetição nem botão de pausa', () => {
  const doc = pagina(ler('site/conteudo/gerado/8.html'));
  doc.body.className = 'hs-site';
  const calmo = { largura: 390, reduzido: true };
  const faixa = doc.querySelector('.hs-marquee__track');
  assert.equal(estilo(faixa, 'flex-wrap', calmo), 'wrap');
  assert.equal(estilo(faixa, 'width', calmo), 'auto');
  assert.equal(estilo(faixa.querySelector('a[aria-hidden=true]'), 'display', calmo), 'none');
  assert.notEqual(estilo(faixa.querySelector('a:not([aria-hidden])'), 'display', calmo), 'none');
  assert.equal(estilo(doc.querySelector('.hs-pause'), 'display', calmo), 'none');
  assert.equal(estilo(faixa, 'width', { largura: 390 }), 'max-content', 'com movimento, nada muda');
});

test('no celular, a faixa de telas do aplicativo mostra todas e respeita a margem do layout', () => {
  const doc = pagina('<article class="prose"><ol class="app-telas app-telas-6"><li></li></ol></article>');
  doc.body.className = 'hs-site';
  assert.match(ler('site/tema-orvya-hs/assets/css/orvya-base.css'), /\.prose \.app-telas\{scroll-snap-type:x mandatory;margin-inline:calc\(-1 \* var\(--gutter,16px\)\)/);
  assert.equal(estilo(doc.querySelector('.app-telas'), '--gutter', { largura: 375 }), 'var(--hs-gutter)');
  assert.equal(estilo(doc.querySelector('.app-telas'), 'grid-template-columns', { largura: 375 }), 'none', 'senão as três primeiras telas ficam sem largura');
});
