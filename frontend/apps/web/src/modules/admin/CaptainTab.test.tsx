import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { CaptainAccountView } from '@/modules/captain/api';
import CaptainTab from './CaptainTab';

const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

const ACCOUNT: CaptainAccountView = {
  available: true,
  providers: { CAPTAIN: true, CHATGPT: true, CLAUDE: true },
  provider: 'CAPTAIN',
  model: null,
  effort: null,
  efforts: { CAPTAIN: ['medium'], CHATGPT: ['low', 'medium', 'high'], CLAUDE: ['low', 'medium', 'high', 'xhigh', 'max'] },
  defaultEffort: 'medium',
  models: { CAPTAIN: [], CHATGPT: [], CLAUDE: ['claude-opus-5-5', 'claude-sonnet-5-5'] },
  features: { editor: true, publications: true, matters: true, copilot: false },
  members: 'ALL',
  monthlyActionLimit: null,
  ready: true,
  captainReady: true,
  claude: { connected: false, last4: null, checkedAt: null, kind: null, codeTokenAvailable: true, serverLogin: false },
  chatgpt: { available: true, codexAvailable: true, serverLogin: false, via: null, connected: false, email: null, plan: null, connectedBy: null, connectedAt: null },
  usage: { month: '2026-12', actions: 12, captainActions: 12, includedActions: 100, extraActions: 0, extraActionCents: 20 },
  lastError: null,
  lastErrorAt: null,
};

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname}{l.search}</p>;
}

function open(account: Partial<CaptainAccountView> = {}, entry = '/app/config/captain') {
  vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    if (path === '/captain/usage') return { month: '2026-12', byFeature: { EDITOR: 10, COPILOT: 2 }, byUser: [{ userId: 'u1', name: 'Ana Souza', actions: 12 }], failed: 0 } as never;
    return { ...ACCOUNT, ...account } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <FeedbackProvider>
          <Routes><Route path="/app/config/:tab/*" element={<><CaptainTab /><Where /></>} /></Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('mostra as três contas de IA, a franquia do Amicus e o uso do mês', async () => {
  open();
  expect(await screen.findByText('A IA do Orvya, incluída no plano')).toBeTruthy();
  expect(screen.getByText('Pela sua assinatura do ChatGPT')).toBeTruthy();
  expect(screen.getByText('Pela sua assinatura do Claude')).toBeTruthy();
  expect(screen.getByText(/Seu plano inclui 100 ações do Amicus por mês/)).toBeTruthy();
  expect(screen.getByText('Em uso')).toBeTruthy();
  expect(await screen.findByText('Ana Souza')).toBeTruthy();
});

it('mostra o modelo em uso como badge ao lado de "Em uso" e troca o modelo do Claude pelo badge', async () => {
  // O Amicus não mostra modelo nem inteligência: quem escolhe é a plataforma.
  open({ models: { ...ACCOUNT.models, CAPTAIN: ['claude-sonnet-5-5'] } });
  await screen.findByText('A IA do Orvya, incluída no plano');
  expect(screen.queryByText('Claude Sonnet 5.5')).toBeNull();
  expect(screen.queryByText(/Inteligência/)).toBeNull();
  cleanup();
  open({ provider: 'CLAUDE', model: 'claude-opus-5-5', claude: { ...ACCOUNT.claude, connected: true, kind: 'CLAUDE_CODE' } });
  const badge = await screen.findByRole('combobox', { name: 'Modelo do Claude' });
  expect(badge.textContent).toContain('Claude Opus 5.5');
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, provider: 'CLAUDE', model: 'claude-sonnet-5-5' } as never);
  fireEvent.keyDown(badge, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'Claude Sonnet 5.5' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account', { model: 'claude-sonnet-5-5' }));
});

it('a inteligência do Claude fica abaixo do modelo e salva o effort escolhido', async () => {
  open({ provider: 'CLAUDE', model: 'claude-opus-5-5', claude: { ...ACCOUNT.claude, connected: true, kind: 'CLAUDE_CODE' } });
  const effort = await screen.findByRole('combobox', { name: 'Inteligência do Claude' });
  expect(effort.textContent).toContain('Inteligência média');
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, provider: 'CLAUDE', effort: 'high' } as never);
  fireEvent.keyDown(effort, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'Alta' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account', { effort: 'high' }));
});

it('modelo e inteligência só aparecem na conta em uso e conectada; o ChatGPT também escolhe', async () => {
  // Claude em uso, mas sem conexão: sem seletores.
  open({ provider: 'CLAUDE' });
  await screen.findByText('Pela sua assinatura do Claude');
  expect(screen.queryByRole('combobox', { name: 'Modelo do Claude' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: 'Inteligência do Claude' })).toBeNull();
  cleanup();
  // ChatGPT em uso e conectado: modelo e inteligência (até alta).
  open({ provider: 'CHATGPT', models: { ...ACCOUNT.models, CHATGPT: ['gpt-5.1', 'gpt-5.1-codex'] }, chatgpt: { ...ACCOUNT.chatgpt, connected: true, via: 'CODEX', email: 'ana@exemplo.com' } });
  expect((await screen.findByRole('combobox', { name: 'Modelo do ChatGPT' })).textContent).toContain('GPT-5.1');
  const effort = screen.getByRole('combobox', { name: 'Inteligência do ChatGPT' });
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, provider: 'CHATGPT', effort: 'high' } as never);
  fireEvent.keyDown(effort, { key: 'Enter' });
  expect(screen.queryByRole('option', { name: 'Máxima' })).toBeNull();
  fireEvent.click(await screen.findByRole('option', { name: 'Alta' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account', { effort: 'high' }));
});

it('"Toda a equipe" e "Só administradores" são dois checkboxes que se excluem', async () => {
  open();
  const all = await screen.findByRole('checkbox', { name: 'Toda a equipe' });
  const admins = screen.getByRole('checkbox', { name: 'Só administradores' });
  expect([all.getAttribute('aria-checked'), admins.getAttribute('aria-checked')]).toEqual(['true', 'false']);
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, members: 'ADMINS' } as never);
  fireEvent.click(all);
  expect(put).not.toHaveBeenCalled();
  fireEvent.click(admins);
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account', { members: 'ADMINS' }));
});

it('sem campo de chave de API: o Claude conecta só pela assinatura; conectado, mostra "Desconectar do Claude"', async () => {
  open();
  await screen.findByText('Pela sua assinatura do Claude');
  expect(screen.queryByLabelText('Chave de API')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Salvar chave' })).toBeNull();
  cleanup();
  open({ claude: { ...ACCOUNT.claude, connected: true, last4: 'CgAA', kind: 'CLAUDE_CODE' } });
  expect(await screen.findByRole('button', { name: 'Desconectar do Claude' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Conectar com o Claude' })).toBeNull();
  expect(screen.queryByText(/terminado em/)).toBeNull();
});

it('"Desconectar do Amicus" passa o escritório para a conta já conectada, e fica desligado sem outra conta', async () => {
  open({ claude: { ...ACCOUNT.claude, connected: true, kind: 'CLAUDE_CODE' } });
  const leave = await screen.findByRole('button', { name: 'Desconectar do Amicus' });
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, provider: 'CLAUDE', claude: { ...ACCOUNT.claude, connected: true, kind: 'CLAUDE_CODE' } } as never);
  fireEvent.click(leave);
  fireEvent.click(await screen.findByRole('button', { name: 'Desconectar' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account', { provider: 'CLAUDE' }));
  cleanup();
  open();
  // Com dica (title), o botão desabilitado usa aria-disabled para a dica continuar aparecendo.
  expect((await screen.findByRole('button', { name: 'Desconectar do Amicus' })).getAttribute('aria-disabled')).toBe('true');
});

it('"Conectar com o Claude Code" mostra o comando claude setup-token e salva o token colado', async () => {
  open();
  await screen.findByText('Pela sua assinatura do Claude');
  fireEvent.click(screen.getByRole('button', { name: 'Conectar com o Claude' }));
  expect(screen.getByText('claude setup-token')).toBeTruthy();
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, claude: { connected: true, last4: 'QRST', checkedAt: '2026-12-04T12:00:00Z', kind: 'CLAUDE_CODE', codeTokenAvailable: true, serverLogin: false } } as never);
  fireEvent.change(screen.getByLabelText('Token do Claude Code'), { target: { value: ' sk-ant-oat01-teste-QRST ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Conectar' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account/claude-key', { apiKey: 'sk-ant-oat01-teste-QRST' }));
  expect(await screen.findByRole('button', { name: 'Desconectar do Claude' })).toBeTruthy();
  expect(screen.queryByLabelText('Token do Claude Code')).toBeNull();
});

it('"Conectar com o Codex" mostra os comandos e envia o auth.json colado', async () => {
  open();
  await screen.findByText('Pela sua assinatura do ChatGPT');
  fireEvent.click(screen.getByRole('button', { name: 'Conectar com o ChatGPT' }));
  expect(screen.getByText('codex login')).toBeTruthy();
  expect(screen.getByText('cat ~/.codex/auth.json')).toBeTruthy();
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, provider: 'CHATGPT', chatgpt: { ...ACCOUNT.chatgpt, connected: true, via: 'CODEX', email: 'ana@exemplo.com', plan: 'plus' } } as never);
  fireEvent.change(screen.getByLabelText('Conteúdo do auth.json'), { target: { value: ' {"tokens":{"access_token":"x"}} ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Conectar' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account/chatgpt/codex', { auth: '{"tokens":{"access_token":"x"}}' }));
  expect(await screen.findByText(/Conectado pela assinatura ChatGPT como ana@exemplo.com/)).toBeTruthy();
});

it('sem o OAuth aprovado, o Codex continua disponível; sem os dois, aguarda a aprovação', async () => {
  open({ chatgpt: { ...ACCOUNT.chatgpt, available: false } });
  await screen.findByText('Pela sua assinatura do ChatGPT');
  expect(screen.queryByRole('button', { name: 'Continuar com ChatGPT' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Conectar com o ChatGPT' })).toBeTruthy();
});

it('com o login pelo servidor, "Conectar com o Claude" abre o popup com o link e conclui com o código colado', async () => {
  open({ claude: { ...ACCOUNT.claude, serverLogin: true } });
  await screen.findByText('Pela sua assinatura do Claude');
  const login = { id: 'l1', provider: 'CLAUDE', status: 'waiting', url: 'https://claude.ai/oauth/authorize?abc', userCode: null, needsCode: true, error: null };
  const post = vi.spyOn(api, 'post').mockImplementation(async (path: string) => (path.endsWith('/code') ? { login: { ...login, status: 'completing' } } : { login: { ...login, status: 'starting', url: null } }) as never);
  let done = false;
  const get = vi.mocked(api.get);
  const original = get.getMockImplementation();
  get.mockImplementation(async (path: string, ...rest: unknown[]) => {
    if (path === '/captain/account/cli-login/l1') {
      return (done
        ? { login: { ...login, status: 'done' }, account: { ...ACCOUNT, claude: { ...ACCOUNT.claude, connected: true, last4: 'SERV', kind: 'CLAUDE_CODE', checkedAt: '2026-12-04T12:00:00Z' } } }
        : { login }) as never;
    }
    return original!(path, ...(rest as []));
  });
  fireEvent.click(screen.getByRole('button', { name: 'Conectar com o Claude' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/captain/account/cli-login', { provider: 'CLAUDE' }));
  const link = await screen.findByRole('link', { name: 'Abrir o login do Claude' }, { timeout: 4000 });
  expect(link.getAttribute('href')).toBe('https://claude.ai/oauth/authorize?abc');
  fireEvent.change(screen.getByLabelText('Código do Claude'), { target: { value: ' codigo#estado ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/captain/account/cli-login/l1/code', { code: 'codigo#estado' }));
  done = true;
  expect(await screen.findByRole('button', { name: 'Desconectar do Claude' }, { timeout: 5000 })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Abrir o login do Claude' })).toBeNull();
}, 15000);

it('com o login pelo servidor, "Conectar com o ChatGPT" mostra o código do Codex e o link', async () => {
  open({ chatgpt: { ...ACCOUNT.chatgpt, serverLogin: true } });
  await screen.findByText('Pela sua assinatura do ChatGPT');
  const login = { id: 'l2', provider: 'CODEX', status: 'waiting', url: 'https://auth.openai.com/codex/device', userCode: 'ABCD-12345', needsCode: false, error: null };
  vi.spyOn(api, 'post').mockResolvedValue({ login } as never);
  const get = vi.mocked(api.get);
  const original = get.getMockImplementation();
  get.mockImplementation(async (path: string, ...rest: unknown[]) => (path === '/captain/account/cli-login/l2' ? { login } as never : original!(path, ...(rest as []))));
  const del = vi.spyOn(api, 'del').mockResolvedValue({ ok: true } as never);
  fireEvent.click(screen.getByRole('button', { name: 'Conectar com o ChatGPT' }));
  expect(await screen.findByText('ABCD-12345')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Abrir o login do ChatGPT' }).getAttribute('href')).toBe('https://auth.openai.com/codex/device');
  // Fechar o popup cancela o login no servidor.
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  await waitFor(() => expect(del).toHaveBeenCalledWith('/captain/account/cli-login/l2'));
});

it('sem a opção do token, o botão do Claude Code não aparece', async () => {
  open({ claude: { ...ACCOUNT.claude, codeTokenAvailable: false } });
  await screen.findByText('Pela sua assinatura do Claude');
  expect(screen.queryByRole('button', { name: 'Conectar com o Claude' })).toBeNull();
});

it('"Continuar com ChatGPT" abre a autorização e aceita o código colado, com o state da tentativa', async () => {
  open();
  await screen.findByText('Pela sua assinatura do ChatGPT');
  const win = vi.spyOn(window, 'open').mockReturnValue(null);
  const post = vi.spyOn(api, 'post').mockImplementation(async (path: string) => {
    if (path === '/captain/account/chatgpt/start') return { url: 'https://auth.openai.com/oauth/authorize?client_id=x&state=st-1' } as never;
    return { ...ACCOUNT, chatgpt: { ...ACCOUNT.chatgpt, connected: true, email: 'ana@example.test', plan: 'plus', connectedBy: 'Ana Souza', connectedAt: '2026-12-03T12:00:00Z' } } as never;
  });
  fireEvent.click(screen.getByRole('button', { name: 'Continuar com ChatGPT' }));
  await waitFor(() => expect(win).toHaveBeenCalledWith('https://auth.openai.com/oauth/authorize?client_id=x&state=st-1', '_blank', 'noopener'));
  fireEvent.change(await screen.findByLabelText('Código de autorização'), { target: { value: 'cod-123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/captain/account/chatgpt/finish', { code: 'cod-123', state: 'st-1' }));
  expect(await screen.findByText(/Conectado pela assinatura ChatGPT como ana@example.test/)).toBeTruthy();
});

it('relê a conta ao voltar para a aba depois de autorizar na outra janela', async () => {
  open();
  await screen.findByText('Pela sua assinatura do ChatGPT');
  vi.spyOn(window, 'open').mockReturnValue(null);
  vi.spyOn(api, 'post').mockResolvedValue({ url: 'https://auth.openai.com/oauth/authorize?client_id=oaiapp_teste&state=st-2' } as never);
  fireEvent.click(screen.getByRole('button', { name: 'Continuar com ChatGPT' }));
  await screen.findByLabelText('Código de autorização');
  const get = vi.mocked(api.get);
  get.mockImplementation(async (path: string) => {
    if (path === '/captain/usage') return { month: '2026-12', byFeature: {}, byUser: [], failed: 0 } as never;
    return { ...ACCOUNT, provider: 'CHATGPT', chatgpt: { ...ACCOUNT.chatgpt, connected: true, via: 'OAUTH', email: 'ana@example.test', plan: 'plus' } } as never;
  });
  fireEvent.focus(window);
  expect(await screen.findByText(/Conectado pela assinatura ChatGPT como ana@example.test/)).toBeTruthy();
});

it('conclui a volta do ChatGPT pela querystring e volta para Configurações › Amicus', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ ...ACCOUNT, chatgpt: { ...ACCOUNT.chatgpt, connected: true } } as never);
  open({}, '/app/config/captain/chatgpt?code=cod-9&state=st-9');
  await waitFor(() => expect(post).toHaveBeenCalledWith('/captain/account/chatgpt/finish', { code: 'cod-9', state: 'st-9' }));
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/app/config/captain'));
});

it('sem o Amicus no plano, explica em vez de mostrar as contas', async () => {
  open({ available: false });
  expect(await screen.findByText(/não está disponível no plano do escritório/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Continuar com ChatGPT' })).toBeNull();
});
