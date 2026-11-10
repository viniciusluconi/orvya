import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { AcceptInvitePage, SignupPage } from './PasswordPages';

vi.mock('@/lib/auth', () => ({ useRefreshMe: () => vi.fn() }));
const clients: QueryClient[] = [];
beforeEach(() => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/public/settings') return { signupEnabled: true, googleLoginEnabled: true } as never;
    if (url === '/auth/google/signup') return { name: 'Pessoa Google', email: 'pessoa@example.com' } as never;
    return { email: 'pessoa@example.com', name: 'Pessoa Convidada', gender: null, tenantName: 'Escritório', hasPassword: false, requiresGoogle: false } as never;
  });
  vi.spyOn(api, 'post').mockImplementation(async (url) => url.endsWith('/verify') ? { redirectTo: '/done' } : { token: 'x'.repeat(43), email: 'pessoa@example.com', expiresAt: new Date(Date.now() + 900000).toISOString(), resendAt: new Date(Date.now() - 1000).toISOString() });
});
afterEach(() => { cleanup(); sessionStorage.clear(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/signup" element={<SignupPage />} /><Route path="/invite/:token" element={<AcceptInvitePage />} /><Route path="/done" element={<p>Concluído</p>} />
  </Routes></MemoryRouter></FeedbackProvider></QueryClientProvider>);
}

it('cadastro pede apenas identidade, bloqueia submissão concorrente e confirma e-mail', async () => {
  open('/signup?plan=VIP&cycle=YEARLY');
  expect(screen.queryByLabelText(/Nome do escritório/)).toBeNull();
  expect(screen.queryByRole('checkbox', { name: 'Feminino' })).toBeNull();
  fireEvent.change(screen.getByLabelText(/Seu nome/), { target: { value: 'Pessoa' } });
  fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'pessoa@example.com' } });
  fireEvent.change(screen.getByLabelText(/^Senha/), { target: { value: 'Senha-Segura-2026!' } });
  const form = screen.getByRole('button', { name: 'Enviar código de confirmação' }).closest('form')!;
  fireEvent.submit(form); fireEvent.submit(form);
  await screen.findByRole('heading', { name: 'Confira seu e-mail' });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith('/auth/signup', { name: 'Pessoa', email: 'pessoa@example.com', password: 'Senha-Segura-2026!' });
  fireEvent.change(screen.getByLabelText(/Código de confirmação/), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar e acessar' }));
  await screen.findByText('Concluído');
  expect(sessionStorage.getItem('orvya.signup.verification')).toBeNull();
});

it('convite bloqueia Google até a escolha e envia o gênero no aceite por senha', async () => {
  open('/invite/token-de-teste');
  const female = await screen.findByRole('checkbox', { name: 'Feminino' });
  expect(screen.getByText('Aceitar com Google').closest('a')?.hasAttribute('href')).toBe(false);
  fireEvent.click(female);
  expect(screen.getByRole('link', { name: 'Aceitar com Google' }).getAttribute('href')).toContain('gender=FEMALE');
  fireEvent.change(screen.getByLabelText(/^Senha/), { target: { value: 'Senha-Segura-2026!' } });
  fireEvent.change(screen.getByLabelText(/Confirmar senha/), { target: { value: 'Senha-Segura-2026!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aceitar convite' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/accept-invite', expect.objectContaining({ gender: 'FEMALE', token: 'token-de-teste' })));
});

it('Google usa a identidade verificada e acessa o primeiro uso sem pesquisa obrigatória', async () => {
  vi.mocked(api.post).mockResolvedValue({ redirectTo: '/done', conversions: [] });
  open('/signup?google=1');
  await waitFor(() => expect((screen.getByLabelText(/Seu nome/) as HTMLInputElement).value).toBe('Pessoa Google'));
  fireEvent.click(screen.getByRole('button', { name: 'Criar conta e acessar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenCalledWith('/auth/google/signup', { name: 'Pessoa Google' });
});

it('retoma a confirmação após recarregar e permite corrigir o e-mail e reenviar', async () => {
  sessionStorage.setItem('orvya.signup.verification', JSON.stringify({ token: 'x'.repeat(43), email: 'errado@example.com', expiresAt: new Date(Date.now() + 900000).toISOString(), resendAt: new Date(Date.now() - 1000).toISOString() }));
  open('/signup');
  await screen.findByRole('heading', { name: 'Confira seu e-mail' });
  fireEvent.click(screen.getByRole('button', { name: 'Corrigir e-mail' }));
  fireEvent.change(screen.getByLabelText(/E-mail correto/), { target: { value: 'pessoa@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e reenviar código' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/signup/resend', { token: 'x'.repeat(43), email: 'pessoa@example.com' }));
  await screen.findByText('Enviamos um novo código. Verifique também a caixa de spam.');
  fireEvent.click(screen.getByRole('button', { name: 'Reenviar código' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/signup/resend', { token: 'x'.repeat(43) }));
});
