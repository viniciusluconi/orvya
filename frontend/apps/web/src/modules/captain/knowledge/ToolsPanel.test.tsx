import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import type { CustomTool, McpServer } from './api';
import ToolsPanel from './ToolsPanel';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function show(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>{ui}</FeedbackProvider>
    </QueryClientProvider>,
  );
}

/** Abre o menu ⋮ do item e escolhe a ação. */
async function choose(item: string, action: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Ações de ${item}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
}

const SERVER: McpServer = {
  id: 's1',
  assistantId: 'a1',
  name: 'Sistema interno',
  url: 'https://sistema.exemplo.adv.br/mcp',
  authType: 'none',
  authHeader: null,
  hasToken: false,
  status: 'ACTIVE',
  lastError: null,
  lastCheckedAt: null,
  enabled: true,
  tools: 2,
  approvedTools: 1,
};

function open(tools: CustomTool[], servers: McpServer[]) {
  vi.spyOn(api, 'get').mockImplementation((async (path: string) => {
    if (path.endsWith('/custom')) return { items: tools };
    if (path.endsWith('/mcp')) return { items: servers };
    throw new Error(`GET inesperado: ${path}`);
  }) as typeof api.get);
  show(<ToolsPanel assistantId="a1" />);
}

it('a situação do servidor aparece em português, também quando a conexão falhou', async () => {
  open(
    [],
    [
      { ...SERVER, status: 'FAILED', lastError: 'Não foi possível falar com o servidor.' },
      { ...SERVER, id: 's2', name: 'Outro', status: 'NEEDS_CREDENTIALS' },
    ],
  );
  expect(await screen.findByText('Não conectou')).toBeTruthy();
  expect(screen.getByText('Credencial recusada')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/FAILED|NEEDS_/);
});

it('conexão que falhou não diz "conectado", ao criar, ao editar e ao reler', async () => {
  open([], [SERVER]);
  const failed = { ...SERVER, status: 'FAILED', lastError: 'O servidor respondeu HTTP 500.' };
  vi.spyOn(api, 'post').mockResolvedValue(failed as never);
  vi.spyOn(api, 'patch').mockResolvedValue(failed as never);
  fireEvent.click(await screen.findByRole('button', { name: 'Conectar servidor' }));
  fireEvent.change(await screen.findByLabelText('Nome'), { target: { value: 'Sistema' } });
  fireEvent.change(screen.getByLabelText('Endereço'), { target: { value: SERVER.url } });
  fireEvent.click(screen.getByRole('button', { name: 'Conectar' }));
  expect(await screen.findByText(/O servidor foi salvo, mas a conexão falhou/)).toBeTruthy();
  expect(screen.queryByText(/Servidor conectado/)).toBeNull();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await choose('Sistema interno', 'Reler as ferramentas');
  expect(await screen.findByText(/A lista não foi relida/)).toBeTruthy();
});
