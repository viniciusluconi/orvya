import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrir, doTema } from './apoio.mjs';

const POSTS = [
  { id: 20, tipo: 'page', titulo: 'Planos e preços', resumo: 'Compare os planos.' },
  { id: 201, tipo: 'post', titulo: 'Quanto custa um software jurídico', resumo: 'O que entra na conta.' },
];
const lista = (modelo, dados) => abrir('https://orvya.net/', { corpo: doTema(modelo, { sem_moldura: true, posts: POSTS, ...dados }) }).document;
const atuais = (d) => [...d.querySelectorAll('.topic-links [aria-current]')].map((a) => a.textContent);

test('no resultado da busca, página não é apresentada como artigo do blog', () => {
  const d = lista('index.php', { tela: 'search', busca: 'preço' });
  assert.equal(d.querySelector('h1').textContent, 'Resultados para “preço”');
  assert.equal(d.querySelector('h2').textContent, 'Páginas e artigos');
  const [pagina, artigo] = d.querySelectorAll('.tr-post-card');
  assert.equal(pagina.querySelector('time'), null);
  assert.equal(pagina.querySelector('img'), null, 'a ilustração é dos temas do blog');
  assert.match(pagina.textContent, /Página\s+Planos e preços[\s\S]*Abrir página/);
  assert.match(artigo.textContent, /10 de dezembro de 2026\s*Ler artigo/);
  assert.ok(artigo.querySelector('img'));
});

test('busca sem termo ou sem resultado diz o que aconteceu', () => {
  assert.equal(lista('index.php', { tela: 'search', busca: '' }).querySelector('h1').textContent, 'Busca');
  const vazio = lista('index.php', { tela: 'search', busca: 'xyz', posts: [] });
  assert.match(vazio.body.textContent, /Nenhum resultado encontrado\. Tente outras palavras\./);
  assert.match(lista('archive.php', { tela: 'author', posts: [] }).body.textContent, /Nenhum artigo encontrado\./);
});

test('a aba «Todos» só é a página atual no próprio blog', () => {
  assert.deepEqual(atuais(lista('home.php', { tela: 'home' })), ['Todos']);
  assert.deepEqual(atuais(lista('category.php', { tela: 'category' })), ['Publicações']);
  assert.deepEqual(atuais(lista('index.php', { tela: 'search', busca: 'preço' })), []);
  assert.deepEqual(atuais(lista('archive.php', { tela: 'author' })), []);
});
