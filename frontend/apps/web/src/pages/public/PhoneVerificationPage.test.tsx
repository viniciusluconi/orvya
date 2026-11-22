import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import PhoneVerificationGate from './PhoneVerificationPage';

const refresh = vi.fn();
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { name: 'Ana Souza', phone: '45999991234', phoneVerifiedAt: null } }),
  useRefreshMe: () => refresh,
  useSignOut: () => vi.fn(),
}));
afterEach(() => { cleanup(); vi.restoreAllMocks(); refresh.mockReset(); });

it('confirmação obrigatória: valida o celular, envia o código por SMS e confirma', async () => {
  vi.spyOn(api, 'get').mockImplementation(async url => (url === '/public/news' ? { items: [], nextCursor: null } : { version: '1.1.4' }) as never);
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => (url === '/auth/phone/code'
    ? { phone: '45988887777', expiresAt: new Date(Date.now() + 600000).toISOString(), resendAt: new Date(Date.now() + 60000).toISOString() }
    : { phone: '45988887777', phoneVerifiedAt: new Date().toISOString() }) as never);
  render(<QueryClientProvider client={new QueryClient()}><FeedbackProvider><MemoryRouter><PhoneVerificationGate /></MemoryRouter></FeedbackProvider></QueryClientProvider>);
  expect(screen.getByRole('heading', { name: 'Confirme seu celular' })).toBeTruthy();
  const input = screen.getByLabelText(/^Celular/) as HTMLInputElement;
  expect(input.value).toBe('(45) 99999-1234');
  fireEvent.change(input, { target: { value: '45 3333-4444' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código por SMS' }));
  expect(await screen.findByText('Informe um celular válido com DDD, como (45) 99999-9999.')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '(45) 98888-7777' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código por SMS' }));
  await screen.findByRole('heading', { name: 'Confira seu celular' });
  expect(post).toHaveBeenCalledWith('/auth/phone/code', { phone: '45988887777' });
  expect(screen.getByText('(45) 98888-7777')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Reenviar código' })).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByLabelText(/Código de confirmação/), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar celular' }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(post).toHaveBeenCalledWith('/auth/phone/verify', { code: '123456' });
});
