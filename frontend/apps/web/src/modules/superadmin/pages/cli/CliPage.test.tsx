import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import CliPage from './CliPage';

const auth = vi.hoisted(() => ({ cliAccess: true }));
const entry = vi.hoisted(() => ({ enter: vi.fn(), dispose: vi.fn() }));
vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'eu', cliAccess: auth.cliAccess } }) }));
vi.mock('@/pages/NotFoundPage', () => ({ default: () => 'Página não encontrada' }));
vi.mock('./components/CliWorkspace', () => ({ default: () => 'CLI aberta' }));
vi.mock('./lib/connection', () => ({
  Connection: class {
    enter = entry.enter;
    dispose = entry.dispose;
  },
}));

const answer = (status: number, headers: Record<string, string> = { 'X-Orvya-CLI': '1' }) =>
  vi.fn(async () => new Response('', { status, headers }));
function open(state: string) {
  vi.spyOn(api, 'get').mockResolvedValue({ state, path: '/superadmin/cli/servidor', version: 1 });
  vi.spyOn(api, 'post').mockResolvedValue({ ticket: 'bilhete' });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <FeedbackProvider>
          <CliPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('página da CLI', () => {
  beforeEach(() => {
    auth.cliAccess = true;
    window.history.replaceState(null, '', '/superadmin/cli');
    entry.enter.mockReset();
    vi.stubGlobal('fetch', answer(426));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('não existe para quem não tem a CLI ligada', () => {
    auth.cliAccess = false;
    open('ready');
    expect(screen.getByText('Página não encontrada')).toBeTruthy();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('sem o serviço no servidor, mostra o instalador e não pede a senha', async () => {
    open('missing');
    expect(await screen.findByText('Falta instalar a CLI no servidor')).toBeTruthy();
    expect(screen.getByText('sudo bash scripts/install-cli-agent.sh')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('diz o que falta quando o nginx ainda não encaminha a CLI', async () => {
    vi.stubGlobal('fetch', answer(200, {}));
    open('ready');
    expect((await screen.findAllByText(/O nginx do servidor ainda não encaminha a CLI/)).length).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(
      '/superadmin/cli/servidor',
      expect.objectContaining({ headers: { 'X-Orvya-CLI': 'bilhete' } }),
    );
  });

  it('pede só a senha do root, diz quantas tentativas restam e abre a CLI com a certa', async () => {
    entry.enter.mockResolvedValueOnce({ ok: false, reason: 'password', left: 4 });
    entry.enter.mockResolvedValueOnce({ ok: true });
    open('ready');
    const field = (await screen.findByLabelText('Senha do root')) as HTMLInputElement;
    expect(field.type).toBe('password');
    fireEvent.change(field, { target: { value: 'errada' } });
    fireEvent.submit(field.form!);
    expect(await screen.findByText(/Restam 4 tentativas antes de uma pausa de 15 minutos/)).toBeTruthy();
    expect(field.value).toBe('');
    fireEvent.change(field, { target: { value: 'certa' } });
    fireEvent.submit(field.form!);
    expect(await screen.findByText('CLI aberta')).toBeTruthy();
    expect(entry.enter.mock.calls).toEqual([['errada'], ['certa']]);
  });

  it('na pausa, conta o tempo e não deixa tentar', async () => {
    entry.enter.mockResolvedValueOnce({ ok: false, reason: 'blocked', seconds: 900 });
    open('ready');
    const field = (await screen.findByLabelText('Senha do root')) as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'errada' } });
    fireEvent.submit(field.form!);
    expect(await screen.findByText(/Muitas senhas erradas\. Espere 15:00/)).toBeTruthy();
    fireEvent.change(field, { target: { value: 'outra' } });
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Entrar' }) as HTMLButtonElement).disabled).toBe(true),
    );
  });
});
