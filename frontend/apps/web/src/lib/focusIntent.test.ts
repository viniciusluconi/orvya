import { expect, it } from 'vitest';
import { installFocusIntent } from './focusIntent';

it.each(['Tab', 'Enter', ' '])('preserva o foco visível quando %s abre um campo por código', (key) => {
  const doc = document.implementation.createHTMLDocument('Sintético');
  const field = doc.createElement('input');
  doc.body.append(field);
  installFocusIntent(doc);
  doc.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(field.hasAttribute('data-programmatic-focus')).toBe(false);
});

it('continua distinguindo o foco automático sem gesto de teclado', () => {
  const doc = document.implementation.createHTMLDocument('Sintético');
  const field = doc.createElement('input');
  doc.body.append(field);
  installFocusIntent(doc);
  field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(field.hasAttribute('data-programmatic-focus')).toBe(true);
});
