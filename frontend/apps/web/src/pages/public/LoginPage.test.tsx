import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
const agenda = { id: 'agenda', title: 'Agenda do escritório', category: 'NEWS', body: 'Confira seus compromissos.', publishedAt: '2026-11-22T12:00:00.000Z' };
const release = { ...agenda, id: 'release-1.6.1', title: 'Orvya 1.6.1', category: 'RELEASE', version: '1.6.1', body: `${'Melhorias na interface. '.repeat(60)}Fim das notas.`, changes: ['Novo filtro da agenda', 'Ajustes na busca'] };
const settings = ({ sms = true, google = true } = {}) => vi.mocked(api.get).mockImplementation(async (url, query) => {
  if (url === '/public/settings') return { signupEnabled: true, googleLoginEnabled: google, smsVerificationEnabled: sms } as never;
  if (url === '/version') return { version: '1.1.4' } as never;
  if (url === '/public/news' && query?.category === 'GUIDE') return { items: [], nextCursor: null } as never;
  if (url === '/public/news' && query?.category === 'RELEASE') return { items: [release], nextCursor: null } as never;
  if (url === '/public/news') return query?.cursor
    ? { items: [{ ...agenda, id: 'anterior', title: 'Notícia anterior' }], nextCursor: null } as never
    : { items: [agenda], nextCursor: 'anteriores' } as never;
  throw new Error('GET inesperado ' + url);
});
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
function Recovery() {
  const location = useLocation();
  return <p>Recuperar senha de {(location.state as { email?: string } | null)?.email || 'ninguém'}</p>;
}
function open(entry: string | { pathname: string; state?: unknown } = '/login') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  render(<QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={[entry]}><Routes>
    <Route path="/login" element={<LoginPage />} /><Route path="/done" element={<p>Concluído</p>} /><Route path="/forgot-password" element={<Recovery />} /><Route path="*" element={<Destination />} />
  </Routes></MemoryRouter></FeedbackProvider></QueryClientProvider>);
}
function typeEmail(value = email) { fireEvent.change(screen.getByLabelText('E-mail'), { target: { value } }); }
function typePassword(value = 'Senha-Segura-2026!') { fireEvent.change(screen.getByLabelText('Senha'), { target: { value } }); }
const follows = (a: HTMLElement, b: HTMLElement) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
async function requestCode() {
  open(); typeEmail();
  fireEvent.click(await screen.findByRole('button', { name: 'Receber código por SMS' }));
  await screen.findByRole('heading', { name: 'Código de acesso' });
}

it('tela inicial pede e-mail e senha e, abaixo do OU, oferece código por SMS e Google', async () => {
  open();
  await screen.findByText('Versão 1.1.4');
  expect(await screen.findByRole('heading', { name: 'Agenda do escritório' })).toBeTruthy();
  const news = screen.getByRole('complementary', { name: 'Notícias do Orvya' });
  expect(news.contains(screen.getByText('Confira seus compromissos.'))).toBe(true);
  expect(news.querySelector('[data-slot="badge"][data-category="NEWS"] [data-symbol="rocket_launch"]')).toBeTruthy();
  const entrar = screen.getByRole('button', { name: 'Entrar' });
  const sms = await screen.findByRole('button', { name: 'Receber código por SMS' });
  const google = screen.getByRole('button', { name: 'Fazer login com o Google' });
  const or = screen.getByText('OU');
  expect(screen.getByLabelText('E-mail')).toBeTruthy();
  expect(follows(screen.getByLabelText('E-mail'), screen.getByLabelText('Senha'))).toBe(true);
  expect(follows(screen.getByLabelText('Senha'), entrar)).toBe(true);
  expect(follows(entrar, or) && follows(or, sms) && follows(sms, google)).toBe(true);
  expect(screen.getByRole('link', { name: 'Esqueceu sua senha?' }).getAttribute('href')).toBe('/forgot-password');
  expect(screen.queryByText(/link de acesso/i)).toBeNull();
  expect(screen.getByRole('link', { name: 'Cadastre-se grátis' }).getAttribute('href')).toBe('/signup');
  expect(screen.getByRole('link', { name: 'Termos de Uso' })).toBeTruthy();
});

it('entra com e-mail e senha e a opção manter conectado', async () => {
  open(); typeEmail(); typePassword();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Manter conectado' }));
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenCalledWith('/auth/login', { email, password: 'Senha-Segura-2026!', remember: true });
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('lê as notícias anteriores e mantém os campos de login preenchidos', async () => {
  open();
  typeEmail();
  fireEvent.click(await screen.findByRole('button', { name: agenda.title }));
  const article = await screen.findByRole('dialog', { name: agenda.title });
  expect(within(article).getByText(agenda.body)).toBeTruthy();
  fireEvent.click(within(article).getByRole('button', { name: 'Acesse o Histórico' }));
  const history = await screen.findByRole('dialog', { name: 'Histórico de notícias' });
  fireEvent.click(await within(history).findByRole('button', { name: 'Ver notícias anteriores' }));
  expect(await within(history).findByRole('heading', { name: 'Notícia anterior' })).toBeTruthy();
  expect(within(history).queryByRole('button', { name: 'Ver notícias anteriores' })).toBeNull();
  const previous = within(history).getByRole('button', { name: 'Notícia anterior' });
  previous.focus();
  fireEvent.click(previous);
  const reader = within(await screen.findByRole('dialog', { name: 'Notícia anterior' }));
  fireEvent.click(reader.getByRole('button', { name: 'Voltar ao histórico' }));
  await waitFor(() => expect(document.activeElement).toBe(previous));
  fireEvent.click(within(history).getByRole('button', { name: 'Fechar' }));
  expect(screen.getByLabelText('E-mail')).toHaveProperty('value', email);
});

it('filtra as publicações por categoria e permite limpar um filtro vazio', async () => {
  open();
  await screen.findByRole('heading', { name: agenda.title });
  fireEvent.click(screen.getByRole('button', { name: 'Filtrar notícias por categoria' }));
  const options = await screen.findByRole('dialog', { name: 'Categorias de notícias' });
  fireEvent.change(within(options).getByRole('searchbox'), { target: { value: 'orientacao' } });
  expect(within(options).queryByRole('button', { name: 'Novidade' })).toBeNull();
  fireEvent.click(within(options).getByRole('button', { name: 'Orientação' }));
  expect(await screen.findByRole('heading', { name: 'Nenhuma notícia nesta categoria' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: agenda.title })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Limpar filtro de notícias' }));
  expect(await screen.findByRole('heading', { name: agenda.title })).toBeTruthy();
});

it('distingue falha de vazio e tenta carregar as notícias de novo sem apagar o e-mail', async () => {
  const load = vi.mocked(api.get).getMockImplementation()!;
  let fail = true;
  vi.mocked(api.get).mockImplementation(async (...args) => {
    if (fail && args[0] === '/public/news') throw new Error('Falha de rede');
    return load(...args);
  });
  open();
  typeEmail();
  const news = within(screen.getByRole('complementary', { name: 'Notícias do Orvya' }));
  const alert = await news.findByRole('alert');
  expect(alert.textContent).toContain('Não foi possível carregar as notícias.');
  expect(news.queryByText('Nenhuma notícia publicada no momento')).toBeNull();
  fail = false;
  fireEvent.click(within(alert).getByRole('button', { name: 'Tentar novamente' }));
  expect(await news.findByRole('button', { name: agenda.title })).toBeTruthy();
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'E-mail' }).value).toBe(email);
});

it('abre a leitura completa das notas e da lista de alterações de uma versão', async () => {
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Filtrar notícias por categoria' }));
  const categories = await screen.findByRole('dialog', { name: 'Categorias de notícias' });
  fireEvent.click(within(categories).getByRole('button', { name: 'Versão do app' }));
  fireEvent.click(await screen.findByRole('button', { name: release.title }));
  const reader = within(await screen.findByRole('dialog', { name: release.title }));
  expect(reader.getByRole('heading', { name: 'Notas da revisão' })).toBeTruthy();
  expect(reader.getByText(/Fim das notas\./)).toBeTruthy();
  expect(reader.getByRole('heading', { name: 'Alterações realizadas' })).toBeTruthy();
  expect(reader.getAllByRole('listitem').map(item => item.textContent)).toEqual(release.changes);
});

it('confere e-mail e senha antes de enviar e mostra a recusa da API na senha', async () => {
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  expect(screen.getByText('Informe seu e-mail.')).toBeTruthy();
  expect(screen.getByText('Informe sua senha.')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText('E-mail'));
  typeEmail('pessoa@');
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  expect(screen.getByText('Informe um e-mail válido.')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
  typeEmail(); typePassword('senha-errada');
  expect(screen.queryByRole('alert')).toBeNull();
  vi.mocked(api.post).mockRejectedValueOnce(new ApiError(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos.'));
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  expect((await screen.findByRole('alert')).textContent).toContain('E-mail ou senha inválidos.');
  expect(screen.getByLabelText('Senha').getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByLabelText('Senha').getAttribute('aria-describedby')).toBe('login-error');
});

it('código por SMS usa o e-mail digitado e, sem ele, pede o e-mail sem chamar a API', async () => {
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Receber código por SMS' }));
  expect(screen.getByText('Informe seu e-mail para receber o código por SMS.')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText('E-mail'));
  expect(api.post).not.toHaveBeenCalled();
  typeEmail(); typePassword();
  fireEvent.click(screen.getByRole('button', { name: 'Receber código por SMS' }));
  await screen.findByRole('heading', { name: 'Código de acesso' });
  expect(api.post).toHaveBeenCalledWith('/auth/login/code', { email });
  expect(api.post).toHaveBeenCalledTimes(1);
});

it('envia o código por SMS, bloqueia reenvio durante a contagem e confirma com seis dígitos', async () => {
  await requestCode();
  expect(screen.getByText(/enviamos um código de seis dígitos por SMS/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Reenviar código' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toContain('Tente reenviar em');
  expect((screen.getByLabelText('E-mail') as HTMLInputElement).readOnly).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: 'Código de acesso' }), { target: { value: '12a3456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenCalledWith('/auth/login/code/verify', { token: 'x'.repeat(43), code: '123456', remember: false });
});

it('mostra erro do código e permite corrigir sem descartar o desafio', async () => {
  await requestCode();
  vi.mocked(api.post).mockRejectedValueOnce(new ApiError(422, 'LOGIN_CODE_INVALID', 'Código inválido ou expirado.'));
  fireEvent.change(screen.getByRole('textbox', { name: 'Código de acesso' }), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toContain('Código inválido');
  fireEvent.change(screen.getByRole('textbox', { name: 'Código de acesso' }), { target: { value: '654321' } });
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
  fireEvent.change(screen.getByRole('textbox', { name: 'Código de acesso' }), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenLastCalledWith('/auth/login/code/verify', { token: 'y'.repeat(43), code: '123456', remember: false });
});

it('voltar do código reabre e-mail e senha com o e-mail preservado', async () => {
  await requestCode();
  fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
  expect((screen.getByLabelText('E-mail') as HTMLInputElement).value).toBe(email);
  expect((screen.getByLabelText('Senha') as HTMLInputElement).value).toBe('');
  expect(screen.getByRole('button', { name: 'Receber código por SMS' })).toBeTruthy();
});

it('sem o SMS+ ligado, não oferece o código por SMS; sem SMS+ nem Google, some o OU', async () => {
  settings({ sms: false });
  open();
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/public/settings', undefined, expect.anything()));
  expect(await screen.findByRole('button', { name: 'Fazer login com o Google' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Receber código por SMS' })).toBeNull();
  cleanup();
  settings({ sms: false, google: false });
  open();
  await screen.findByText('Versão 1.1.4');
  expect(screen.queryByText('OU')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Fazer login com o Google' })).toBeNull();
  typeEmail(); typePassword();
  fireEvent.submit(screen.getByRole('form', { name: 'Entrar no Orvya' }));
  await screen.findByText('Concluído');
});

it('e-mail trazido do cadastro preenche o campo, foca a senha e segue para a recuperação', async () => {
  open({ pathname: '/login', state: { email } });
  expect((screen.getByLabelText('E-mail') as HTMLInputElement).value).toBe(email);
  expect(document.activeElement).toBe(screen.getByLabelText('Senha'));
  fireEvent.click(screen.getByRole('link', { name: 'Esqueceu sua senha?' }));
  expect(await screen.findByText(`Recuperar senha de ${email}`)).toBeTruthy();
});

it('link antigo de acesso por e-mail sai do endereço e não abre sessão', async () => {
  open(`/login#access=${'t'.repeat(43)}.${'s'.repeat(43)}`);
  expect(await screen.findByLabelText('E-mail')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Código de acesso' })).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

it.each(['/portal/payments?status=pending#invoice', '/superadmin/ops/servers?view=all', '/app?view=week', '/app/matters/example?tab=history#movement'])('recupera o destino interno %s após autenticar', async (next) => {
  open(`/login?next=${encodeURIComponent(next)}`); typeEmail(); typePassword();
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText(`Destino: ${next}`);
});
it.each(['https://example.com', '//example.com', '/app/\\example.com', '/app/%2fexample.com'])('ignora destino inválido %s e usa o retorno da API', async (next) => {
  open(`/login?next=${encodeURIComponent(next)}`); typeEmail(); typePassword();
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByText('Concluído');
});
