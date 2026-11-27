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
  assert.equal(values['identity-brand'], values['color-primary']);
  assert.equal(values['color-primary'], values['identity-primary-action']);
  assert.equal(values['identity-primary-action'], '#006ED5');
  // Cinzas puros (R = G = B): texto, superfície clara, texto secundário, bordas e o Marinho.
  assert.equal(values['color-text'], '#212121');
  assert.equal(values['identity-sky'], '#79B0E7');
  assert.equal(values['identity-mist'], '#F3F3F3');
  assert.equal(values['color-text-muted'], '#747474');
  assert.equal(values['identity-line'], '#E1E1E1');
  assert.equal(values['identity-navy'], '#2B2B2B');
  assert.deepEqual([values['identity-radius-control'], values['identity-radius-surface']], ['8px', '8px']);
  assert.deepEqual([values['color-success'], values['color-warning'], values['color-danger']], ['#067D4D', '#A24E00', '#BA3630']);
  assert.equal(values['sa-action'], values['color-primary']);
  assert.equal(values['color-activity-task'], values['color-primary']);
  assert.equal(Object.keys(values).length, Object.keys(flat).length);
});

test('os pares de texto da marca e de apoio do mural atendem ao contraste AA', () => {
  const source = JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8'));
  const values = resolveTokenValues(flattenTokens(source));
  const luminance = (hex) => {
    assert.match(hex, /^#[\da-f]{6}$/i);
    const [r, g, b] = hex.slice(1).match(/../g).map(channel => {
      const srgb = Number.parseInt(channel, 16) / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const [text, background] of [
    ['identity-primary-foreground', 'identity-deep'],
    ['identity-graphite', 'identity-primary-foreground'],
    ['identity-neutral-700', 'identity-mist'],
    ['identity-on-navy-muted', 'identity-navy-surface'],
    ['identity-primary-foreground', 'identity-navy-subtle'],
  ]) {
    const [low, high] = [luminance(values[text]), luminance(values[background])].sort((a, b) => a - b);
    const contrast = (high + 0.05) / (low + 0.05);
    assert.ok(contrast >= 4.5, `${text} sobre ${background}: ${contrast.toFixed(2)}:1`);
  }
});

test('o catálogo exporta as dimensões do design system para controles e barra lateral', () => {
  const flat = flattenTokens(JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8')));
  assert.deepEqual([flat['control-h-sm'], flat['control-h-md'], flat['control-h-lg']], ['31px', '38px', '40px']);
  assert.equal(flat['size-sidebar-w'], '255px');
  assert.deepEqual([flat['size-search-box-w'], flat['size-search-header-rest-w'], flat['size-search-header-w']], ['300px', '280px', '480px']);
});
