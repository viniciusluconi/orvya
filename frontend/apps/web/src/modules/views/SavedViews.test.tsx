import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { SavedViewTabs } from './SavedViewTabs';
import { sameParams } from './useListViews';
import type { SavedView } from './api';

const permissions = vi.hoisted(() => ({ readOnly: false, can: (_a: string) => false }));
vi.mock('@/lib/auth', () => ({ usePerms: () => permissions, useMe: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/lib/lookups', () => ({
  useTeams: () => ({ teams: [{ id: 't1', name: 'Cível', memberIds: ['u1'] }] }),
}));

const view = (over: Partial<SavedView>): SavedView => ({
  id: 'v1',
  module: 'CONTACTS',
  name: 'Clientes VIP',
  visibility: 'PERSONAL',
  teamId: null,
  teamName: null,
  ownerId: 'u1',
  ownerName: 'Ana',
  config: { params: { isClient: 'true', tagIds: 'vip' } },
  canEdit: true,
  canDelete: true,
  ...over,
});
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.search}</output>;
}
const where = () => new URLSearchParams(screen.getByTestId('where').textContent ?? '');

function renderTabs(path: string, views: SavedView[], title?: string) {
  vi.spyOn(api, 'get').mockResolvedValue(views as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={[path]}>
          <SavedViewTabs
            module="CONTACTS"
            title={title}
            keys={['q', 'isClient', 'tagIds', 'mine']}
            pageKey="contacts.page"
            columns={[{ key: 'phone', label: 'Telefone' }]}
            defaults={[
              { id: 'all', label: 'Todos', params: {} },
              { id: 'mine', label: 'Meus', params: { mine: 'true' } },
            ]}
          />
          <Where />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('compara os parâmetros sem ligar para a ordem das chaves do JSON', () => {
  expect(sameParams({ filters: '{"a":1,"b":[2]}' }, { filters: '{"b":[2],"a":1}' })).toBe(true);
  expect(sameParams({ filters: '{"a":1,"b":null}' }, { filters: '{"a":1}' })).toBe(true);
  expect(sameParams({ q: 'silva' }, {})).toBe(false);
});

it('as abas trocam os filtros da lista e preservam o que não é da lista', async () => {
  renderTabs('/app/contacts?activity=a1&contacts.page=3&q=joao', [view({})]);
  await screen.findByRole('tab', { name: 'Clientes VIP' });
  const tabs = screen.getByRole('tablist', { name: 'Visões da lista' });
  expect(
    within(tabs)
      .getAllByRole('tab')
      .map((tab) => tab.textContent),
  ).toEqual(['Todos', 'Meus', 'Clientes VIP']);
  fireEvent.click(within(tabs).getByRole('tab', { name: 'Clientes VIP' }));
  await waitFor(() => expect(where().get('view')).toBe('v1'));
  expect([where().get('isClient'), where().get('tagIds'), where().get('q')]).toEqual(['true', 'vip', null]);
  // O painel aberto fica; a página volta à primeira.
  expect([where().get('activity'), where().get('contacts.page')]).toEqual(['a1', null]);
  fireEvent.click(within(tabs).getByRole('tab', { name: 'Meus' }));
  await waitFor(() => expect(where().get('view')).toBe('mine'));
  expect([where().get('mine'), where().get('isClient')]).toEqual(['true', null]);
});

it('com título, ele fica na mesma linha das abas', async () => {
  renderTabs('/app/contacts', [view({})], 'Atividades de hoje');
  const heading = await screen.findByRole('heading', { name: 'Atividades de hoje', level: 2 });
  const row = heading.closest<HTMLElement>('[data-saved-views]')!;
  expect(within(row).getByRole('tab', { name: 'Todos' })).toBeTruthy();
  expect(within(row).getByRole('button', { name: 'Nova visão' })).toBeTruthy();
});

it('visão alterada: a própria salva os filtros atuais e a dos outros vira uma nova', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue(view({}) as never);
  renderTabs('/app/contacts?view=v1&isClient=true&tagIds=vip&q=ana', [view({})]);
  fireEvent.click(await screen.findByRole('button', { name: 'Salvar visão' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/saved-views/v1', {
      config: { params: { isClient: 'true', tagIds: 'vip', q: 'ana' } },
    }),
  );
  cleanup();
  const post = vi.spyOn(api, 'post').mockResolvedValue(view({ id: 'v9', name: 'Ana' }) as never);
  renderTabs('/app/contacts?view=v2&isClient=false', [
    view({ id: 'v2', name: 'Do escritório', visibility: 'OFFICE', canEdit: false, canDelete: false }),
  ]);
  fireEvent.click(await screen.findByRole('button', { name: 'Salvar como visão' }));
  fireEvent.change(screen.getByLabelText(/Nome/), { target: { value: 'Ana' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/saved-views', {
      module: 'CONTACTS',
      name: 'Ana',
      visibility: 'PERSONAL',
      teamId: null,
      config: { params: { isClient: 'false' } },
    }),
  );
  await waitFor(() => expect(where().get('view')).toBe('v9'));
});

it('menu da visão: mover grava a ordem e a própria pode ser renomeada e apagada', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ids: [] } as never);
  renderTabs('/app/contacts?view=v2&isClient=true&tagIds=vip', [
    view({}),
    view({ id: 'v2', name: 'Segunda' }),
  ]);
  fireEvent.click(await screen.findByRole('button', { name: 'Mais ações da visão Segunda' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Mover para a esquerda' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/saved-views/order', { module: 'CONTACTS', ids: ['v2', 'v1'] }),
  );
  // A outra visão é da própria pessoa: renomear aparece; a de outra pessoa só duplica.
  fireEvent.click(screen.getByRole('button', { name: 'Mais ações da visão Segunda' }));
  expect(await screen.findByRole('menuitem', { name: 'Renomear' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: 'Apagar' })).toBeTruthy();
});

it('colunas escolhidas vão para a URL', async () => {
  renderTabs('/app/contacts', []);
  fireEvent.click(await screen.findByRole('button', { name: 'Colunas' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Telefone' }));
  // Esconder a única coluna opcional não esvazia a tabela: o menu volta a mostrar todas.
  await waitFor(() => expect(where().get('cols')).toBe(null));
});

it('no escritório somente leitura, as abas abrem as visões mas não criam nem salvam', async () => {
  permissions.readOnly = true;
  renderTabs('/app/contacts?view=v1&q=x', [view({})]);
  await screen.findByRole('tab', { name: 'Clientes VIP' });
  expect(screen.queryByRole('button', { name: 'Nova visão' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Salvar/ })).toBeNull();
  permissions.readOnly = false;
});

it('compartilhar com a equipe usa a primeira equipe mesmo sem escolher na lista', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue(view({ id: 'v7' }) as never);
  renderTabs('/app/contacts?isClient=true', []);
  fireEvent.click(await screen.findByRole('button', { name: 'Nova visão' }));
  fireEvent.change(screen.getByLabelText(/Nome/), { target: { value: 'Equipe' } });
  fireEvent.click(screen.getByRole('radio', { name: 'Minha equipe' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/saved-views',
      expect.objectContaining({ visibility: 'TEAM', teamId: 't1' }),
    ),
  );
});
