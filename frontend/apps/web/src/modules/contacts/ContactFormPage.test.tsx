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
