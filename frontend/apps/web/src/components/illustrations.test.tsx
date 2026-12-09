import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { EmptyState, Illustration, IllustrationArt, ILLUSTRATIONS, type IllustrationName } from '@orvya/ui';

afterEach(cleanup);

const names = Object.keys(ILLUSTRATIONS) as IllustrationName[];

it('desenha cada ilustração em SVG próprio, decorativo e igual para todas as pessoas', () => {
  const { container } = render(
    <>
      {names.map((name) => (
        <EmptyState key={name} illustration={name} title={name} />
      ))}
    </>,
  );
  const arts = Array.from(container.querySelectorAll('svg.ill-art'));
  expect(arts.map((svg) => svg.getAttribute('data-illustration'))).toEqual(names);
  expect(
    arts.every(
      (svg) => svg.getAttribute('aria-hidden') === 'true' && svg.getAttribute('viewBox') === '0 0 240 160',
    ),
  ).toBe(true);
  // Nenhuma imagem externa nem variação por gênero.
  expect(container.querySelector('img')).toBeNull();
  expect(arts.every((svg) => svg.childElementCount > 2)).toBe(true);
});

it('mantém a proporção 3:2 nos tamanhos do estado vazio e usa o genérico quando não há uma específica', () => {
  const { container } = render(
    <>
      <EmptyState title="Vazio" />
      <EmptyState compact illustration={null} title="Sem resultados" />
      <IllustrationArt name="inbox" />
    </>,
  );
  const [full, compact, alias] = Array.from(container.querySelectorAll('svg.ill-art'));
  expect([full.getAttribute('width'), full.getAttribute('height')]).toEqual(['240', '160']);
  expect([compact.getAttribute('width'), compact.getAttribute('height')]).toEqual(['120', '80']);
  expect([full, compact, alias].map((svg) => svg.getAttribute('data-illustration'))).toEqual([
    'empty',
    'empty',
    'inbox',
  ]);
  expect(alias.innerHTML).toBe(full.innerHTML);
});

it('vira o ícone do lugar nos indicadores pequenos', () => {
  const { container } = render(<Illustration name="contacts" size={28} />);
  expect(container.querySelector('svg.ill-art')).toBeNull();
  expect(container.querySelector('[data-symbol]')).not.toBeNull();
});
