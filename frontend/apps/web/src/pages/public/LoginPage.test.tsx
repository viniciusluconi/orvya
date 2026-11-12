import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import LoginPage from './LoginPage';

const refresh = vi.fn();
vi.mock('@/lib/auth', () => ({ useRefreshMe: () => refresh }));
vi.mock('@/components/GoogleIdentityButton', () => ({ GoogleIdentityButton: () => <button type="button">Fazer login com o Google</button> }));
const clients: QueryClient[] = [];
const email = 'pessoa@example.com';
const sent = () => ({ token: 'x'.repeat(43), email, channel: 'SMS', expiresAt: new Date(Date.now() + 600000).toISOString(), resendAt: new Date(Date.now() + 60000).toISOString() });
const settings = (sms = true) => vi.mocked(api.get).mockImplementation(async url => (url === '/public/settings' ? { signupEnabled: true, googleLoginEnabled: true, smsVerificationEnabled: sms } : url === '/version' ? { version: '1.1.4' } : {}) as never);
beforeEach(() => {
  refresh.mockReset();
  vi.spyOn(api, 'get');
  settings();
  vi.spyOn(api, 'post').mockImplementation(async url => url === '/auth/login/code' ? sent() : { redirectTo: '/done' });
});
afterEach(() => { cleanup(); clients.splice(0).forEach(c => c.clear()); sessionStorage.clear(); vi.restoreAllMocks(); });
function Destination() {
  const location = useLocation();
  return <p>Destino: {location.pathname}{location.search}{location.hash}</p>;
}
function open(path = '/login') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  render(<QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={[path]}><Routes><Route path="/login" element={<LoginPage />} /><Route path="/done" element={<p>Concluído</p>} /><Route path="*" element={<Destination />} /></Routes></MemoryRouter></FeedbackProvider></QueryClientProvider>);
}
function typeEmail() { fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: email } }); }
async function requestCode() {
  open(); typeEmail();
  fireEvent.click(await screen.findByRole('button', { name: 'Receber código por SMS' }));
  await screen.findByRole('heading', { name: 'Código de acesso' });
}

it('escolha inicial exige e-mail válido e oferece código por SMS ou senha', async () => {
  open();
  await screen.findByText('Versão 1.1.4');
  expect((await screen.findByRole('button', { name: 'Receber código por SMS' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByLabelText('Senha')).toBeNull();
  expect(screen.queryByText(/link de acesso/i)).toBeNull();
  typeEmail();
  expect((screen.getByRole('button', { name: 'Acessar com senha' }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByRole('button', { name: 'Fazer login com o Google' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Cadastre-se grátis' }).getAttribute('href')).toBe('/signup');
  expect(screen.getByRole('link', { name: 'Termos de Uso' }).className).toBeDefined();
});

it('abre senha, conserva e-mail ao voltar e autentica com a opção manter conectado', async () => {
  open(); typeEmail();
  fireEvent.click(await screen.findByRole('button', { name: 'Acessar com senha' }));
  fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'senha-antiga' } });
  fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
  expect((screen.getByLabelText('E-mail') as HTMLInputElement).value).toBe(email);
  fireEvent.click(screen.getByRole('button', { name: 'Acessar com senha' }));
  expect((screen.getByLabelText('Senha') as HTMLInputElement).value).toBe('');
  fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'Senha-Segura-2026!' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Manter conectado' }));
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenCalledWith('/auth/login', { email, password: 'Senha-Segura-2026!', remember: true });
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('envia o código por SMS, bloqueia reenvio durante a contagem e confirma com seis dígitos', async () => {
  await requestCode();
  expect(api.post).toHaveBeenCalledWith('/auth/login/code', { email });
  expect(screen.getByText(/enviamos um código de seis dígitos por SMS/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Reenviar código' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toContain('Tente reenviar em');
  fireEvent.change(screen.getByLabelText('Código de acesso'), { target: { value: '12a3456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenCalledWith('/auth/login/code/verify', { token: 'x'.repeat(43), code: '123456', remember: false });
});

it('mostra erro do código e permite corrigir sem descartar o desafio', async () => {
  await requestCode();
  vi.mocked(api.post).mockRejectedValueOnce(new ApiError(422, 'LOGIN_CODE_INVALID', 'Código inválido ou expirado.'));
  fireEvent.change(screen.getByLabelText('Código de acesso'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toContain('Código inválido');
  fireEvent.change(screen.getByLabelText('Código de acesso'), { target: { value: '654321' } });
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText('Concluído');
});

it('reenvio substitui o token usado na confirmação', async () => {
  vi.mocked(api.post).mockResolvedValueOnce({ ...sent(), resendAt: new Date(Date.now() - 1000).toISOString() });
  await requestCode();
  vi.mocked(api.post).mockResolvedValueOnce({ ...sent(), token: 'y'.repeat(43) });
  fireEvent.click(screen.getByRole('button', { name: 'Reenviar código' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Reenviar código' }) as HTMLButtonElement).disabled).toBe(true));
  fireEvent.change(screen.getByLabelText('Código de acesso'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenLastCalledWith('/auth/login/code/verify', { token: 'y'.repeat(43), code: '123456', remember: false });
});

it('sem o SMS+ ligado, o acesso é pela senha', async () => {
  settings(false);
  open();
  await screen.findByText('Versão 1.1.4');
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/public/settings', undefined, expect.anything()));
  typeEmail();
  expect(screen.queryByRole('button', { name: 'Receber código por SMS' })).toBeNull();
  fireEvent.submit(screen.getByRole('form', { name: 'Entrar no Orvya' }));
  expect(await screen.findByLabelText('Senha')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});

it('link antigo de acesso por e-mail sai do endereço e não abre sessão', async () => {
  open(`/login#access=${'t'.repeat(43)}.${'s'.repeat(43)}`);
  expect(await screen.findByLabelText('E-mail')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Código de acesso' })).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

it.each(['/portal/payments?status=pending#invoice', '/superadmin/ops/servers?view=all', '/app?view=week', '/app/matters/example?tab=history#movement'])('recupera o destino interno %s após autenticar', async (next) => {
  open(`/login?next=${encodeURIComponent(next)}`); typeEmail();
  fireEvent.click(await screen.findByRole('button', { name: 'Acessar com senha' }));
  fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'Senha-Segura-2026!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText(`Destino: ${next}`);
});
it.each(['https://example.com', '//example.com', '/app/\\example.com', '/app/%2fexample.com'])('ignora destino inválido %s e usa o retorno da API', async (next) => {
  open(`/login?next=${encodeURIComponent(next)}`); typeEmail();
  fireEvent.click(await screen.findByRole('button', { name: 'Acessar com senha' }));
  fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'Senha-Segura-2026!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText('Concluído');
});
