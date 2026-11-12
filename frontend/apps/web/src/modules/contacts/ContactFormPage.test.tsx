import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { createAppQueryClient } from '@/lib/queryClient';
import ContactFormPage from './ContactFormPage';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each([false, true])('não reutiliza dados do contato anterior ao abrir outro registro (rascunho: %s)', async (dirty) => {
  const client = createAppQueryClient();
  const person = (id: string, name: string) => ({ id, name, kind: 'PERSON', isClient: false, phones: [], emails: [], websites: [], addresses: [], documents: {}, bankAccount: {} });
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  vi.spyOn(api, 'get').mockImplementation(path => (path === '/contacts/a' ? Promise.resolve(person('a', 'Maria anterior')) : pending) as never);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/contacts/a']}><FeedbackProvider>
    <Link to="/contacts/b">Outro contato</Link>
    <Routes><Route path="/contacts/:id" element={<ContactFormPage />} /></Routes>
  </FeedbackProvider></MemoryRouter></QueryClientProvider>);
  await waitFor(() => expect(screen.getByDisplayValue('Maria anterior')).toBeTruthy());
  if (dirty) fireEvent.change(screen.getByDisplayValue('Maria anterior'), { target: { value: 'Rascunho de Maria' } });
  fireEvent.click(screen.getByRole('link', { name: 'Outro contato' }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/contacts/b', undefined, { signal: expect.any(AbortSignal) }));
  expect(screen.queryByDisplayValue('Maria anterior')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
  await act(async () => { finish(person('b', 'Beatriz atual')); });
  await waitFor(() => expect(screen.getByDisplayValue('Beatriz atual')).toBeTruthy());
  client.clear();
});

function renderNewContact() {
  const client = createAppQueryClient();
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/contacts/new']}><FeedbackProvider>
    <Routes><Route path="/contacts/new" element={<ContactFormPage />} /></Routes>
  </FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return client;
}
const ACCORDION = ['Dados complementares', 'Outros documentos', 'Conta bancária', 'Comentários'];
const expanded = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-expanded');

it('abre o cadastro com dados complementares, outros documentos, conta bancária e comentários recolhidos', () => {
  const client = renderNewContact();
  for (const name of ACCORDION) expect(expanded(name)).toBe('false');
  // As seções principais continuam sempre abertas.
  expect(screen.queryByRole('button', { name: 'Identificação' })).toBeNull();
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
