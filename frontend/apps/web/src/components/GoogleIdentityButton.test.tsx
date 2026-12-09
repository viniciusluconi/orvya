import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import {
  disableGoogleAutoSelect,
  type GoogleCredentialResponse,
  type GoogleIdentityServices,
} from '@/lib/googleIdentity';
import { GoogleIdentityButton } from './GoogleIdentityButton';

const refresh = vi.fn();
vi.mock('@/lib/auth', () => ({ useRefreshMe: () => refresh }));
let client: QueryClient;
let callback: (response: GoogleCredentialResponse) => void;
let sdk: GoogleIdentityServices;
let nonce = 0;

beforeEach(() => {
  nonce = 0;
  localStorage.clear();
  refresh.mockReset();
  sdk = {
    initialize: vi.fn((options) => {
      callback = options.callback;
    }),
    renderButton: vi.fn((element) => {
      const button = document.createElement('button');
      button.textContent = 'Continuar com o Google';
      button.onclick = () => callback({ credential: 'signed-google-jwt' });
      element.append(button);
    }),
    prompt: vi.fn(),
    cancel: vi.fn(),
    disableAutoSelect: vi.fn(),
  };
  window.google = { accounts: { id: sdk } };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 400 } as DOMRect);
  vi.spyOn(api, 'post').mockImplementation(async (path) =>
    path === '/auth/google/identity/start'
      ? ({ clientId: 'configured-client.apps.googleusercontent.com', nonce: `nonce-${++nonce}` } as never)
      : ({ redirectTo: '/done' } as never),
  );
});
afterEach(() => {
  cleanup();
  client?.clear();
  delete window.google;
  localStorage.clear();
  vi.restoreAllMocks();
});

function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<GoogleIdentityButton next="/app/workspace" remember />} />
            <Route path="/done" element={<p>Concluído</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
}

it('usa popup, retangular, outline, pt-BR e um único desafio mesmo com StrictMode', async () => {
  open();
  await screen.findByRole('button', { name: 'Continuar com o Google' });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith('/auth/google/identity/start', {
    next: '/app/workspace',
    remember: true,
  });
  expect(sdk.initialize).toHaveBeenLastCalledWith(
    expect.objectContaining({
      client_id: 'configured-client.apps.googleusercontent.com',
      nonce: 'nonce-1',
      context: 'signin',
      ux_mode: 'popup',
      login_uri: 'https://app.orvya.net/api/v1/auth/google/callback',
      auto_select: true,
      cancel_on_tap_outside: true,
      itp_support: true,
    }),
  );
  expect(sdk.renderButton).toHaveBeenCalledWith(expect.any(HTMLElement), {
    type: 'standard',
    shape: 'rectangular',
    theme: 'outline',
    text: 'continue_with',
    size: 'large',
    locale: 'pt-BR',
    logo_alignment: 'left',
    width: 400,
  });
  expect(document.querySelector('#g_id_onload')?.getAttribute('data-client_id')).toBe(
    'configured-client.apps.googleusercontent.com',
  );
  expect(sdk.prompt).toHaveBeenCalledTimes(1);
});

it('entrega a credencial à API antes de atualizar a sessão e ignora callbacks duplicados', async () => {
  open();
  await screen.findByRole('button', { name: 'Continuar com o Google' });
  act(() => {
    callback({ credential: 'signed-google-jwt' });
    callback({ credential: 'signed-google-jwt' });
  });
  await screen.findByText('Concluído');
  expect(api.post).toHaveBeenCalledWith('/auth/google/callback', { credential: 'signed-google-jwt' });
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('renova o nonce após rejeição, mostra o erro e permite uma tentativa manual', async () => {
  open();
  const button = await screen.findByRole('button', { name: 'Continuar com o Google' });
  vi.mocked(api.post).mockResolvedValueOnce({ redirectTo: '/login?erroGoogle=falhou' });
  fireEvent.click(button);
  expect((await screen.findByRole('alert')).textContent).toContain('Não foi possível entrar');
  await waitFor(() =>
    expect(sdk.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ nonce: 'nonce-2', auto_select: false }),
    ),
  );
  await waitFor(() =>
    expect(document.querySelector('.g_id_signin')?.closest('[aria-busy]')?.getAttribute('aria-busy')).toBe(
      'false',
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Continuar com o Google' }));
  await screen.findByText('Concluído');
});

it('na falha de carregamento, anuncia o erro fora do estado ocupado e oferece nova tentativa', async () => {
  vi.mocked(api.post).mockRejectedValueOnce(new Error('Conexão indisponível.'));
  open();
  expect(screen.getByRole('status').textContent).toContain('Carregando Google…');
  const alert = await screen.findByRole('alert');
  expect(alert.closest('[aria-busy]')?.getAttribute('aria-busy')).toBe('false');
  expect(alert.textContent).toContain('Conexão indisponível.');
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByRole('button', { name: 'Continuar com o Google' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('no cadastro, mostra o mesmo botão sem One Tap e segue ao cadastro pelo Google sem o aviso de conta não encontrada', async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Where() {
    const location = useLocation();
    return (
      <p>
        Destino {location.pathname}
        {location.search}
      </p>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/cadastro']}>
        <Routes>
          <Route path="/cadastro" element={<GoogleIdentityButton next="/app" signup />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const button = await screen.findByRole('button', { name: 'Continuar com o Google' });
  expect(sdk.renderButton).toHaveBeenCalledWith(
    expect.any(HTMLElement),
    expect.objectContaining({ text: 'continue_with', logo_alignment: 'left' }),
  );
  expect(sdk.prompt).not.toHaveBeenCalled();
  vi.mocked(api.post).mockResolvedValueOnce({ redirectTo: '/signup?google=1&aviso=sem-conta' });
  fireEvent.click(button);
  await screen.findByText('Destino /signup?google=1');
});

it('depois de sair, mostra o One Tap sem seleção automática e mantém o botão disponível', async () => {
  disableGoogleAutoSelect();
  open();
  await screen.findByRole('button', { name: 'Continuar com o Google' });
  expect(sdk.disableAutoSelect).toHaveBeenCalledTimes(1);
  expect(sdk.initialize).toHaveBeenLastCalledWith(
    expect.objectContaining({ auto_select: false, cancel_on_tap_outside: true, itp_support: true }),
  );
  expect(sdk.prompt).toHaveBeenCalledTimes(1);
});
