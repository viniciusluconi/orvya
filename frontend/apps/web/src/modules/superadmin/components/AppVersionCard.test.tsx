import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import { AppVersionCard } from './AppVersionCard';

vi.mock('@/lib/auth', () => ({ useMe: () => fixtures.me, ME_KEY: ['auth', 'me'] }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderCard(settings: Record<string, unknown>) {
  vi.spyOn(api, 'get').mockResolvedValue(settings as never);
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><FeedbackProvider><AppVersionCard /></FeedbackProvider></QueryClientProvider>);
  return { put, client };
}

it('mostra a versão atual e solicita a atualização das imagens', async () => {
  const { put, client } = renderCard({ 'app.version': { value: { version: '1.0.2' }, source: 'default' } });
  const input = await screen.findByRole('textbox', { name: 'Versão do app' });
  expect(input).toHaveProperty('value', '1.0.2');
  const save = screen.getByRole('button', { name: 'Salvar' });
  expect(save).toHaveProperty('disabled', true);
  fireEvent.change(input, { target: { value: ' 1.0.3 ' } });
  fireEvent.click(save);
  fireEvent.click(await screen.findByRole('button', { name: 'Aplicar versão' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/settings/app.version', { value: { version: '1.0.3' } }));
  client.clear();
});

it('não aparece para perfis sem acesso à configuração', async () => {
  const { client } = renderCard({});
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(screen.queryByRole('textbox', { name: 'Versão do app' })).toBeNull();
  client.clear();
});

it('bloqueia outra alteração enquanto os containers estão sendo atualizados', async () => {
  const { client } = renderCard({ 'app.version': { value: { version: '1.0.2' }, release: { id: 'release', version: '1.0.3', status: 'RUNNING' } } });
  const input = await screen.findByRole('textbox', { name: 'Versão do app' });
  await waitFor(() => expect(input).toHaveProperty('value', '1.0.3'));
  expect(input).toHaveProperty('disabled', true);
  expect(screen.getByRole('status').textContent).toContain('Aplicando versão 1.0.3');
  client.clear();
});

it('mostra a falha e permite repetir a versão que não foi aplicada', async () => {
  const { client } = renderCard({ 'app.version': { value: { version: '1.0.2' }, release: { id: 'release', version: '1.0.3', status: 'FAILED', error: 'A versão anterior foi restaurada.' } } });
  const input = await screen.findByRole('textbox', { name: 'Versão do app' });
  await waitFor(() => expect(input).toHaveProperty('value', '1.0.3'));
  expect(input).toHaveProperty('disabled', false);
  expect(screen.getByRole('button', { name: 'Salvar' })).toHaveProperty('disabled', false);
  expect(screen.getByRole('status').textContent).toContain('A versão anterior foi restaurada.');
  client.clear();
});
