import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { QuickAddKind } from '@/app/quickAdd';
import DocumentFormModal from './DocumentFormModal';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<object>()),
  useMe: () => ({ user: { id: 'u1', name: 'Ana Souza' } }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const link = {
  id: 'd1',
  kind: 'LINK',
  description: 'Contrato',
  url: 'https://exemplo.test/a',
  matterId: null,
  matter: null,
  consultationId: 'at1',
  consultation: { id: 'at1', subject: 'Consulta' },
  contactId: 'c1',
  contact: { id: 'c1', name: 'Cliente Um' },
  responsibleId: 'u1',
};

function mount(kind: QuickAddKind = 'DOCUMENT_LINK', document: object = link) {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path === '/documents/d1'
        ? document
        : path === '/lookups/members'
          ? [{ userId: 'u1', name: 'Ana Souza' }]
          : []) as never,
  );
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <FeedbackProvider>
          <DocumentFormModal kind={kind} context={{ editId: 'd1' }} onClose={vi.fn()} />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return put;
}

it('a edição manda só o que mudou, sem desfazer o vínculo que outra pessoa trocou', async () => {
  const put = mount();
  fireEvent.change(await screen.findByDisplayValue('Contrato'), { target: { value: 'Contrato assinado' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put).toHaveBeenCalledOnce());
  expect(put.mock.calls[0]).toEqual(['/documents/d1', { description: 'Contrato assinado' }]);
});

it('tirar o vínculo manda processo e atendimento juntos', async () => {
  const put = mount();
  fireEvent.click(await screen.findByDisplayValue('Consulta'));
  fireEvent.click(await screen.findByText('Limpar seleção'));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put).toHaveBeenCalledOnce());
  expect(put.mock.calls[0]).toEqual(['/documents/d1', { matterId: null, consultationId: null }]);
});

it('salvar de novo depois de baixar não devolve o vínculo que outra pessoa trocou', async () => {
  const text = { ...link, kind: 'STANDARD', url: null, fileName: null, contentHtml: '<p>Texto</p>' };
  const put = mount('DOCUMENT_STANDARD', text);
  put.mockImplementation(
    async (_path, body) =>
      ({
        ...text,
        ...(body as object),
        matterId: 'm2',
        matter: { id: 'm2', title: 'Outro processo' },
        consultationId: null,
        consultation: null,
      }) as never,
  );
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined as never);
  const field = await screen.findByDisplayValue('Contrato');
  fireEvent.change(field, { target: { value: 'Contrato assinado' } });
  fireEvent.click(screen.getByRole('button', { name: 'Baixar PDF' }));
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  fireEvent.change(field, { target: { value: 'Contrato' } });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Salvar' }).hasAttribute('disabled')).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
  expect(put.mock.calls.map((call) => call[1])).toEqual([
    { description: 'Contrato assinado' },
    { description: 'Contrato' },
  ]);
});
