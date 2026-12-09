import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import PhoneHost from './PhoneHost';
import { closePhoneReminder, openPhoneReminder } from './phoneReminderState';

const refresh = vi.fn();
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'user', name: 'Ana', phone: null }, impersonation: null }),
  useRefreshMe: () => refresh,
}));

beforeEach(() => {
  refresh.mockReset();
  closePhoneReminder();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('não abre sozinho: o modal do celular só aparece pelo lembrete, e salvar atualiza o `me`', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ phone: '45999991234' } as never);
  render(
    <FeedbackProvider>
      <PhoneHost />
    </FeedbackProvider>,
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => openPhoneReminder());
  await screen.findByRole('dialog', { name: 'Informar celular' });
  fireEvent.change(screen.getByLabelText(/Celular/), { target: { value: '45999991234' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar celular' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/auth/phone', { phone: '45999991234' }));
  expect(refresh).toHaveBeenCalled();
  // Salvo, o modal fecha; o lembrete sai pela verdade do servidor (`me.user.phone`).
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('"Cancelar" fecha o modal sem salvar nada', async () => {
  const put = vi.spyOn(api, 'put');
  render(
    <FeedbackProvider>
      <PhoneHost />
    </FeedbackProvider>,
  );
  act(() => openPhoneReminder());
  await screen.findByRole('dialog', { name: 'Informar celular' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(put).not.toHaveBeenCalled();
});
