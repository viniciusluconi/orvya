import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { flattenTokens, resolveTokenValues } from './resolve.mjs';

test('mantém valores concretos para a API e resolve cadeias de aliases', () => {
  const values = resolveTokenValues({
    primary: 'var(--blue)',
    link: 'var(--primary)',
    blue: '#1971c2',
    shadow: '0 0 2px var(--primary)',
  });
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
  assert.equal(values['identity-primary-action'], '#2781F6');
  // Cinzas do HubSpot (R = G = B, 17/12/2026): texto, superfície clara, texto secundário, bordas e o Marinho.
  assert.equal(values['color-text'], '#333333');
  assert.equal(values['identity-sky'], '#82B6FA');
  assert.equal(values['identity-mist'], '#F0F0F0');
  assert.equal(values['color-text-muted'], '#666666');
  assert.equal(values['identity-line'], '#CCCCCC');
  assert.equal(values['identity-navy'], '#141414');
  assert.deepEqual([values['identity-radius-control'], values['identity-radius-surface']], ['9px', '9px']);
  assert.deepEqual(
    [values['color-success'], values['color-warning'], values['color-danger']],
    ['#067D4D', '#A24E00', '#BA3630'],
  );
  assert.equal(values['sa-action'], values['color-primary']);
  assert.equal(values['color-activity-task'], values['color-primary']);
  assert.equal(Object.keys(values).length, Object.keys(flat).length);
});

test('os pares de texto da marca e de apoio do mural atendem ao contraste AA', () => {
  const source = JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8'));
  const values = resolveTokenValues(flattenTokens(source));
  const luminance = (hex) => {
    assert.match(hex, /^#[\da-f]{6}$/i);
    const [r, g, b] = hex
      .slice(1)
      .match(/../g)
      .map((channel) => {
        const srgb = Number.parseInt(channel, 16) / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const [text, background] of [
    // Texto azul (links, rótulos, selos suaves, info) usa o primary-700, mais escuro que a primária, para passar no AA.
    ['identity-primary-text', 'identity-primary-foreground'],
    ['identity-primary-soft-foreground', 'identity-primary-soft'],
    ['identity-primary-soft-foreground', 'identity-primary-50'],
    ['sa-info-text', 'identity-primary-foreground'],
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

test('o branco sobre a primária (#2781F6) atende ao mínimo de 3:1 para componentes de interface', () => {
  // Decisão de marca: botões e fundos usam a primária #2781F6, cujo contraste com o texto branco (3,78:1) fica abaixo
  // do AA para texto normal (4,5:1). O texto azul sobre fundos claros usa o primary-700 (ver o teste acima).
  const values = resolveTokenValues(
    flattenTokens(JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8'))),
  );
  const luminance = (hex) => {
    const [r, g, b] = hex
      .slice(1)
      .match(/../g)
      .map((channel) => {
        const srgb = Number.parseInt(channel, 16) / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [low, high] = [
    luminance(values['identity-deep']),
    luminance(values['identity-primary-foreground']),
  ].sort((a, b) => a - b);
  assert.ok((high + 0.05) / (low + 0.05) >= 3);
});

test('o catálogo exporta as dimensões do design system para controles e barra lateral', () => {
  const flat = flattenTokens(JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8')));
  assert.deepEqual(
    [flat['control-h-sm'], flat['control-h-md'], flat['control-h-lg']],
    ['31px', '38px', '40px'],
  );
  assert.equal(flat['size-sidebar-w'], '240px');
  assert.deepEqual(
    [flat['size-search-box-w'], flat['size-search-header-rest-w'], flat['size-search-header-w']],
    ['300px', '280px', '480px'],
  );
});

test('a cópia do backend, que pinta os e-mails, acompanha os tokens do app', () => {
  const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  assert.deepEqual(
    read('../../../backend/resources/orvya/tokens.json'),
    resolveTokenValues(flattenTokens(read('./tokens.json'))),
    'Rode pnpm --filter @orvya/tokens sync:backend e envie o arquivo gerado.',
  );
});
