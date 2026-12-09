import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { PhoneModal } from './PhoneModal';

const refresh = vi.fn();
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: {
      name: 'Ana',
      phone: '45999991234',
      phoneVerifiedAt: '2026-11-01T10:00:00.000Z',
      hasPassword: true,
    },
  }),
  useRefreshMe: () => refresh,
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  refresh.mockReset();
});

it('troca o celular sem código por SMS nem senha', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ phone: '45988887777' } as never);
  const post = vi.spyOn(api, 'post');
  const onClose = vi.fn();
  render(
    <FeedbackProvider>
      <PhoneModal onClose={onClose} />
    </FeedbackProvider>,
  );
  expect(screen.getByText('(45) 99999-1234')).toBeTruthy();
  expect(screen.queryByLabelText(/Senha atual/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Novo celular/), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar celular' }));
  expect(await screen.findByText('Informe seu celular.')).toBeTruthy();
  expect(put).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Novo celular/), { target: { value: '45988887777' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar celular' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(put).toHaveBeenCalledWith('/auth/phone', { phone: '45988887777' });
  expect(post).not.toHaveBeenCalled();
  expect(refresh).toHaveBeenCalled();
});
