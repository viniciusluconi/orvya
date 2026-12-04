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
  models: { CAPTAIN: [], CHATGPT: [], CLAUDE: ['claude-opus-5-5', 'claude-sonnet-5-5'] },
  features: { editor: true, publications: true, matters: true, copilot: false },
  members: 'ALL',
  monthlyActionLimit: null,
  ready: true,
  captainReady: true,
  claude: { connected: false, last4: null, checkedAt: null },
  chatgpt: { available: true, simulated: false, connected: false, email: null, plan: null, connectedBy: null, connectedAt: null },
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

it('mostra as três contas de IA, a franquia do Captain e o uso do mês', async () => {
  open();
  expect(await screen.findByText('A IA do Orvya, incluída no plano')).toBeTruthy();
  expect(screen.getByText('Pela sua assinatura do ChatGPT')).toBeTruthy();
  expect(screen.getByText('Pela chave de API da Anthropic')).toBeTruthy();
  expect(screen.getByText(/O plano inclui 100 ações do Captain por mês/)).toBeTruthy();
  expect(screen.getByText('Em uso')).toBeTruthy();
  expect(await screen.findByText('Ana Souza')).toBeTruthy();
});

it('confere e salva a chave do Claude sem devolver a chave para a tela', async () => {
  open();
  await screen.findByText('Pela chave de API da Anthropic');
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, claude: { connected: true, last4: 'abcd', checkedAt: '2026-12-03T12:00:00Z' } } as never);
  fireEvent.change(screen.getByLabelText('Chave de API'), { target: { value: ' sk-ant-teste-abcd ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar chave' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account/claude-key', { apiKey: 'sk-ant-teste-abcd' }));
  expect(await screen.findByText('abcd')).toBeTruthy();
  expect((screen.getByLabelText('Trocar a chave') as HTMLInputElement).value).toBe('');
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
  expect(await screen.findByText(/Conectado como ana@example.test · Plus/)).toBeTruthy();
});

it('avisa que a conexão com o ChatGPT é simulada', async () => {
  open({ chatgpt: { ...ACCOUNT.chatgpt, simulated: true } });
  expect(await screen.findByText(/Modo simulado: a autorização acontece dentro do próprio Orvya/)).toBeTruthy();
});

it('relê a conta ao voltar para a aba depois de autorizar na outra janela', async () => {
  open({ chatgpt: { ...ACCOUNT.chatgpt, simulated: true } });
  await screen.findByText('Pela sua assinatura do ChatGPT');
  vi.spyOn(window, 'open').mockReturnValue(null);
  vi.spyOn(api, 'post').mockResolvedValue({ url: 'http://localhost/api/v1/captain/chatgpt/simulado/authorize?client_id=orvya-captain-simulado&state=st-2' } as never);
  fireEvent.click(screen.getByRole('button', { name: 'Continuar com ChatGPT' }));
  await screen.findByLabelText('Código de autorização');
  const get = vi.mocked(api.get);
  get.mockImplementation(async (path: string) => {
    if (path === '/captain/usage') return { month: '2026-12', byFeature: {}, byUser: [], failed: 0 } as never;
    return { ...ACCOUNT, provider: 'CHATGPT', chatgpt: { ...ACCOUNT.chatgpt, simulated: true, connected: true, email: 'chatgpt.simulado@orvya.test', plan: 'plus' } } as never;
  });
  fireEvent.focus(window);
  expect(await screen.findByText(/Conectado como chatgpt.simulado@orvya.test · Plus/)).toBeTruthy();
  expect(screen.getByText(/Conexão simulada para demonstração/)).toBeTruthy();
});

it('conclui a volta do ChatGPT pela querystring e volta para Configurações › Captain', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ ...ACCOUNT, chatgpt: { ...ACCOUNT.chatgpt, connected: true } } as never);
  open({}, '/app/config/captain/chatgpt?code=cod-9&state=st-9');
  await waitFor(() => expect(post).toHaveBeenCalledWith('/captain/account/chatgpt/finish', { code: 'cod-9', state: 'st-9' }));
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/app/config/captain'));
});

it('sem o Captain no plano, explica em vez de mostrar as contas', async () => {
  open({ available: false });
  expect(await screen.findByText(/não está disponível no plano do escritório/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Continuar com ChatGPT' })).toBeNull();
});
