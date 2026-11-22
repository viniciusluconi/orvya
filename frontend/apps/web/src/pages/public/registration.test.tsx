import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { AcceptInvitePage, ForgotPasswordPage, ResetPasswordPage } from './PasswordPages';
import { SignupPage } from './SignupPage';
import { resetOriginForTests } from '@/lib/origin';

vi.mock('@/lib/auth', () => ({ useRefreshMe: () => vi.fn() }));
const clients: QueryClient[] = [];
let publicSettings: Record<string, unknown> = {};
const minutes = (value: number) => new Date(Date.now() + value * 60000).toISOString();
beforeEach(() => {
  publicSettings = { signupEnabled: true, googleLoginEnabled: true };
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/public/settings') return publicSettings as never;
    if (url === '/public/news') return { items: [], nextCursor: null } as never;
    if (url === '/auth/google/signup') return { name: 'Pessoa Google', email: 'pessoa@example.com' } as never;
    if (url === '/version') return { version: '1.1.4' } as never;
    return { email: 'pessoa@example.com', name: 'Pessoa Convidada', tenantName: 'Escritório', hasPassword: false, requiresGoogle: false } as never;
  });
  vi.spyOn(api, 'post').mockImplementation(async (url) => url.endsWith('/verify') ? { redirectTo: '/done' } : { token: 'x'.repeat(43), email: 'pessoa@example.com', expiresAt: minutes(15), resendAt: minutes(-1) });
});
afterEach(() => { cleanup(); sessionStorage.clear(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); resetOriginForTests(); window.history.replaceState(null, '', '/'); });

function Login() {
  const location = useLocation();
  return <p>Tela de login {(location.state as { email?: string } | null)?.email ?? ''}</p>;
}
function open(entry: string | { pathname: string; state?: unknown }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={[entry]}><Routes>
    <Route path="/signup" element={<SignupPage />} /><Route path="/invite/:token" element={<AcceptInvitePage />} /><Route path="/done" element={<p>Concluído</p>} />
    <Route path="/forgot-password" element={<ForgotPasswordPage />} /><Route path="/reset-password/:token" element={<ResetPasswordPage />} /><Route path="/login" element={<Login />} />
  </Routes></MemoryRouter></FeedbackProvider></QueryClientProvider>);
}
async function startSignup(value = 'pessoa@example.com') {
  fireEvent.change(await screen.findByLabelText(/E-mail/), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Começar agora' }));
  await screen.findByRole('heading', { name: 'Vamos começar!' });
}
function fillDetails(phone = '45999991234') {
  fireEvent.change(screen.getByLabelText(/Seu nome/), { target: { value: 'Pessoa' } });
  fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: phone } });
  fireEvent.change(screen.getByLabelText(/Crie uma senha/), { target: { value: 'Senha-Segura-2026!' } });
}
const rejectEmail = (message: string) => new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados.', { fieldErrors: [{ path: 'email', message }] });
const smsSettings = () => { publicSettings = { signupEnabled: true, googleLoginEnabled: true, smsVerificationEnabled: true }; };
const challenge = (extra: Record<string, unknown> = {}) => ({ token: 'x'.repeat(43), email: 'pessoa@example.com', phone: '45999991234', channel: 'SMS', expiresAt: minutes(15), resendAt: minutes(-1), ...extra });
const resetChallenge = (channel: 'EMAIL' | 'SMS', resendIn = 1) => ({ token: 'r'.repeat(43), channel, expiresAt: minutes(15), resendAt: minutes(resendIn) });

it('cadastro em três etapas: e-mail, dados (só identidade) e código, sem envio concorrente', async () => {
  open('/signup?plan=VIP&cycle=YEARLY');
  expect(await screen.findByRole('heading', { name: 'Crie sua conta no Orvya' })).toBeTruthy();
  await startSignup();
  expect(screen.getByText('Etapa 2 de 3')).toBeTruthy();
  expect(screen.getByRole('complementary', { name: 'Notícias do Orvya' })).toBeTruthy();
  expect(screen.getByText('pessoa@example.com')).toBeTruthy();
  expect(screen.queryByLabelText(/Nome do escritório/)).toBeNull();
  expect(screen.queryByRole('checkbox', { name: 'Feminino' })).toBeNull();
  fillDetails('+55 45 99999-1234');
  expect((screen.getByLabelText(/^Celular/) as HTMLInputElement).value).toBe('(45) 99999-1234');
  const form = screen.getByRole('button', { name: 'Próximo' }).closest('form')!;
  fireEvent.submit(form); fireEvent.submit(form);
  await screen.findByRole('heading', { name: 'Confirme seu e-mail' });
  expect(screen.getByText('Etapa 3 de 3')).toBeTruthy();
  expect(screen.getByRole('complementary', { name: 'Notícias do Orvya' })).toBeTruthy();
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith('/auth/signup', { name: 'Pessoa', email: 'pessoa@example.com', phone: '45999991234', password: 'Senha-Segura-2026!' });
  fireEvent.change(screen.getByLabelText(/Código de confirmação/), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar e acessar' }));
  await screen.findByText('Concluído');
  expect(sessionStorage.getItem('orvya.signup.verification')).toBeNull();
});

it('etapa do e-mail confere o endereço sem chamar a API, e voltar preserva e-mail e dados', async () => {
  open('/signup');
  fireEvent.click(await screen.findByRole('button', { name: 'Começar agora' }));
  expect(screen.getByText('Informe seu e-mail.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'pessoa@' } });
  fireEvent.click(screen.getByRole('button', { name: 'Começar agora' }));
  expect(screen.getByText('Informe um e-mail válido.')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
  await startSignup(' Pessoa@Example.com ');
  expect(screen.getByText('pessoa@example.com')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Seu nome/), { target: { value: 'Pessoa' } });
  fireEvent.click(screen.getByRole('button', { name: 'Usar um endereço de e-mail diferente' }));
  expect(((await screen.findByLabelText(/E-mail/)) as HTMLInputElement).value).toBe('pessoa@example.com');
  fireEvent.click(screen.getByRole('button', { name: 'Começar agora' }));
  expect(((await screen.findByLabelText(/Seu nome/)) as HTMLInputElement).value).toBe('Pessoa');
  expect(api.post).not.toHaveBeenCalled();
});

it('e-mail de conta existente leva ao "Bem-vindo(a) de volta!", com login e recuperação de senha', async () => {
  vi.mocked(api.post).mockRejectedValueOnce(rejectEmail('Este e-mail já possui cadastro. Entre com sua senha.'));
  open('/signup');
  await startSignup();
  fillDetails();
  fireEvent.click(screen.getByRole('button', { name: 'Próximo' }));
  await screen.findByRole('heading', { name: 'Bem-vindo(a) de volta!' });
  expect(screen.getByRole('link', { name: 'Esqueci minha senha' }).getAttribute('href')).toBe('/forgot-password');
  fireEvent.click(screen.getByRole('link', { name: 'Continuar para o login' }));
  expect(await screen.findByText('Tela de login pessoa@example.com')).toBeTruthy();
});

it('"Usar um endereço de e-mail diferente" no "Bem-vindo(a) de volta!" recomeça pelo e-mail', async () => {
  vi.mocked(api.post).mockRejectedValueOnce(rejectEmail('Este e-mail já possui cadastro. Entre com sua senha.'));
  open('/signup');
  await startSignup();
  fillDetails();
  fireEvent.click(screen.getByRole('button', { name: 'Próximo' }));
  await screen.findByRole('heading', { name: 'Bem-vindo(a) de volta!' });
  fireEvent.click(screen.getByRole('button', { name: 'Usar um endereço de e-mail diferente' }));
  expect(((await screen.findByLabelText(/E-mail/)) as HTMLInputElement).value).toBe('');
});

it('convite pendente volta à etapa do e-mail com o aviso no campo', async () => {
  vi.mocked(api.post).mockRejectedValueOnce(rejectEmail('Este e-mail tem um convite pendente. Use o link do convite recebido por e-mail para criar seu acesso.'));
  open('/signup');
  await startSignup();
  fillDetails();
  fireEvent.click(screen.getByRole('button', { name: 'Próximo' }));
  expect(await screen.findByText(/convite pendente/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Começar agora' })).toBeTruthy();
  expect((screen.getByLabelText(/E-mail/) as HTMLInputElement).value).toBe('pessoa@example.com');
  expect(screen.getByLabelText(/E-mail/).getAttribute('aria-invalid')).toBe('true');
});

it('título traz o teste grátis e só promete "sem cartão" quando o cartão não é exigido', async () => {
  publicSettings = { signupEnabled: true, offer: { trialEnabled: true, trialDays: 14 } };
  open('/signup');
  expect(await screen.findByRole('heading', { name: 'Experimente o Orvya gratuitamente' })).toBeTruthy();
  expect(screen.getByText('14 dias grátis, sem exigência de cartão de crédito.')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Cadastrar com o Google' })).toBeNull();
  cleanup();
  publicSettings = { signupEnabled: true, offer: { trialEnabled: true, trialDays: 14, cardRequiredForTrial: true } };
  open('/signup');
  expect(await screen.findByText('14 dias grátis.')).toBeTruthy();
  expect(screen.queryByText(/sem exigência de cartão/)).toBeNull();
});

it('cadastro desligado mostra o aviso e o acesso', async () => {
  publicSettings = { signupEnabled: false };
  open('/signup');
  expect(await screen.findByText(/cadastro de novos escritórios está indisponível/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Começar agora' })).toBeNull();
  expect(screen.getAllByRole('link', { name: 'Entrar' }).length).toBeGreaterThan(0);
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

it('envia a origem que chegou pela URL e o "Como conheceu" opcional no cadastro', async () => {
  window.history.replaceState(null, '', '/signup?gclid=TESTE&utm_source=Google&utm_campaign=Software%20Juridico');
  open('/signup');
  await startSignup();
  fillDetails();
  fireEvent.change(screen.getByLabelText(/Como conheceu o Orvya/), { target: { value: 'OTHER' } });
  fireEvent.click(screen.getByRole('button', { name: 'Próximo' }));
  expect(await screen.findByText('Conte como conheceu o Orvya.')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Conte como foi/), { target: { value: 'Palestra na subseção' } });
  fireEvent.click(screen.getByRole('button', { name: 'Próximo' }));
  await screen.findByRole('heading', { name: 'Confirme seu e-mail' });
  expect(api.post).toHaveBeenCalledWith('/auth/signup', expect.objectContaining({
    attribution: { sources: ['OTHER'], other: 'Palestra na subseção' },
    origin: expect.objectContaining({ gclid: 'TESTE', utm_source: 'google', utm_campaign: 'software-juridico', lp: '/signup' }),
  }));
});

it('Google usa a identidade verificada, começa nos dados e acessa sem pesquisa obrigatória', async () => {
  vi.mocked(api.post).mockResolvedValue({ redirectTo: '/done' });
  open('/signup?google=1');
  await waitFor(() => expect((screen.getByLabelText(/Seu nome/) as HTMLInputElement).value).toBe('Pessoa Google'));
  expect(screen.getByText('Etapa 2 de 2')).toBeTruthy();
  expect(screen.getByText('pessoa@example.com')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Criar conta e acessar' }));
  expect(await screen.findByText('Informe seu celular.')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '45999991234' } });
  fireEvent.click(screen.getByRole('button', { name: 'Criar conta e acessar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenCalledWith('/auth/google/signup', { name: 'Pessoa Google', phone: '45999991234' });
});

it('retoma a confirmação após recarregar e permite corrigir o e-mail e reenviar', async () => {
  sessionStorage.setItem('orvya.signup.verification', JSON.stringify({ token: 'x'.repeat(43), email: 'errado@example.com', expiresAt: minutes(15), resendAt: minutes(-1) }));
  open('/signup');
  await screen.findByRole('heading', { name: 'Confirme seu e-mail' });
  fireEvent.click(screen.getByRole('button', { name: 'Corrigir e-mail' }));
  fireEvent.change(screen.getByLabelText(/E-mail correto/), { target: { value: 'pessoa@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e reenviar código' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/signup/resend', { token: 'x'.repeat(43), email: 'pessoa@example.com' }));
  await screen.findByText('Enviamos um novo código. Verifique também a caixa de spam.');
  fireEvent.click(screen.getByRole('button', { name: 'Reenviar código' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/signup/resend', { token: 'x'.repeat(43) }));
});

it('"Usar um endereço de e-mail diferente" na etapa do código descarta o cadastro', async () => {
  sessionStorage.setItem('orvya.signup.verification', JSON.stringify({ token: 'x'.repeat(43), email: 'pessoa@example.com', expiresAt: minutes(15), resendAt: minutes(-1) }));
  open('/signup');
  await screen.findByRole('heading', { name: 'Confirme seu e-mail' });
  fireEvent.click(screen.getByRole('button', { name: 'Usar um endereço de e-mail diferente' }));
  expect(await screen.findByRole('button', { name: 'Começar agora' })).toBeTruthy();
  expect(sessionStorage.getItem('orvya.signup.verification')).toBeNull();
});

it('com o SMS+ ligado, o cadastro confirma pelo código do SMS e permite alterar o celular', async () => {
  smsSettings();
  vi.mocked(api.post).mockImplementation(async (url, body) => url.endsWith('/verify') ? { redirectTo: '/done' } : challenge(url.endsWith('/resend') && (body as { phone?: string })?.phone ? { phone: (body as { phone: string }).phone } : {}) as never);
  open('/signup');
  await startSignup();
  expect(await screen.findByText('Com DDD. Enviaremos por SMS o código que confirma seu cadastro.')).toBeTruthy();
  fillDetails();
  fireEvent.click(screen.getByRole('button', { name: 'Próximo' }));
  await screen.findByRole('heading', { name: 'Confirme seu celular' });
  const lead = () => screen.getByText(/Enviamos um código de 6 dígitos por SMS para/);
  expect(lead().textContent).toContain('(45) 99999-1234');
  fireEvent.click(screen.getByRole('button', { name: 'Alterar celular' }));
  fireEvent.change(screen.getByLabelText(/Celular correto/), { target: { value: '(45) 98888-7777' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e reenviar código' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/signup/resend', { token: 'x'.repeat(43), phone: '45988887777' }));
  await screen.findByText('Enviamos um novo código por SMS.');
  expect(lead().textContent).toContain('(45) 98888-7777');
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
  await screen.findByText('Etapa 2 de 3');
  fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '45999991234' } });
  fireEvent.click(screen.getByRole('button', { name: 'Próximo' }));
  await screen.findByRole('heading', { name: 'Confirme seu celular' });
  expect(api.post).toHaveBeenCalledWith('/auth/google/signup', { name: 'Pessoa Google', phone: '45999991234' });
  expect(JSON.parse(sessionStorage.getItem('orvya.signup.verification') ?? '{}').channel).toBe('SMS');
});

it('recuperação de senha em três etapas por SMS: e-mail, código e nova senha', async () => {
  smsSettings();
  vi.mocked(api.post).mockImplementation(async (url) => url === '/auth/forgot-password' ? resetChallenge('SMS') as never : undefined as never);
  open('/forgot-password');
  expect(screen.getByText('Etapa 1 de 3')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'pessoa@example.com' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Receber código por SMS' }));
  await screen.findByRole('heading', { name: 'Digite o código' });
  expect(api.post).toHaveBeenCalledWith('/auth/forgot-password', { email: 'pessoa@example.com', channel: 'SMS' });
  expect(screen.getByRole('button', { name: 'Reenviar código' })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
  expect(screen.getByText('Informe o código de seis dígitos.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^Código/), { target: { value: '12a3456' } });
  expect((screen.getByLabelText(/^Código/) as HTMLInputElement).value).toBe('123456');
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
  await screen.findByRole('heading', { name: 'Criar nova senha' });
  expect(screen.getByText('Etapa 3 de 3')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^Nova senha/), { target: { value: 'Senha-Nova-2026!' } });
  fireEvent.change(screen.getByLabelText(/Confirmar senha/), { target: { value: 'Senha-Nova-2026!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
  expect(await screen.findByText('Tela de login pessoa@example.com')).toBeTruthy();
  expect(api.post).toHaveBeenCalledWith('/auth/reset-password/code', { token: 'r'.repeat(43), code: '123456', password: 'Senha-Nova-2026!' });
});

it('sem o SMS+, a recuperação envia o código só por e-mail e confere o e-mail antes', async () => {
  vi.mocked(api.post).mockResolvedValue(resetChallenge('EMAIL', -1));
  open('/forgot-password');
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/public/settings', undefined, expect.anything()));
  expect(screen.queryByRole('button', { name: 'Receber código por SMS' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código por e-mail' }));
  expect(screen.getByText('Informe o e-mail da sua conta.')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: 'pessoa@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código por e-mail' }));
  await screen.findByRole('heading', { name: 'Digite o código' });
  expect(api.post).toHaveBeenCalledWith('/auth/forgot-password', { email: 'pessoa@example.com', channel: 'EMAIL' });
  expect(screen.queryByRole('button', { name: 'Receber por e-mail' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Corrigir e-mail' }));
  expect((screen.getByLabelText(/E-mail/) as HTMLInputElement).value).toBe('pessoa@example.com');
});

it('código recusado ao salvar volta à etapa do código com o aviso, sem perder a senha digitada', async () => {
  vi.mocked(api.post).mockImplementation(async (url) => url === '/auth/forgot-password' ? resetChallenge('EMAIL') as never : undefined as never);
  open({ pathname: '/forgot-password', state: { email: 'pessoa@example.com' } });
  expect((screen.getByLabelText(/E-mail/) as HTMLInputElement).value).toBe('pessoa@example.com');
  fireEvent.click(screen.getByRole('button', { name: 'Enviar código por e-mail' }));
  await screen.findByRole('heading', { name: 'Digite o código' });
  fireEvent.change(screen.getByLabelText(/^Código/), { target: { value: '111111' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
  await screen.findByRole('heading', { name: 'Criar nova senha' });
  fireEvent.change(screen.getByLabelText(/^Nova senha/), { target: { value: 'Senha-Nova-2026!' } });
  fireEvent.change(screen.getByLabelText(/Confirmar senha/), { target: { value: 'Senha-Nova-2026!' } });
  // A API responde a mesma recusa para código errado, vencido, usado ou de e-mail sem conta (não revela a conta).
  const recusa = 'Código inválido ou expirado. Confira os seis dígitos ou solicite um novo código.';
  vi.mocked(api.post).mockRejectedValueOnce(new ApiError(422, 'RESET_CODE_INVALID', recusa));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
  await screen.findByRole('heading', { name: 'Digite o código' });
  expect(screen.getByText(recusa)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^Código/), { target: { value: '222222' } });
  expect(screen.queryByText(recusa)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
  await screen.findByRole('heading', { name: 'Criar nova senha' });
  expect((screen.getByLabelText(/^Nova senha/) as HTMLInputElement).value).toBe('Senha-Nova-2026!');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
  expect(await screen.findByText('Tela de login pessoa@example.com')).toBeTruthy();
  expect(api.post).toHaveBeenLastCalledWith('/auth/reset-password/code', { token: 'r'.repeat(43), code: '222222', password: 'Senha-Nova-2026!' });
});

it('nova senha pelo link do e-mail valida o tamanho e volta ao login', async () => {
  vi.mocked(api.post).mockResolvedValue(undefined as never);
  open('/reset-password/token-do-link');
  fireEvent.change(screen.getByLabelText(/^Nova senha/), { target: { value: 'curta' } });
  fireEvent.change(screen.getByLabelText(/Confirmar senha/), { target: { value: 'curta' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar senha' }));
  expect(await screen.findByText('A senha deve ter pelo menos 6 caracteres.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^Nova senha/), { target: { value: 'Senha-Nova-2026!' } });
  fireEvent.change(screen.getByLabelText(/Confirmar senha/), { target: { value: 'Senha-Nova-2026!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar senha' }));
  expect(await screen.findByText(/Tela de login/)).toBeTruthy();
  expect(api.post).toHaveBeenCalledWith('/auth/reset-password', { token: 'token-do-link', password: 'Senha-Nova-2026!' });
});
