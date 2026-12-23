import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { MessageContext, MessageTemplate } from './api';
import { SendMessageModal } from './SendMessageModal';
import { MessagesTab } from './MessagesTab';

vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ can: () => false, readOnly: false }),
}));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const CONTEXT: MessageContext = {
  contact: { id: 'c1', name: 'Ana' },
  optOutAt: null,
  emails: [
    { address: 'velho@ana.test', blocked: 'SUPPRESSED' },
    { address: 'ana@ana.test', blocked: null },
  ],
  phones: [{ number: '11987654321', type: 'WHATSAPP' }],
  matters: [{ id: 'm1', title: 'Ana x Banco', cnjNumber: null }],
};
const TEMPLATES: MessageTemplate[] = [
  {
    id: 't1',
    kind: 'TEMPLATE',
    name: 'Boas-vindas',
    subject: 'Olá, {{cliente.nome}}',
    body: 'Bem-vinda, {{cliente.nome}}.',
  },
];

function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>{node}</FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockGet(extra: Record<string, unknown> = {}) {
  return vi.spyOn(api, 'get').mockImplementation(((path: string) => {
    if (path in extra) return Promise.resolve(extra[path]);
    if (path === '/messages/context') return Promise.resolve(CONTEXT);
    if (path === '/message-templates') return Promise.resolve(TEMPLATES);
    return Promise.resolve([]);
  }) as never);
}

it('envia e-mail com modelo preenchido e só para endereço que recebe', async () => {
  mockGet();
  const post = vi
    .spyOn(api, 'post')
    .mockImplementation(((path: string) =>
      Promise.resolve(
        path === '/messages/render' ? { subject: 'Olá, Ana', body: 'Bem-vinda, Ana.' } : { id: 'msg1' },
      )) as never);
  const onClose = vi.fn();
  mount(<SendMessageModal contactId="c1" onClose={onClose} />);
  const dialog = await screen.findByRole('dialog', { name: 'Enviar mensagem' });
  const to = within(dialog).getByLabelText(/Para/) as HTMLSelectElement;
  await waitFor(() => expect(to.value).toBe('ana@ana.test'));
  expect(
    (within(dialog).getByRole('option', { name: 'velho@ana.test (não recebe)' }) as HTMLOptionElement)
      .disabled,
  ).toBe(true);

  fireEvent.change(within(dialog).getByLabelText('Modelo'), { target: { value: 't1' } });
  await waitFor(() =>
    expect((within(dialog).getByLabelText(/Assunto/) as HTMLInputElement).value).toBe('Olá, Ana'),
  );
  expect((within(dialog).getByLabelText(/Mensagem/) as HTMLTextAreaElement).value).toBe('Bem-vinda, Ana.');
  fireEvent.change(within(dialog).getByLabelText('Processo'), { target: { value: 'm1' } });
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/messages/render', expect.objectContaining({ matterId: 'm1' })),
  );
  await waitFor(() =>
    expect(
      (within(dialog).getByRole('button', { name: 'Enviar e-mail' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );

  fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar e-mail' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/messages/email', {
      contactId: 'c1',
      matterId: 'm1',
      templateId: 't1',
      to: 'ana@ana.test',
      subject: 'Olá, Ana',
      body: 'Bem-vinda, Ana.',
    }),
  );
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

it('WhatsApp abre a conversa pelo link wa.me devolvido', async () => {
  mockGet();
  const win = { opener: {}, location: { href: '' }, close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(win as never);
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ message: { id: 'msg1' }, url: 'https://wa.me/5511987654321?text=Oi' } as never);
  mount(<SendMessageModal contactId="c1" onClose={vi.fn()} />);
  const dialog = await screen.findByRole('dialog', { name: 'Enviar mensagem' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'WhatsApp' }));
  await waitFor(() =>
    expect((within(dialog).getByLabelText(/Para/) as HTMLSelectElement).value).toBe('11987654321'),
  );
  expect(within(dialog).queryByLabelText(/Assunto/)).toBeNull();
  fireEvent.change(within(dialog).getByLabelText(/Mensagem/), { target: { value: 'Oi' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Abrir no WhatsApp' }));
  await waitFor(() => expect(win.location.href).toBe('https://wa.me/5511987654321?text=Oi'));
  expect(post).toHaveBeenCalledWith(
    '/messages/whatsapp',
    expect.objectContaining({ to: '11987654321', body: 'Oi' }),
  );
  expect(win.opener).toBeNull();
});

it('histórico do contato lista as mensagens com canal, processo e situação', async () => {
  mockGet({
    '/messages': [
      {
        id: 'msg1',
        channel: 'EMAIL',
        toAddress: 'ana@ana.test',
        subject: 'Andamento',
        body: 'Seu processo andou.',
        createdAt: '2026-12-16T12:00:00.000Z',
        status: 'SENT',
        sentAt: null,
        sentBy: { id: 'u1', name: 'Bruno' },
        contact: { id: 'c1', name: 'Ana' },
        matter: { id: 'm1', title: 'Ana x Banco' },
      },
    ],
  });
  mount(<MessagesTab contactId="c1" />);
  expect(await screen.findByText('Andamento')).toBeTruthy();
  expect(screen.getByText('Enviado')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Ana x Banco' }).getAttribute('href')).toBe('/app/matters/m1');
  expect(screen.getByRole('button', { name: 'Enviar mensagem' })).toBeTruthy();
});

it('e-mail devolvido aparece como "Voltou" e situação desconhecida não quebra a aba', async () => {
  const base = {
    channel: 'EMAIL',
    toAddress: 'ana@ana.test',
    body: 'Texto',
    createdAt: '2026-12-16T12:00:00.000Z',
    sentAt: null,
    sentBy: { id: 'u1', name: 'Bruno' },
    contact: { id: 'c1', name: 'Ana' },
    matter: null,
  };
  mockGet({
    '/messages': [
      { ...base, id: 'm1', subject: 'Devolvido', status: 'BOUNCED' },
      { ...base, id: 'm2', subject: 'Estranho', status: 'ALGO_NOVO' },
    ],
  });
  mount(<MessagesTab contactId="c1" />);
  expect(await screen.findByText('Voltou')).toBeTruthy();
  expect(screen.getByText('Sem situação')).toBeTruthy();
});

it('no processo, trocar o contato limpa o texto já personalizado pelo modelo', async () => {
  mockGet();
  vi.spyOn(api, 'post').mockResolvedValue({ subject: 'Olá, Ana', body: 'Bem-vinda, Ana.' } as never);
  mount(
    <SendMessageModal
      contacts={[
        { id: 'c1', name: 'Ana' },
        { id: 'c2', name: 'Bruno' },
      ]}
      matterId="m1"
      onClose={vi.fn()}
    />,
  );
  const dialog = await screen.findByRole('dialog', { name: 'Enviar mensagem' });
  fireEvent.change(await within(dialog).findByLabelText('Modelo'), { target: { value: 't1' } });
  await waitFor(() =>
    expect((within(dialog).getByLabelText(/Mensagem/) as HTMLTextAreaElement).value).toBe('Bem-vinda, Ana.'),
  );
  fireEvent.change(within(dialog).getByLabelText(/Contato/), { target: { value: 'c2' } });
  expect((within(dialog).getByLabelText(/Mensagem/) as HTMLTextAreaElement).value).toBe('');
  expect((within(dialog).getByLabelText(/Assunto/) as HTMLInputElement).value).toBe('');
  expect((within(dialog).getByLabelText('Modelo') as HTMLSelectElement).value).toBe('');
});
it('trocar o processo refaz o modelo com os dados do processo escolhido', async () => {
  mockGet();
  vi.spyOn(api, 'post').mockImplementation(((_path: string, input: { matterId: string | null }) =>
    Promise.resolve({
      subject: 'Olá, Ana',
      body: input.matterId ? 'Seu processo Ana x Banco.' : 'Seu processo .',
    })) as never);
  mount(<SendMessageModal contactId="c1" onClose={vi.fn()} />);
  const dialog = await screen.findByRole('dialog', { name: 'Enviar mensagem' });
  fireEvent.change(await within(dialog).findByLabelText('Modelo'), { target: { value: 't1' } });
  const text = () => (within(dialog).getByLabelText(/Mensagem/) as HTMLTextAreaElement).value;
  await waitFor(() => expect(text()).toBe('Seu processo .'));
  fireEvent.change(within(dialog).getByLabelText('Processo'), { target: { value: 'm1' } });
  await waitFor(() => expect(text()).toBe('Seu processo Ana x Banco.'));
  fireEvent.change(within(dialog).getByLabelText('Processo'), { target: { value: '' } });
  await waitFor(() => expect(text()).toBe('Seu processo .'));
});

it('trocar o processo não apaga resposta rápida nem texto editado e avisa para conferir', async () => {
  vi.spyOn(api, 'get').mockImplementation(((path: string) => {
    if (path === '/messages/context') return Promise.resolve(CONTEXT);
    if (path === '/message-templates')
      return Promise.resolve([
        ...TEMPLATES,
        { id: 'q1', kind: 'QUICK', name: 'Prazo', subject: null, body: 'Prazo do {{processo.titulo}}.' },
      ]);
    return Promise.resolve([]);
  }) as never);
  const post = vi.spyOn(api, 'post').mockImplementation(((_path: string, input: { body: string }) =>
    Promise.resolve({
      subject: null,
      body: input.body.startsWith('Prazo') ? 'Prazo do .' : 'Olá.',
    })) as never);
  mount(<SendMessageModal contactId="c1" onClose={vi.fn()} />);
  const dialog = await screen.findByRole('dialog', { name: 'Enviar mensagem' });
  const text = () => (within(dialog).getByLabelText(/Mensagem/) as HTMLTextAreaElement).value;
  fireEvent.change(within(dialog).getByLabelText(/Mensagem/), { target: { value: 'Oi, Ana.' } });
  fireEvent.change(await within(dialog).findByLabelText('Modelo'), { target: { value: 'q1' } });
  await waitFor(() => expect(text()).toBe('Oi, Ana.\n\nPrazo do .'));
  const renders = post.mock.calls.length;
  fireEvent.change(within(dialog).getByLabelText('Processo'), { target: { value: 'm1' } });
  expect(text()).toBe('Oi, Ana.\n\nPrazo do .');
  expect(post.mock.calls.length).toBe(renders);
  expect(within(dialog).getByText(/personalizado com outro processo/)).toBeTruthy();
});

it('trocar o processo não troca o assunto editado', async () => {
  mockGet();
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ subject: 'Olá, Ana', body: 'Bem-vinda, Ana.' } as never);
  mount(<SendMessageModal contactId="c1" onClose={vi.fn()} />);
  const dialog = await screen.findByRole('dialog', { name: 'Enviar mensagem' });
  fireEvent.change(await within(dialog).findByLabelText('Modelo'), { target: { value: 't1' } });
  const subject = () => within(dialog).getByLabelText(/Assunto/) as HTMLInputElement;
  await waitFor(() => expect(subject().value).toBe('Olá, Ana'));
  fireEvent.change(subject(), { target: { value: 'Assunto meu' } });
  const renders = post.mock.calls.length;
  fireEvent.change(within(dialog).getByLabelText('Processo'), { target: { value: 'm1' } });
  expect(post.mock.calls.length).toBe(renders);
  expect(subject().value).toBe('Assunto meu');
  expect(within(dialog).getByText(/personalizado com outro processo/)).toBeTruthy();
});

it('histórico pagina e a janela avisa que há mais processos do que os da lista', async () => {
  mockGet({
    '/messages': {
      items: [
        {
          id: 'msg1',
          channel: 'EMAIL',
          toAddress: 'ana@ana.test',
          subject: 'Andamento',
          body: 'Seu processo andou.',
          createdAt: '2026-12-16T12:00:00.000Z',
          status: 'SENT',
          sentAt: null,
          sentBy: { id: 'u1', name: 'Bruno' },
          contact: { id: 'c1', name: 'Ana' },
          matter: null,
        },
      ],
      nextCursor: 'x',
      total: 210,
    },
    '/messages/context': { ...CONTEXT, mattersTotal: 52 },
  });
  mount(<MessagesTab contactId="c1" />);
  expect(await screen.findByText('Andamento')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Próxima página' })).toBeTruthy();
  expect(document.body.textContent).toContain('210');
  fireEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }));
  expect(await screen.findByText(/para outro, envie pela ficha do processo/)).toBeTruthy();
});
