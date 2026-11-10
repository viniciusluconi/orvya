import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { EmptyState, Illustration, IllustrationProvider } from '@orvya/ui';
import { illustrationsFor } from '@/lib/illustrations';

afterEach(cleanup);

it('troca todas as ilustrações conforme o usuário, incluindo estados compactos sem ícone explícito', () => {
  const content = (gender: 'MALE' | 'FEMALE') => <IllustrationProvider assets={illustrationsFor(gender)}><>
    {Object.keys(illustrationsFor(gender)!).map((name) => <EmptyState key={name} illustration={name} title={name} />)}
    <EmptyState compact illustration={null} title="Sem resultados" />
  </></IllustrationProvider>;
  const { container, rerender } = render(content('MALE'));
  const images = () => Array.from(container.querySelectorAll('img'));
  expect(images().length).toBe(Object.keys(illustrationsFor('MALE')!).length + 1);
  expect(images().every((img) => img.getAttribute('src')?.includes('/male/'))).toBe(true);
  rerender(content('FEMALE'));
  expect(images().every((img) => img.getAttribute('src')?.includes('/female/'))).toBe(true);
  expect(images().every((img) => img.alt === '' && img.getAttribute('loading') === 'lazy')).toBe(true);
});

it('usa o pacote feminino sem gênero informado e mantém ícones nos indicadores pequenos', () => {
  const { container } = render(<IllustrationProvider assets={illustrationsFor(null)}><EmptyState title="Vazio" /><Illustration name="contacts" size={28} /></IllustrationProvider>);
  expect(container.querySelector('img')?.getAttribute('src')).toContain('/female/');
  expect(container.querySelector('[data-symbol]')).not.toBeNull();
});
