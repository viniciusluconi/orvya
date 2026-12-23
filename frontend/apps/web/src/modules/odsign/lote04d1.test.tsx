import { useState, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import type { RecipientDraft } from './api';
import { newRecipient } from './EnvelopeComposePage';
import { RecipientCard } from './RecipientCard';

const contacts: Record<string, { id: string; name: string; emails?: object[]; phones?: object[] }> = {
  ana: {
    id: 'ana',
    name: 'Ana Ré',
    emails: [{ address: 'ana@re.com' }],
    phones: [{ type: 'MOBILE_PERSONAL', number: '11911111111' }],
  },
  beto: { id: 'beto', name: 'Beto Cliente' },
  caio: { id: 'caio', name: 'Caio Celular', phones: [{ type: 'MOBILE_PERSONAL', number: '11933333333' }] },
};

let current: RecipientDraft;
function Card({ start }: { start: Partial<RecipientDraft> }) {
  const [value, setValue] = useState(() => newRecipient({ channel: 'email', ...start }));
  current = value;
  return (
    <RecipientCard
      index={0}
      value={value}
      errors={{}}
      signingOrder={false}
      contactName={value.contactId}
      onUnlinkContact={() => setValue((v) => ({ ...v, contactId: null }))}
      onChange={(patch) => setValue((v) => ({ ...v, ...patch }))}
    />
  );
}

const show = (start: Partial<RecipientDraft> = {}) => {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    const id = /^\/contacts\/(\w+)$/.exec(path)?.[1];
    if (id) return contacts[id] as never;
    if (path.includes('suggest'))
      return Object.values(contacts).map((c) => ({ id: c.id, label: c.name })) as never;
    throw new Error(path);
  });
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FeedbackProvider>
        <MemoryRouter>{children}</MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>
  );
  render(wrap(<Card start={start} />));
};

const pick = async (id: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Preencher com um contato do Orvya' }));
  const search = await screen.findByRole('combobox', { name: /contato/i });
  fireEvent.focus(search);
  fireEvent.change(search, { target: { value: contacts[id].name.slice(0, 4) } });
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(contacts[id].name) }));
  await waitFor(() => expect(current.contactId).toBe(id));
};
const data = () => [current.name, current.email, current.phone];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ODSign › Destinatário a partir de um contato', () => {
  it('trocar o contato não deixa o e-mail nem o celular da pessoa anterior', async () => {
    show();
    await pick('ana');
    expect(data()).toEqual(['Ana Ré', 'ana@re.com', '11911111111']);
    await pick('caio');
    expect(data()).toEqual(['Caio Celular', '', '11933333333']);
    await pick('ana');
    await pick('beto');
    expect(data()).toEqual(['Beto Cliente', '', '']);
  });

  it('nem depois de desfazer o vínculo com o contato anterior', async () => {
    show();
    await pick('ana');
    fireEvent.click(screen.getByRole('button', { name: /desvincular|remover.*contato/i }));
    await waitFor(() => expect(current.contactId).toBeNull());
    await pick('beto');
    expect(data()).toEqual(['Beto Cliente', '', '']);
  });

  it('nem o que foi digitado para o contato anterior, depois de desfazer o vínculo', async () => {
    show();
    await pick('beto');
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), { target: { value: 'beto@novo.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Desvincular o contato' }));
    await waitFor(() => expect(current.contactId).toBeNull());
    expect(current.email).toBe('beto@novo.com');
    await pick('caio');
    expect(data()).toEqual(['Caio Celular', '', '11933333333']);

    // Digitado depois de desvincular, já é para a próxima pessoa.
    fireEvent.click(screen.getByRole('button', { name: 'Desvincular o contato' }));
    await waitFor(() => expect(current.contactId).toBeNull());
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), {
      target: { value: 'beto@outro.com' },
    });
    await pick('beto');
    expect(data()).toEqual(['Beto Cliente', 'beto@outro.com', '']);
  });

  it('no envelope copiado, os dados do destinatário sem contato ligado também saem', async () => {
    show({ name: 'Ana Ré', email: 'ana@re.com', phone: '+5511911111111' });
    await pick('beto');
    expect(data()).toEqual(['Beto Cliente', '', '']);
  });

  it('o que a pessoa digitou antes de escolher o contato fica', async () => {
    show({ email: 'ana@re.com' });
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), { target: { value: 'beto@novo.com' } });
    await pick('beto');
    expect(data()).toEqual(['Beto Cliente', 'beto@novo.com', '']);
    // Já é dado do Beto: não vai para a próxima pessoa.
    await pick('caio');
    expect(data()).toEqual(['Caio Celular', '', '11933333333']);
  });
});
