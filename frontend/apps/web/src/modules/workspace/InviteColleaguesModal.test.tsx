import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FeedbackProvider } from '@orvya/ui';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { InviteColleaguesModal } from './InviteColleaguesModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('o convite recusado mostra no campo o motivo que o servidor deu para o e-mail', async () => {
  const reason = 'Este e-mail já possui acesso ao escritório.';
  vi.spyOn(api, 'post').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'email', message: reason }],
    }),
  );
  render(
    <MemoryRouter>
      <FeedbackProvider>
        <InviteColleaguesModal onClose={() => {}} />
      </FeedbackProvider>
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText('Nome do colega 1'), { target: { value: 'Ana Prado' } });
  fireEvent.change(screen.getByLabelText('E-mail do colega 1'), { target: { value: 'ana@x.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar convite' }));
  expect(await screen.findByText(reason)).toBeTruthy();
});
