import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PublicationActivitiesCard, type SuggestionItem } from './PublicationActivitiesCard';
import type { PublicationDetail } from './types';

beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-23T15:00:00Z'), toFake: ['Date'] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function card(suggestions: SuggestionItem[], publication: Partial<PublicationDetail> = {}) {
  render(
    <MemoryRouter>
      <PublicationActivitiesCard
        publication={
          {
            id: 'p1',
            status: 'RECEIVED',
            activities: [],
            activitiesCount: 0,
            ...publication,
          } as PublicationDetail
        }
        suggestions={suggestions}
        loadingSuggestions={false}
        readOnly
        canCreate={() => true}
        onReview={vi.fn()}
        onAdd={vi.fn()}
      />
    </MemoryRouter>,
  );
}

it('prazo sugerido com a data já passada diz que venceu, e o do dia ainda vence', () => {
  card([
    { type: 'DEADLINE', title: 'Prazo para réplica', dueDate: '2026-10-09' },
    { type: 'DEADLINE', title: 'Prazo para recurso', dueDate: '2026-12-23' },
    { type: 'TASK', title: 'Verificar compromisso', dueDate: '2026-10-09' },
  ]);
  expect(screen.getByText(/Venceu em 09\/10\/2026/)).toBeTruthy();
  expect(screen.getByText(/Vence em 23\/12\/2026/)).toBeTruthy();
  expect(screen.getByText(/Até 09\/10\/2026/)).toBeTruthy();
});
