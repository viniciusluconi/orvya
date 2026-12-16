import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { CommentsPanel } from './CommentsPanel';
import { FollowButton } from './FollowButton';
import type { RecordComment } from './api';

vi.mock('@/lib/auth', () => ({ usePerms: () => ({ can: () => true, readOnly: false }) }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const COMMENT: RecordComment = {
  id: 'k1',
  text: '@Maria veja o prazo',
  createdAt: '2026-12-16T12:00:00.000Z',
  authorId: 'u2',
  authorName: 'João Lima',
  mentions: [{ id: 'u1', name: 'Maria Souza' }],
  canDelete: true,
};

function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>{node}</FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('lista os comentários e envia o novo pela barra de menção', async () => {
  vi.spyOn(api, 'get').mockImplementation(((path: string) =>
    Promise.resolve(
      path === '/comments'
        ? [COMMENT]
        : [
            {
              userId: 'u1',
              name: 'Maria Souza',
              email: 'm@x.test',
              profile: 'COORDINATOR',
              isAdmin: false,
              status: 'ACTIVE',
            },
          ],
    )) as never);
  const post = vi.spyOn(api, 'post').mockResolvedValue(COMMENT as never);
  mount(<CommentsPanel entity="MATTER" id="m1" />);
  expect(await screen.findByText('@Maria veja o prazo')).toBeTruthy();
  expect(screen.getByText('João Lima')).toBeTruthy();

  const box = await screen.findByRole('textbox', { name: 'Novo comentário' });
  act(() => box.focus());
  fireEvent.paste(box, {
    clipboardData: { getData: (kind: string) => (kind === 'text/plain' ? 'Pronto' : '') },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Comentar' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/comments', {
      entity: 'MATTER',
      id: 'm1',
      text: 'Pronto',
      mentions: [],
    }),
  );

  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined as never);
  fireEvent.click(screen.getByRole('button', { name: 'Excluir comentário' }));
  const dialog = await screen.findByRole('dialog', { name: 'Excluir comentário' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/comments/k1'));
});

it('Seguir liga e desliga os avisos do registro', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ following: false, followers: 2 } as never);
  const post = vi.spyOn(api, 'post').mockResolvedValue({ following: true, followers: 3 } as never);
  mount(<FollowButton entity="CONSULTATION" id="c1" />);
  const button = await screen.findByRole('button', { name: /Seguir: receber os avisos/ });
  expect(button.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(button);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/follows', { entity: 'CONSULTATION', id: 'c1' }));
  const on = await screen.findByRole('button', { name: 'Deixar de seguir (3 pessoas seguem)' });
  expect(on.getAttribute('aria-pressed')).toBe('true');
  const del = vi.spyOn(api, 'del').mockResolvedValue({ following: false, followers: 2 } as never);
  fireEvent.click(on);
  await waitFor(() => expect(del).toHaveBeenCalledWith('/follows?entity=CONSULTATION&id=c1'));
});
