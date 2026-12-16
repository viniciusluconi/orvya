import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import TagsTab from '../admin/TagsTab';
import { TagPicker } from './TagPicker';

const permissions = vi.hoisted(() => ({ readOnly: false, can: () => true }));
vi.mock('@/lib/auth', () => ({ usePerms: () => permissions }));

const TAGS = [
  { id: 'vip', name: 'VIP', color: 'amber', usage: { CONTACT: 2, MATTER: 1, CONSULTATION: 0 } },
  { id: 'ind', name: 'Indicação', color: 'green', usage: { CONTACT: 0, MATTER: 0, CONSULTATION: 0 } },
];
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  permissions.readOnly = false;
});

function renderUi(ui: React.ReactNode) {
  vi.spyOn(api, 'get').mockResolvedValue(TAGS as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('na ficha, marca e desmarca etiquetas e grava na hora', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ tagIds: ['vip', 'ind'] } as never);
  renderUi(<TagPicker entity="MATTER" id="m1" tags={[{ id: 'vip', name: 'VIP', color: 'amber' }]} />);
  expect(screen.getByText('VIP')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Etiquetas' }));
  const group = await screen.findByRole('group', { name: 'Etiquetas' });
  expect(within(group).getByRole('checkbox', { name: 'VIP' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(within(group).getByRole('checkbox', { name: 'Indicação' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/tags/assign', { entity: 'MATTER', id: 'm1', tagIds: ['vip', 'ind'] }),
  );
  expect(screen.getByRole('link', { name: 'Gerenciar etiquetas' }).getAttribute('href')).toBe(
    '/app/config/tags',
  );
});

it('no escritório somente leitura, a ficha só mostra as etiquetas', () => {
  permissions.readOnly = true;
  renderUi(<TagPicker entity="CONTACT" id="c1" tags={[{ id: 'vip', name: 'VIP', color: 'amber' }]} />);
  expect(screen.getByText('VIP')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Etiquet/ })).toBeNull();
});

it('Configurações › Etiquetas lista o uso e cadastra uma etiqueta nova', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ id: 'new', name: 'Inadimplente', color: 'red' } as never);
  renderUi(<TagsTab />);
  expect(await screen.findByText('2 contatos · 1 processo')).toBeTruthy();
  expect(screen.getByText('Sem uso')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Nova etiqueta' }));
  const dialog = await screen.findByRole('dialog', { name: 'Nova etiqueta' });
  fireEvent.change(within(dialog).getByLabelText(/Nome/), { target: { value: 'Inadimplente' } });
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Vermelho' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/tags', { name: 'Inadimplente', color: 'red' }));
});
