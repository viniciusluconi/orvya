import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrir, doTema, estilo, ler } from './apoio.mjs';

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
