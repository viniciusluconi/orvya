import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { NOTICE_DEFAULTS } from '@orvya/shared';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import NoticesPage from './NoticesPage';

vi.mock('@/lib/auth', () => ({ useMe: () => fixtures.me }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><NoticesPage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return client;
}

it('envia todas as opções do aviso e atualiza a prévia antes de salvar', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([]);
  const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'new-notice' });
  const client = renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Adicionar aviso' }));
  fireEvent.change(screen.getByLabelText(/Texto do aviso/), { target: { value: 'Novidades disponíveis' } });
  fireEvent.change(screen.getByLabelText('Tamanho da fonte'), { target: { value: '18' } });
  fireEvent.change(screen.getByLabelText('Ícone antes do texto'), { target: { value: 'warning' } });
  fireEvent.change(screen.getByLabelText('Cor do texto'), { target: { value: '#123456' } }); // lint-allow-hex
  fireEvent.change(screen.getByLabelText('Cor de fundo'), { target: { value: '#abcdef' } }); // lint-allow-hex
  fireEvent.change(screen.getByLabelText(/Prazo da notificação/), { target: { value: '2099-01-15T12:30' } });
  fireEvent.click(screen.getByRole('switch', { name: 'Permitir que os usuários fechem o aviso' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Adicionar botão' }));
  fireEvent.change(screen.getByLabelText(/Texto do botão/), { target: { value: 'Saiba mais' } });
  fireEvent.change(screen.getByLabelText(/URL do botão/), { target: { value: 'https://example.com/novidades' } });
  const preview = screen.getByRole('region', { name: 'Prévia do aviso' });
  expect(preview.style.fontSize).toBe('18px');
  expect(within(preview).getByText('Novidades disponíveis')).toBeTruthy();
  expect(within(preview).queryByRole('button', { name: 'Fechar aviso' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar aviso' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/notices', expect.objectContaining({
    text: 'Novidades disponíveis', fontSize: 18, icon: 'warning', dismissible: false, hasButton: true,
    buttonText: 'Saiba mais', buttonUrl: 'https://example.com/novidades', expiresAt: new Date('2099-01-15T12:30').toISOString(),
  })));
  client.clear();
});

it('edita um aviso existente e preserva os campos opcionais desabilitados', async () => {
  const notice = { ...NOTICE_DEFAULTS, id: 'notice-1', text: 'Aviso existente', expiresAt: '2099-01-15T12:30:00.000Z', createdAt: '2026-11-01T12:00:00.000Z', updatedAt: '2026-11-01T12:00:00.000Z' };
  vi.spyOn(api, 'get').mockResolvedValue([notice]);
  const put = vi.spyOn(api, 'put').mockResolvedValue(notice);
  const client = renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Editar aviso' }));
  expect(screen.getByLabelText(/Texto do aviso/)).toHaveProperty('value', notice.text);
  fireEvent.change(screen.getByLabelText(/Texto do aviso/), { target: { value: 'Aviso atualizado' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar aviso' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/notices/notice-1', expect.objectContaining({ text: 'Aviso atualizado', hasButton: false })));
  client.clear();
});

it('bloqueia publicação com prazo vencido', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([]);
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const client = renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Adicionar aviso' }));
  fireEvent.change(screen.getByLabelText(/Texto do aviso/), { target: { value: 'Aviso expirado' } });
  fireEvent.change(screen.getByLabelText(/Prazo da notificação/), { target: { value: '2020-01-01T12:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar aviso' }));
  await screen.findByText('O prazo de um aviso ativo deve estar no futuro.');
  expect(post).not.toHaveBeenCalled();
  client.clear();
});
