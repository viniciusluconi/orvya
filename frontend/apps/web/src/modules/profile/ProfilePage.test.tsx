import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import ProfilePage from './ProfilePage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({ user: { id: 'u1', name: 'Pessoa Teste', nickname: null, email: 'pessoa@teste.local', hasPhoto: false, google: null, platformRole: 'NONE' }, tenant: { id: 't1', name: 'Escritório' }, membership: { profile: 'COORDINATOR' }, features: {}, plan: null }),
  useRefreshMe: () => vi.fn(),
  usePerms: () => ({ can: () => true, feature: () => true, planFeature: () => true, readOnly: false }),
}));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const checked = (group: HTMLElement, name: string) => within(group).getByRole('radio', { name }).getAttribute('aria-checked');

it('as preferências de notificação mostram só avisos que existem, com o padrão de cada um', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/me/preferences' ? { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {} } : {}) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={['/app/profile/notifications']}>
    <Routes><Route path="/app/profile/:tab" element={<ProfilePage />} /></Routes>
  </MemoryRouter></FeedbackProvider></QueryClientProvider>);
  // Comentários têm opção própria (a chave `comments` já valia no servidor, sem lugar na tela).
  const comments = await screen.findByRole('radiogroup', { name: 'Comentários nas atividades' });
  expect(checked(comments, 'Receber na área de notificações')).toBe('true');
  // Não existe aviso de processo baixado: a opção sem efeito saiu da tela.
  expect(screen.queryByText('Processos baixados na justiça')).toBeNull();
  // O resumo diário de atrasadas vai por e-mail só para quem escolhe.
  expect(checked(screen.getByRole('radiogroup', { name: 'Tarefas atrasadas' }), 'Receber apenas na área de notificações')).toBe('true');
  expect(checked(screen.getByRole('radiogroup', { name: 'Tarefas delegadas' }), 'Receber por email e na área de notificações')).toBe('true');
  client.clear();
});
