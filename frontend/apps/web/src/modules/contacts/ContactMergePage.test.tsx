import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import ContactMergePage from './ContactMergePage';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const contact = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  kind: 'PERSON',
  isClient: false,
  phones: [],
  emails: [],
  documents: {},
  ...extra,
});
const summary = (counts: object = {}) => ({
  counts: {
    documents: 0,
    consultations: 0,
    matters: 0,
    activeMatters: 0,
    expenses: null,
    honoraries: null,
    notifications: 0,
    ...counts,
  },
  expenses: null,
  honoraries: null,
});

function renderPage() {
  vi.spyOn(api, 'get').mockImplementation(
    (async (url: string) =>
      ({
        '/contacts/a': contact('a', 'José da Silva', { profession: 'Pedreiro' }),
        '/contacts/b': contact('b', 'Jose da Silva', {
          isClient: true,
          profession: 'Mestre de obras',
          documents: { cpf: '52998224725' },
        }),
        '/contacts/a/summary': summary(),
        '/contacts/b/summary': summary({ matters: 3, documents: 1 }),
      })[url]) as typeof api.get,
  );
  const post = vi.spyOn(api, 'post').mockResolvedValue({ contact: { id: 'a' }, moved: {} } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/contacts/merge?ids=a,b']}>
          <ContactMergePage />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return post;
}

const checked = (name: RegExp) => (screen.getByRole('radio', { name }) as HTMLInputElement).checked;

it('campo vazio no mantido já vem com o valor do outro, e só a escolha da pessoa é enviada', async () => {
  const post = renderPage();
  await screen.findByRole('radio', { name: 'Manter este contato: José da Silva' });
  expect(checked(/^Documentação: 529\.982\.247-25/)).toBe(true);
  expect(checked(/^Documentação: Vazio/)).toBe(false);
  expect(checked(/^Perfil: Cliente/)).toBe(true);
  expect(checked(/^Profissão: Pedreiro/)).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: /^Profissão: Mestre de obras/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Mesclar contatos' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Mesclar' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/contacts/merge', {
      keepId: 'a',
      mergeIds: ['b'],
      fieldChoices: { profession: 'b' },
    }),
  );
});

it('mostra os vínculos de cada contato e quantos vão mudar', async () => {
  renderPage();
  expect(await screen.findByText('3 processos, 1 documento')).toBeTruthy();
  expect(screen.getByText('Sem vínculos')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Mesclar contatos' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('Passam para "José da Silva": 3 processos, 1 documento.');
  expect(dialog.textContent).toContain('O outro contato vai para a lixeira, sem os vínculos.');
});
