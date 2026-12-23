import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import TagsTab from '../admin/TagsTab';
import { TagChoiceModal } from './BulkTagModal';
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
  // Só o ícone; o nome acessível traz a quantidade de etiquetas.
  fireEvent.click(screen.getByRole('button', { name: 'Etiquetas (1)' }));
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

it('depois de gravar, a ficha volta a seguir o servidor, inclusive a mudança de outra pessoa', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ tagIds: ['vip', 'ind'] } as never);
  vi.spyOn(api, 'get').mockResolvedValue(TAGS as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const vip = { id: 'vip', name: 'VIP', color: 'amber' as const };
  const ind = { id: 'ind', name: 'Indicação', color: 'green' as const };
  const ui = (tags: { id: string; name: string; color: 'amber' | 'green' }[]) => (
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter>
          <TagPicker entity="CONTACT" id="c1" tags={tags} />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(ui([vip]));
  // Só o ícone; o nome acessível traz a quantidade de etiquetas.
  fireEvent.click(screen.getByRole('button', { name: 'Etiquetas (1)' }));
  const group = await screen.findByRole('group', { name: 'Etiquetas' });
  fireEvent.click(within(group).getByRole('checkbox', { name: 'Indicação' }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  // O registro volta do servidor com a gravação; depois, outra pessoa tira o VIP.
  rerender(ui([vip, ind]));
  rerender(ui([ind]));
  await waitFor(() =>
    expect(within(group).getByRole('checkbox', { name: 'VIP' }).getAttribute('aria-checked')).toBe('false'),
  );
  // A próxima marcação parte do que está gravado, e não da seleção antiga.
  fireEvent.click(within(group).getByRole('checkbox', { name: 'VIP' }));
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith('/tags/assign', {
      entity: 'CONTACT',
      id: 'c1',
      tagIds: ['ind', 'vip'],
    }),
  );
});

it('etiquetar: as caixas vêm com as etiquetas atuais; marcar acrescenta, desmarcar tira e a parcial só muda se clicada', () => {
  vi.spyOn(api, 'get').mockResolvedValue(TAGS as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onConfirm = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter>
          <TagChoiceModal
            entity="CONTACT"
            records={[['vip', 'ind'], ['vip']]}
            onConfirm={onConfirm}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return screen.findByRole('checkbox', { name: 'VIP' }).then((vip) => {
    const ind = screen.getByRole('checkbox', { name: 'Indicação' });
    expect(vip.getAttribute('aria-checked')).toBe('true');
    expect(ind.getAttribute('aria-checked')).toBe('mixed');
    expect((screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(vip);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onConfirm).toHaveBeenLastCalledWith({ add: [], remove: ['vip'] });
    fireEvent.click(ind);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onConfirm).toHaveBeenLastCalledWith({ add: ['ind'], remove: ['vip'] });
  });
});
