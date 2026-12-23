import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { EnvelopeDetail } from './api';
import { LinkModal } from './parts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const envelope = {
  id: 'e1',
  subject: 'Contrato',
  contact: { id: 'c1', name: 'Cliente Um' },
  matter: { id: 'm1', title: 'Processo da cliente', cnjNumber: null },
  matterRestricted: false,
  signedDocument: null,
};

function mount(patch: object = {}) {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path.endsWith('/contacts')
        ? [{ id: 'c2', name: 'Cliente Dois' }]
        : path.endsWith('/matters')
          ? [{ id: 'm2', title: 'Outro processo' }]
          : []) as never,
  );
  const save = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FeedbackProvider>
        <LinkModal envelope={{ ...envelope, ...patch } as unknown as EnvelopeDetail} onClose={vi.fn()} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return save;
}
async function clear(label: string) {
  fireEvent.click(await screen.findByLabelText(label));
  fireEvent.click(await screen.findByText('Limpar seleção'));
}
async function sent(save: ReturnType<typeof mount>) {
  fireEvent.click(screen.getByRole('button', { name: 'Salvar vínculos' }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  return save.mock.calls[0];
}

it('mudar só o contato não devolve o processo que estava aberto', async () => {
  const save = mount();
  await screen.findByDisplayValue('Cliente Um');
  await clear('Contato');
  expect(await sent(save)).toEqual(['/odsign/envelopes/e1', { contactId: null }]);
});

it('mudar só o processo não devolve o contato que estava aberto', async () => {
  const save = mount();
  await screen.findByDisplayValue('Processo da cliente');
  await clear('Processo ou caso');
  expect(await sent(save)).toEqual(['/odsign/envelopes/e1', { matterId: null }]);
});

it('o processo que a pessoa não pode ver continua vinculado', async () => {
  const save = mount({ matter: null, matterRestricted: true });
  await screen.findByDisplayValue('Cliente Um');
  await clear('Contato');
  expect(await sent(save)).toEqual(['/odsign/envelopes/e1', { contactId: null }]);
});
