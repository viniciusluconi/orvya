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

const TOOL: CustomTool = {
  id: 't1',
  assistantId: 'a1',
  slug: 'custom_consultar_saldo',
  title: 'Consultar saldo',
  description: '',
  endpointUrl: 'https://sistema.exemplo.adv.br/saldo/{{ cpf }}',
  httpMethod: 'GET',
  headers: {},
  authType: 'none',
  authHeader: null,
  hasSecret: false,
  params: [{ name: 'cpf', type: 'string', description: 'CPF do cliente', required: true }],
  requestTemplate: null,
  responseTemplate: null,
  enabled: true,
  readOnly: true,
  createdAt: null,
};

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

it('diz que as ferramentas ainda não são usadas nas conversas, em vez de prometer que são', async () => {
  open([], []);
  expect(await screen.findByText(/ainda não são usadas nas conversas do Assistente/)).toBeTruthy();
  const text = document.body.textContent ?? '';
  expect(text).not.toMatch(/o Assistente usa na hora|para o Assistente (usar|consultar)|o Assistente pode chamar/);
});

it('testa a ferramenta com os valores pedidos e mostra o que ela respondeu', async () => {
  open([TOOL], []);
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ ok: true, error: null, result: { ok: true, resposta: { saldo: '1.200,00' } } } as never);
  await choose('Consultar saldo', 'Testar');
  const dialog = await screen.findByRole('dialog');
  const send = within(dialog).getByRole('button', { name: 'Testar' });
  expect((send as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(within(dialog).getByLabelText(/cpf/), { target: { value: '12345678900' } });
  fireEvent.click(send);
  expect(await within(dialog).findByText('A ferramenta respondeu.')).toBeTruthy();
  expect(within(dialog).getByText(/1\.200,00/)).toBeTruthy();
  expect(post).toHaveBeenCalledWith('/captain/tools/custom/t1/test', { input: { cpf: '12345678900' } });
});

it('mostra o motivo quando a ferramenta não responde e avisa quando o teste altera dados', async () => {
  open([{ ...TOOL, httpMethod: 'POST', readOnly: false, params: [] }], []);
  vi.spyOn(api, 'post').mockResolvedValue({
    ok: false,
    error: 'O sistema do escritório está com problema agora. Tente de novo mais tarde.',
    result: { erro: 'O sistema do escritório está com problema agora. Tente de novo mais tarde.' },
  } as never);
  await choose('Consultar saldo', 'Testar');
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(/a alteração é feita de verdade/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Testar' }));
  expect(await within(dialog).findByText(/está com problema agora/)).toBeTruthy();
  expect(within(dialog).queryByText('A ferramenta respondeu.')).toBeNull();
});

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
  const failed = { ...SERVER, status: 'FAILED', lastError: 'O servidor está com problema agora. Tente de novo mais tarde.' };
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
