import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { createAppQueryClient } from '@/lib/queryClient';
import ContactFormPage from './ContactFormPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([false, true])(
  'não reutiliza dados do contato anterior ao abrir outro registro (rascunho: %s)',
  async (dirty) => {
    const client = createAppQueryClient();
    const person = (id: string, name: string) => ({
      id,
      name,
      kind: 'PERSON',
      isClient: false,
      phones: [],
      emails: [],
      websites: [],
      addresses: [],
      documents: {},
      bankAccount: {},
    });
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    vi.spyOn(api, 'get').mockImplementation(
      (path) => (path === '/contacts/a' ? Promise.resolve(person('a', 'Maria anterior')) : pending) as never,
    );
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/contacts/a']}>
          <FeedbackProvider>
            <Link to="/contacts/b">Outro contato</Link>
            <Routes>
              <Route path="/contacts/:id" element={<ContactFormPage />} />
            </Routes>
          </FeedbackProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByDisplayValue('Maria anterior')).toBeTruthy());
    if (dirty)
      fireEvent.change(screen.getByDisplayValue('Maria anterior'), {
        target: { value: 'Rascunho de Maria' },
      });
    fireEvent.click(screen.getByRole('link', { name: 'Outro contato' }));
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/contacts/b', undefined, { signal: expect.any(AbortSignal) }),
    );
    expect(screen.queryByDisplayValue('Maria anterior')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
    await act(async () => {
      finish(person('b', 'Beatriz atual'));
    });
    await waitFor(() => expect(screen.getByDisplayValue('Beatriz atual')).toBeTruthy());
    client.clear();
  },
);

function renderNewContact() {
  const client = createAppQueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/contacts/new']}>
        <FeedbackProvider>
          <Routes>
            <Route path="/contacts/new" element={<ContactFormPage />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
const ACCORDION = ['Dados complementares', 'Outros documentos', 'Conta bancária', 'Comentários'];
const expanded = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-expanded');

it('abre o cadastro com dados complementares, outros documentos, conta bancária e comentários recolhidos', () => {
  const client = renderNewContact();
  for (const name of ACCORDION) expect(expanded(name)).toBe('false');
  // As seções principais continuam sempre abertas.
  expect(screen.queryByRole('button', { name: 'Identificação' })).toBeNull();
  expect(
    screen.getByRole('heading', { name: 'Identificação' }).querySelector('[data-slot="icon"]'),
  ).toBeNull();
  // Os campos recolhidos continuam montados: preservam o valor e o controle de rascunho.
  expect(document.getElementById('c-bank')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Conta bancária' }));
  expect(expanded('Conta bancária')).toBe('true');
  expect(expanded('Comentários')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Conta bancária' }));
  expect(expanded('Conta bancária')).toBe('false');
  client.clear();
});

it('expande ao salvar a seção recolhida que tiver campo inválido', async () => {
  const post = vi.spyOn(api, 'post');
  const client = renderNewContact();
  fireEvent.change(document.getElementById('c-name')!, { target: { value: 'Maria da Silva' } });
  fireEvent.change(document.getElementById('c-comments')!, { target: { value: 'x'.repeat(5001) } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(expanded('Comentários')).toBe('true'));
  expect(document.getElementById('c-comments')?.getAttribute('aria-invalid')).toBe('true');
  for (const name of ACCORDION.slice(0, 3)) expect(expanded(name)).toBe('false');
  expect(post).not.toHaveBeenCalled();
  client.clear();
});

it.each([
  ['1.1.3', false],
  ['1.1.4', true],
  ['1.2.0', true],
] as const)(
  'inscrição estadual da pessoa jurídica com a API %s: campo visível = %s',
  async (version, visible) => {
    vi.spyOn(api, 'get').mockImplementation(
      async (path) => (path === '/version' ? { version } : {}) as never,
    );
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ id: 'novo', name: 'Beta Ltda', kind: 'COMPANY' } as never);
    const client = renderNewContact();
    fireEvent.click(screen.getByRole('button', { name: 'Pessoa jurídica' }));
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/version', undefined, { signal: expect.any(AbortSignal) }),
    );
    if (!visible) {
      // A API anterior descartaria o valor: o campo só aparece quando ela já o grava.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(screen.queryByLabelText('Inscrição estadual')).toBeNull();
      client.clear();
      return;
    }
    fireEvent.change(await screen.findByLabelText('Inscrição estadual'), {
      target: { value: '110.042.490.114' },
    });
    // O rótulo do campo obrigatório termina com o "*" (oculto do leitor de tela, mas presente no texto do rótulo).
    fireEvent.change(screen.getByLabelText(/^Empresa\*?$/), { target: { value: 'Beta Ltda' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/contacts',
        expect.objectContaining({
          documents: expect.objectContaining({ stateRegistration: '110.042.490.114' }),
        }),
        undefined,
        expect.anything(),
      ),
    );
    client.clear();
  },
);

it.each([
  ['COMPANY', {}, 'CNPJ'],
  ['COMPANY', { cnpj: '11222333000181', cpf: '52998224725' }, 'CNPJ'],
  ['COMPANY', { cpf: '52998224725' }, 'CPF'],
  ['PERSON', {}, 'CPF'],
  ['PERSON', { cnpj: '11222333000181' }, 'CNPJ'],
])('abre a edição no documento certo (%s, %o)', async (kind, documents, field) => {
  const client = createAppQueryClient();
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path === '/contacts/a'
        ? { id: 'a', name: 'Contato', kind, isClient: false, phones: [], emails: [], websites: [], addresses: [], documents, bankAccount: {} }
        : []) as never,
  );
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/contacts/a']}>
        <FeedbackProvider>
          <Routes>
            <Route path="/contacts/:id" element={<ContactFormPage />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('textbox', { name: field })).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: field === 'CPF' ? 'CNPJ' : 'CPF' })).toBeNull();
  client.clear();
});

it('ficha alterada por outra pessoa: avisa e carrega a versão atual em vez de sobrescrever', async () => {
  const client = createAppQueryClient();
  const base = {
    id: 'a',
    kind: 'PERSON',
    isClient: false,
    phones: [],
    emails: [],
    websites: [],
    addresses: [],
  };
  const first = { ...base, name: 'Ana', updatedAt: '2026-12-23T10:00:00.000Z' };
  const second = { ...base, name: 'Ana Lima', updatedAt: '2026-12-23T10:05:00.000Z' };
  let current: unknown = first;
  vi.spyOn(api, 'get').mockImplementation(
    async (path) => (path === '/contacts/a' ? current : { version: '2.15.0' }) as never,
  );
  const put = vi
    .spyOn(api, 'put')
    .mockRejectedValueOnce(
      new ApiError(409, 'VERSION_CONFLICT', 'Este contato foi alterado por outra pessoa.'),
    )
    .mockResolvedValueOnce(second as never);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/contacts/a']}>
        <FeedbackProvider>
          <Routes>
            <Route path="/contacts/:id" element={<ContactFormPage />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByDisplayValue('Ana'), { target: { value: 'Ana Maria' } });
  current = second;
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/contacts/a', expect.objectContaining({ name: 'Ana Maria' }), {
      'If-Match': first.updatedAt,
    }),
  );
  const dialog = await screen.findByRole('dialog', { name: 'Contato alterado por outra pessoa' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Carregar a versão atual' }));
  const name = await screen.findByDisplayValue('Ana Lima');
  fireEvent.change(name, { target: { value: 'Ana Lima Costa' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith('/contacts/a', expect.objectContaining({ name: 'Ana Lima Costa' }), {
      'If-Match': second.updatedAt,
    }),
  );
  client.clear();
});
