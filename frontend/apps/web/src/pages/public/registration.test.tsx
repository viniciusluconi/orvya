import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { AcceptInvitePage, ForgotPasswordPage, SignupPage } from './PasswordPages';

vi.mock('@/lib/auth', () => ({ useRefreshMe: () => vi.fn() }));
const clients: QueryClient[] = [];
beforeEach(() => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/public/settings') return { signupEnabled: true, googleLoginEnabled: true } as never;
    if (url === '/auth/google/signup') return { name: 'Pessoa Google', email: 'pessoa@example.com' } as never;
    return { email: 'pessoa@example.com', name: 'Pessoa Convidada', tenantName: 'Escritório', hasPassword: false, requiresGoogle: false } as never;
  });
  vi.spyOn(api, 'post').mockImplementation(async (url) => url.endsWith('/verify') ? { redirectTo: '/done' } : { token: 'x'.repeat(43), email: 'pessoa@example.com', expiresAt: new Date(Date.now() + 900000).toISOString(), resendAt: new Date(Date.now() - 1000).toISOString() });
});
afterEach(() => { cleanup(); sessionStorage.clear(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/signup" element={<SignupPage />} /><Route path="/invite/:token" element={<AcceptInvitePage />} /><Route path="/done" element={<p>Concluído</p>} />
    <Route path="/forgot-password" element={<ForgotPasswordPage />} /><Route path="/login" element={<p>Tela de login</p>} />
  </Routes></MemoryRouter></FeedbackProvider></QueryClientProvider>);
}

it('cadastro pede apenas identidade, bloqueia submissão concorrente e confirma e-mail', async () => {
  open('/signup?plan=VIP&cycle=YEARLY');
  expect(screen.queryByLabelText(/Nome do escritório/)).toBeNull();
  expect(screen.queryByRole('checkbox', { name: 'Feminino' })).toBeNull();
  fireEvent.change(screen.getByLabelText(/Seu nome/), { target: { value: 'Pessoa' } });
  fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'pessoa@example.com' } });
  fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '+55 45 99999-1234' } });
  expect((screen.getByLabelText(/^Celular/) as HTMLInputElement).value).toBe('(45) 99999-1234');
  fireEvent.change(screen.getByLabelText(/^Senha/), { target: { value: 'Senha-Segura-2026!' } });
  const form = screen.getByRole('button', { name: 'Enviar código de confirmação' }).closest('form')!;
  fireEvent.submit(form); fireEvent.submit(form);
  await screen.findByRole('heading', { name: 'Confira seu e-mail' });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith('/auth/signup', { name: 'Pessoa', email: 'pessoa@example.com', phone: '45999991234', password: 'Senha-Segura-2026!' });
  fireEvent.change(screen.getByLabelText(/Código de confirmação/), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar e acessar' }));
  await screen.findByText('Concluído');
  expect(sessionStorage.getItem('orvya.signup.verification')).toBeNull();
});

it('convite não pede gênero: Google liberado e aceite por senha só com nome e senha', async () => {
  open('/invite/token-de-teste');
  const google = await screen.findByRole('link', { name: 'Aceitar com Google' });
  expect(screen.queryByRole('checkbox', { name: 'Feminino' })).toBeNull();
  expect(google.getAttribute('href')).not.toContain('gender');
  fireEvent.change(screen.getByLabelText(/^Senha/), { target: { value: 'Senha-Segura-2026!' } });
  fireEvent.change(screen.getByLabelText(/Confirmar senha/), { target: { value: 'Senha-Segura-2026!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aceitar convite' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/accept-invite', { token: 'token-de-teste', name: 'Pessoa Convidada', password: 'Senha-Segura-2026!' }));
});

it('Google usa a identidade verificada e acessa o primeiro uso sem pesquisa obrigatória', async () => {
  vi.mocked(api.post).mockResolvedValue({ redirectTo: '/done', conversions: [] });
  open('/signup?google=1');
  await waitFor(() => expect((screen.getByLabelText(/Seu nome/) as HTMLInputElement).value).toBe('Pessoa Google'));
  fireEvent.click(screen.getByRole('button', { name: 'Criar conta e acessar' }));
  expect(await screen.findByText('Informe seu celular.')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '45999991234' } });
  fireEvent.click(screen.getByRole('button', { name: 'Criar conta e acessar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenCalledWith('/auth/google/signup', { name: 'Pessoa Google', phone: '45999991234' });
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

const smsSettings = () => vi.mocked(api.get).mockImplementation(async (url) => {
  if (url === '/public/settings') return { signupEnabled: true, googleLoginEnabled: true, smsVerificationEnabled: true } as never;
  if (url === '/auth/google/signup') return { name: 'Pessoa Google', email: 'pessoa@example.com' } as never;
  return {} as never;
});
const challenge = (extra: Record<string, unknown> = {}) => ({ token: 'x'.repeat(43), email: 'pessoa@example.com', phone: '45999991234', channel: 'SMS', expiresAt: new Date(Date.now() + 900000).toISOString(), resendAt: new Date(Date.now() - 1000).toISOString(), ...extra });

it('com o SMS+ ligado, o cadastro confirma pelo código do SMS e permite corrigir o celular', async () => {
  smsSettings();
  vi.mocked(api.post).mockImplementation(async (url, body) => url.endsWith('/verify') ? { redirectTo: '/done' } : challenge(url.endsWith('/resend') && (body as { phone?: string })?.phone ? { phone: (body as { phone: string }).phone } : {}) as never);
  open('/signup');
  expect(await screen.findByText('Com DDD. Enviaremos por SMS o código que confirma seu cadastro.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Seu nome/), { target: { value: 'Pessoa' } });
  fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'pessoa@example.com' } });
  fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '45999991234' } });
  fireEvent.change(screen.getByLabelText(/^Senha/), { target: { value: 'Senha-Segura-2026!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código de confirmação' }));
  await screen.findByRole('heading', { name: 'Confira seu celular' });
  expect(screen.getByText('(45) 99999-1234')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Corrigir celular' }));
  fireEvent.change(screen.getByLabelText(/Celular correto/), { target: { value: '(45) 98888-7777' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e reenviar código' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/signup/resend', { token: 'x'.repeat(43), phone: '45988887777' }));
  await screen.findByText('Enviamos um novo código por SMS.');
  expect(screen.getByText('(45) 98888-7777')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Código de confirmação/), { target: { value: '654321' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar e acessar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenCalledWith('/auth/signup/verify', { token: 'x'.repeat(43), code: '654321' });
});

it('cadastro com Google e SMS+ ligado passa pela confirmação do SMS antes de criar o escritório', async () => {
  smsSettings();
  vi.mocked(api.post).mockImplementation(async (url) => url.endsWith('/verify') ? { redirectTo: '/done' } : challenge() as never);
  open('/signup?google=1');
  await waitFor(() => expect((screen.getByLabelText(/Seu nome/) as HTMLInputElement).value).toBe('Pessoa Google'));
  fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '45999991234' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código de confirmação' }));
  await screen.findByRole('heading', { name: 'Confira seu celular' });
  expect(api.post).toHaveBeenCalledWith('/auth/google/signup', { name: 'Pessoa Google', phone: '45999991234' });
  expect(JSON.parse(sessionStorage.getItem('orvya.signup.verification') ?? '{}').channel).toBe('SMS');
});

it('recuperação de senha deixa escolher SMS e redefine com o código', async () => {
  smsSettings();
  vi.mocked(api.post).mockImplementation(async (url) => url === '/auth/forgot-password'
    ? { token: 'r'.repeat(43), channel: 'SMS', expiresAt: new Date(Date.now() + 900000).toISOString(), resendAt: new Date(Date.now() + 60000).toISOString() } as never
    : undefined as never);
  open('/forgot-password');
  fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'pessoa@example.com' } });
  fireEvent.click(await screen.findByLabelText('SMS no celular cadastrado'));
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }));
  await screen.findByRole('heading', { name: 'Confira seu celular' });
  expect(api.post).toHaveBeenCalledWith('/auth/forgot-password', { email: 'pessoa@example.com', channel: 'SMS' });
  expect(screen.getByRole('button', { name: 'Reenviar código' })).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByLabelText(/^Código/), { target: { value: '12a3456' } });
  fireEvent.change(screen.getByLabelText(/^Nova senha/), { target: { value: 'Senha-Nova-2026!' } });
  fireEvent.change(screen.getByLabelText(/Confirmar senha/), { target: { value: 'Senha-Nova-2026!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
  await screen.findByText('Tela de login');
  expect(api.post).toHaveBeenCalledWith('/auth/reset-password/code', { token: 'r'.repeat(43), code: '123456', password: 'Senha-Nova-2026!' });
});

it('sem o SMS+, a recuperação envia o código só por e-mail', async () => {
  vi.mocked(api.post).mockResolvedValue({ token: 'r'.repeat(43), channel: 'EMAIL', expiresAt: new Date(Date.now() + 3600000).toISOString(), resendAt: new Date(Date.now() - 1000).toISOString() });
  open('/forgot-password');
  fireEvent.change(await screen.findByLabelText(/E-mail/), { target: { value: 'pessoa@example.com' } });
  expect(screen.queryByLabelText('SMS no celular cadastrado')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }));
  await screen.findByRole('heading', { name: 'Confira seu e-mail' });
  expect(api.post).toHaveBeenCalledWith('/auth/forgot-password', { email: 'pessoa@example.com', channel: 'EMAIL' });
  expect(screen.queryByRole('button', { name: 'Receber por e-mail' })).toBeNull();
});
