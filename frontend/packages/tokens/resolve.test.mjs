import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { flattenTokens, resolveTokenValues } from './resolve.mjs';

test('mantém valores concretos para a API e resolve cadeias de aliases', () => {
  const values = resolveTokenValues({ primary: 'var(--blue)', link: 'var(--primary)', blue: '#1971c2', shadow: '0 0 2px var(--primary)' });
  assert.equal(values.link, '#1971c2');
  assert.equal(values.primary, '#1971c2');
  assert.equal(values.shadow, '0 0 2px var(--primary)');
});

test('rejeita aliases quebrados e ciclos em vez de gerar CSS inválido', () => {
  assert.throws(() => resolveTokenValues({ primary: 'var(--missing)' }), /Token inexistente/);
  assert.throws(() => resolveTokenValues({ a: 'var(--b)', b: 'var(--a)' }), /Referência circular/);
});

test('todos os aliases do catálogo resolvem, com as cores da identidade visual na aplicação e nos PDFs', () => {
  const source = JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8'));
  const flat = flattenTokens(source);
  const values = resolveTokenValues(flat);
  // Azul Orvya, Azul Profundo, Marinho, Céu, Bruma e Grafite (Identidade visual › Paleta de cores).
  assert.equal(values['color-primary'], '#007EBD');
  assert.equal(values['identity-primary-action'], '#006BA4');
  assert.equal(values['color-text'], '#0B2236');
  assert.equal(values['identity-sky'], '#6CC6F2');
  // Bruma em cinza neutro, com a luminosidade do azul claro #EBF5FB anterior.
  assert.equal(values['identity-mist'], '#F3F3F3');
  // Grafite neutro (sem o tom azulado), com a luminosidade do #56626E anterior.
  assert.equal(values['color-text-muted'], '#606060');
  assert.deepEqual([values['color-success'], values['color-warning'], values['color-danger']], ['#067D4D', '#A35C00', '#BA3630']);
  assert.equal(values['sa-action'], values['color-primary']);
  assert.equal(values['color-activity-task'], '#007EBD');
  assert.equal(Object.keys(values).length, Object.keys(flat).length);
});

test('alturas de controle exportadas seguem a escala aprovada (D-24 revisto: campos e ações no tamanho compacto, de 36 px)', () => {
  const flat = flattenTokens(JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8')));
  assert.deepEqual([flat['control-h-sm'], flat['control-h-md'], flat['control-h-lg']], ['31px', '36px', '40px']);
  // Mesma largura da Sidebar do shadcn (SIDEBAR_WIDTH = 16rem), usada para limitar o botão de perfil do cabeçalho.
  assert.equal(flat['size-sidebar-w'], '260px');
});
