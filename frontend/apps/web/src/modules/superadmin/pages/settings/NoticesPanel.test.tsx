import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { NOTICE_DEFAULTS } from '@orvya/shared';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import { NoticesPanel } from './NoticesPanel';

const me = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/auth', () => ({ useMe: () => me.current }));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  me.current = fixtures.me;
});
me.current = fixtures.me;

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/superadmin/settings?tab=communication']}>
        <FeedbackProvider>
          <NoticesPanel />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const notice = {
  ...NOTICE_DEFAULTS,
  id: 'notice-1',
  text: 'Aviso existente',
  expiresAt: '2099-01-15T12:30:00.000Z',
  createdAt: '2026-11-01T12:00:00.000Z',
  updatedAt: '2026-11-01T12:00:00.000Z',
};

it('envia todas as opções do aviso e atualiza a prévia antes de salvar', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([]);
  const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'new-notice' });
  renderPanel();
  expect(await screen.findByText('Nenhum aviso cadastrado')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar aviso' }));
  fireEvent.change(screen.getByLabelText(/Texto do aviso/), { target: { value: 'Novidades disponíveis' } });
  fireEvent.change(screen.getByLabelText('Tamanho da fonte'), { target: { value: '18' } });
  fireEvent.change(screen.getByLabelText('Ícone antes do texto'), {
    target: { value: 'exclamation-triangle' },
  });
  fireEvent.change(screen.getByLabelText('Cor do texto'), { target: { value: '#123456' } }); // lint-allow-hex
  fireEvent.change(screen.getByLabelText('Cor de fundo'), { target: { value: '#abcdef' } }); // lint-allow-hex
  fireEvent.change(screen.getByLabelText(/Prazo da notificação/), { target: { value: '150120991230' } });
  fireEvent.click(screen.getByRole('switch', { name: 'Permitir que os usuários fechem o aviso' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Adicionar botão' }));
  fireEvent.change(screen.getByLabelText(/Texto do botão/), { target: { value: 'Saiba mais' } });
  fireEvent.change(screen.getByLabelText(/URL do botão/), {
    target: { value: 'https://example.com/novidades' },
  });
  const preview = screen.getByRole('region', { name: 'Prévia do aviso' });
  expect(preview.style.fontSize).toBe('18px');
  expect(within(preview).getByText('Novidades disponíveis')).toBeTruthy();
  expect(within(preview).queryByRole('button', { name: 'Fechar aviso' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar aviso' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/superadmin/notices',
      expect.objectContaining({
        text: 'Novidades disponíveis',
        fontSize: 18,
        icon: 'exclamation-triangle',
        dismissible: false,
        hasButton: true,
        buttonText: 'Saiba mais',
        buttonUrl: 'https://example.com/novidades',
        expiresAt: new Date('2099-01-15T12:30').toISOString(),
      }),
    ),
  );
});

it('edita um aviso existente e preserva os campos opcionais desabilitados', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([notice]);
  const put = vi.spyOn(api, 'put').mockResolvedValue(notice);
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'Editar aviso' }));
  expect(screen.getByLabelText(/Texto do aviso/)).toHaveProperty('value', notice.text);
  fireEvent.change(screen.getByLabelText(/Texto do aviso/), { target: { value: 'Aviso atualizado' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar aviso' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/superadmin/notices/notice-1',
      expect.objectContaining({ text: 'Aviso atualizado', hasButton: false }),
    ),
  );
});

it('bloqueia publicação com prazo vencido', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([]);
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'Adicionar aviso' }));
  fireEvent.change(screen.getByLabelText(/Texto do aviso/), { target: { value: 'Aviso expirado' } });
  fireEvent.change(screen.getByLabelText(/Prazo da notificação/), { target: { value: '010120201200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar aviso' }));
  await screen.findByText('O prazo de um aviso ativo deve estar no futuro.');
  expect(post).not.toHaveBeenCalled();
});

it('exclui um aviso depois de confirmar', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([notice]);
  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'Excluir aviso' }));
  const dialog = await screen.findByRole('dialog', { name: 'Excluir aviso?' });
  expect(within(dialog).getByText('Aviso existente')).toBeTruthy();
  expect(del).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir aviso' }));
  await waitFor(() => expect(del).toHaveBeenCalledExactlyOnceWith('/superadmin/notices/notice-1'));
});

it('quem só consulta vê os avisos sem poder criar, editar ou excluir', async () => {
  me.current = {
    ...fixtures.me,
    user: { ...fixtures.me.user, platformRole: 'SUPPORT', isPrimarySuperAdmin: false },
  };
  vi.spyOn(api, 'get').mockResolvedValue([notice]);
  renderPanel();
  expect(await screen.findByText('Aviso existente')).toBeTruthy();
  for (const name of ['Adicionar aviso', 'Editar aviso', 'Excluir aviso'])
    expect(screen.queryByRole('button', { name }), name).toBeNull();
});
