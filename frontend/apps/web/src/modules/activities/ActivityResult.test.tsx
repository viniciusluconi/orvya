import { expect, it } from 'vitest';
import { completionSignature } from './ActivityResult';

const name = (id?: string | null) => (id === 'u1' ? 'Luisa Valeton Alberti' : '—');

it('assina o resultado com quem concluiu e a data/hora da conclusão', () => {
  expect(completionSignature({ completedById: 'u1', completedAt: '2026-11-05T18:45:00.000Z' }, name)).toBe(
    '(Luisa Valeton Alberti às 05/11/2026 15:45)',
  );
});

it('omite o nome desconhecido e não assina sem dados de conclusão', () => {
  expect(completionSignature({ completedById: 'x', completedAt: '2026-11-05T18:45:00.000Z' }, name)).toBe(
    '(05/11/2026 15:45)',
  );
  expect(completionSignature({ completedById: null, completedAt: null }, name)).toBe('');
});
