import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { PhoneModal } from './PhoneModal';

const refresh = vi.fn();
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { name: 'Ana', phone: '45999991234', phoneVerifiedAt: '2026-11-01T10:00:00.000Z', hasPassword: true } }),
  useRefreshMe: () => refresh,
}));
afterEach(() => { cleanup(); vi.restoreAllMocks(); refresh.mockReset(); });

it('trocar um celular confirmado pede a senha atual e confirma o novo número pelo código', async () => {
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => (url === '/auth/phone/code'
    ? { phone: '45988887777', expiresAt: new Date(Date.now() + 600000).toISOString(), resendAt: new Date(Date.now() - 1000).toISOString() }
    : { phone: '45988887777', phoneVerifiedAt: new Date().toISOString() }) as never);
  const onClose = vi.fn();
  render(<FeedbackProvider><PhoneModal onClose={onClose} /></FeedbackProvider>);
  expect(screen.getByText('(45) 99999-1234')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Novo celular/), { target: { value: '45988887777' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código por SMS' }));
  expect(await screen.findByText('Informe sua senha atual.')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Senha atual/), { target: { value: 'Senha-Atual-2026' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código por SMS' }));
  await screen.findByLabelText(/^Código/);
  expect(post).toHaveBeenCalledWith('/auth/phone/code', { phone: '45988887777', password: 'Senha-Atual-2026' });
  fireEvent.change(screen.getByLabelText(/^Código/), { target: { value: '654321' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar celular' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(refresh).toHaveBeenCalled();
  expect(post).toHaveBeenCalledWith('/auth/phone/verify', { code: '654321' });
});
