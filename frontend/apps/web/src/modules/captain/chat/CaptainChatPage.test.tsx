import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/lib/api';
import type { ChatMessage, ChatSummary } from './api';
import { CaptainAssistantProvider } from '../assistant/CaptainAssistant';
import CaptainChatPage from './CaptainChatPage';

const quick = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => quick.add }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'u1', name: 'Ana Souza' },
    tenant: { id: 't1', name: 'Escritório Teste', readOnly: false },
    memberships: [],
    features: {},
  }),
  usePerms: () => ({ can: () => true, canCreateActivity: () => true, readOnly: false }),
}));

// A conversa entra pelo lazy() do provider: carregada antes, o primeiro teste não espera a compilação dela.
beforeAll(async () => {
  await import('./CaptainChat');
});

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  vi.restoreAllMocks();
  quick.add.mockReset();
});

const NOW = new Date().toISOString();
const STATUS = {
  available: true,
  ready: true,
  canUse: true,
  features: {
    editor: true,
    publications: true,
    matters: true,
    copilot: true,
    knowledge: true,
    research: true,
    triage: true,
  },
  reason: null,
};
const CONFIG = {
  status: STATUS,
  mentionTypes: ['matter', 'contact', 'activity', 'document', 'publication'],
  skills: [
    {
      id: 'resumo',
      label: 'Resumir processo',
      group: 'Processos e agenda',
      description: 'Situação atual e próximos passos.',
      mention: 'matter',
      placeholder: 'Algo específico?',
    },
    {
      id: 'agenda',
      label: 'Minha semana',
      group: 'Processos e agenda',
      description: 'Prazos dos próximos 7 dias.',
      mention: null,
      placeholder: 'Filtrar?',
    },
    {
      id: 'minuta',
      label: 'Redigir minuta',
      group: 'Redação',
      description: 'Petição simples ou notificação.',
      mention: null,
      placeholder: 'Que minuta?',
    },
  ],
};
const chat = (over: Partial<ChatSummary> = {}): ChatSummary => ({
  id: 'c1',
  title: 'Contrato de honorários',
  pinned: false,
  lastMessageAt: NOW,
  createdAt: NOW,
  ...over,
});
const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'x',
  role: 'ASSISTANT',
  content: '',
  parts: [],
  mentions: [],
  skill: null,
  proposals: [],
  status: 'OK',
  error: null,
  createdAt: NOW,
  ...over,
});

/** Resposta em eventos, partida em pedaços que cortam os quadros no meio (como chegam pela rede). */
function sse(events: [string, unknown][]) {
  const bytes = new TextEncoder().encode(
    events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''),
  );
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 53) controller.enqueue(bytes.slice(i, i + 53));
        controller.close();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );
}

function Where() {
  const l = useLocation();
  return (
    <output aria-label="Endereço">
      {l.pathname}
      {l.search}
    </output>
  );
}

function open(path: string, get: (path: string, query?: unknown) => unknown) {
  vi.spyOn(api, 'get').mockImplementation(async (p: string, q?: unknown) => {
    if (p === '/captain/status') return STATUS as never;
    if (p === '/captain/chat/config') return CONFIG as never;
    const value = get(p, q);
    if (value instanceof Error) throw value;
    return value as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <CaptainAssistantProvider>
          <Routes>
            <Route
              path="/app/captain/:chatId?"
              element={
                <>
                  <CaptainChatPage />
                  <Where />
                </>
              }
            />
          </Routes>
          </CaptainAssistantProvider>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

it('na conversa vazia saúda e sugere; a resposta chega em tempo real, com as consultas, a proposta e a conversa na URL', async () => {
  let created = false;
  const proposal = {
    type: 'DEADLINE',
    title: 'Contestação',
    titleItemId: 't-contestacao',
    date: '2026-03-23',
    time: null,
    matterId: 'm1',
    matterTitle: 'Silva x Banco',
    description: 'Prazo de 15 dias úteis.',
  };
  const answer = 'Você tem **2 prazos** nesta semana.';
  const saved = [
    msg({ id: 'mu1', role: 'USER', content: 'Quais prazos vencem nesta semana?' }),
    msg({
      id: 'ma1',
      content: answer,
      parts: [
        { type: 'tool', name: 'listar_prazos', label: 'Consultando os prazos', summary: '2 resultados' },
        { type: 'text', text: answer },
      ],
      proposals: [proposal as never],
    }),
  ];
  // Depois da resposta, a conversa relida do servidor é a mesma que chegou pelo stream.
  open('/app/captain', (p) => {
    if (p === '/captain/chats')
      return created ? [chat({ id: 'c9', title: 'Quais prazos vencem nesta semana?' })] : [];
    if (p === '/captain/chats/c9')
      return { chat: chat({ id: 'c9', title: 'Quais prazos vencem nesta semana?' }), messages: saved };
    return undefined;
  });
  const response = vi.spyOn(api, 'response').mockImplementation(async () => {
    created = true;
    return sse([
      ['start', { chat: chat({ id: 'c9', title: 'Quais prazos vencem nesta semana?' }), message: saved[0] }],
      ['tool', { index: 0, name: 'listar_prazos', label: 'Consultando os prazos' }],
      ['tool_done', { index: 0, summary: '2 resultados' }],
      ['proposal', { proposal }],
      ['text', { text: 'Você tem **2 prazos** ' }],
      ['text', { text: 'nesta semana.' }],
      ['done', { message: saved[1], chat: chat({ id: 'c9', title: 'Quais prazos vencem nesta semana?' }) }],
    ]);
  });

  expect(await screen.findByRole('heading', { name: 'Como posso ajudar, Ana?' })).toBeTruthy();
  const suggestions = await screen.findByRole('list', { name: 'Sugerido' });
  expect(within(suggestions).getByText('Minha semana')).toBeTruthy();
  // As conversas guardadas não ficam à vista: abrem em "Conversas", no menu da tela cheia.
  expect(screen.queryByText('Suas conversas com o Assistente aparecem aqui. Só você as vê.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Conversas' }));
  expect(await screen.findByText('Suas conversas com o Assistente aparecem aqui. Só você as vê.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));

  const box = screen.getByLabelText('Mensagem para o Assistente');
  fireEvent.change(box, { target: { value: 'Quais prazos vencem nesta semana?' } });
  fireEvent.keyDown(box, { key: 'Enter' });

  expect(
    await screen.findByText(
      (_, el) => el?.tagName === 'P' && el.textContent === 'Você tem 2 prazos nesta semana.',
    ),
  ).toBeTruthy();
  expect(response).toHaveBeenCalledWith(
    'POST',
    '/captain/chat/messages',
    { chatId: null, content: 'Quais prazos vencem nesta semana?', mentions: [], skill: null },
    expect.objectContaining({ headers: { Accept: 'text/event-stream' } }),
  );
  // As sugestões se recolhem (saem da leitura de tela) e o composer é o mesmo: não perde o foco nem o que estiver nele.
  expect(screen.queryByRole('list', { name: 'Sugerido' })).toBeNull();
  expect(screen.getByLabelText('Mensagem para o Assistente')).toBe(box);
  await waitFor(() => expect(screen.getByLabelText('Endereço').textContent).toBe('/app/captain/c9'));
  expect(screen.getByText(/^Quais prazos vencem nesta semana\?$/, { selector: 'header p' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Conversas' }));
  const history = await screen.findByRole('navigation', { name: 'Histórico de conversas' });
  expect(
    await within(history).findByRole('button', { name: 'Quais prazos vencem nesta semana?' }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));

  // As etapas ficam à vista, no passado, com o que cada consulta encontrou.
  expect(screen.getByText('Consultou prazos e audiências')).toBeTruthy();
  expect(screen.getByText(/2 resultados/)).toBeTruthy();

  expect(screen.getByText('Contestação')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Revisar e criar' }));
  expect(quick.add).toHaveBeenCalledWith(
    'DEADLINE',
    expect.objectContaining({
      title: 'Contestação',
      titleItemId: 't-contestacao',
      date: '2026-03-23',
      matterId: 'm1',
      matterLabel: 'Silva x Banco',
      description: 'Prazo de 15 dias úteis.',
    }),
  );
});

it('abre a conversa guardada, salva a minuta nos documentos, refaz a última resposta e exclui a conversa', async () => {
  const minuta = {
    type: 'DOCUMENT',
    title: 'Notificação extrajudicial',
    content: '## Notificação\n\nPrezado senhor, **notificamos**…',
    matterId: 'm1',
    matterTitle: 'Silva x Banco',
    contactId: null,
    contactName: null,
  };
  open('/app/captain/c1', (p) => {
    if (p === '/captain/chats')
      return [chat(), chat({ id: 'c2', title: 'Audiência de amanhã', pinned: true })];
    if (p === '/captain/chats/c1')
      return {
        chat: chat(),
        messages: [
          msg({
            id: 'm-u',
            role: 'USER',
            content: 'Redija a notificação',
            skill: 'minuta',
            mentions: [{ type: 'matter', id: 'm1', label: 'Silva x Banco' }],
          }),
          msg({
            id: 'm-a',
            content: 'Segue a minuta.',
            parts: [{ type: 'text', text: 'Segue a minuta.' }],
            proposals: [minuta as never],
          }),
        ],
      };
    return undefined;
  });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'd1' } as never);
  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined as never);

  expect(await screen.findByText('Segue a minuta.')).toBeTruthy();
  expect(screen.getByText(/^Contrato de honorários$/, { selector: 'header p' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Silva x Banco' }).getAttribute('href')).toBe('/app/matters/m1');
  expect(screen.getByText('/Redigir minuta')).toBeTruthy();
  // A conversa aberta fica marcada nas recentes do menu da tela cheia.
  expect(
    within(screen.getByRole('navigation', { name: 'Menu do Assistente' }))
      .getByRole('button', { name: 'Contrato de honorários' })
      .getAttribute('aria-current'),
  ).toBe('page');
  fireEvent.click(screen.getByRole('button', { name: 'Conversas' }));
  const history = await screen.findByRole('navigation', { name: 'Histórico de conversas' });
  expect(within(history).getByRole('region', { name: 'Fixadas' })).toBeTruthy();
  expect(
    within(within(history).getByRole('region', { name: 'Hoje' })).getByRole('button', {
      name: 'Contrato de honorários',
    }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));

  // A minuta abre no painel ao lado do chat; de lá ela é salva.
  fireEvent.click(screen.getByRole('button', { name: 'Abrir documento Notificação extrajudicial' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Salvar nos documentos' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/documents/draft', {
      description: 'Notificação extrajudicial',
      contentHtml: '<h2>Notificação</h2><p>Prezado senhor, <strong>notificamos</strong>…</p>',
      matterId: 'm1',
      contactId: undefined,
      origin: 'CAPTAIN',
      blankTemplate: false,
    }),
  );
  expect(await screen.findByRole('button', { name: 'Abrir documento' })).toBeTruthy();

  const response = vi.spyOn(api, 'response').mockImplementation(async () =>
    sse([
      ['start', { chat: chat(), message: msg({ id: 'm-u', role: 'USER', content: 'Redija a notificação' }) }],
      ['text', { text: 'Nova versão da minuta.' }],
      [
        'done',
        {
          message: msg({
            id: 'm-a2',
            content: 'Nova versão da minuta.',
            parts: [{ type: 'text', text: 'Nova versão da minuta.' }],
          }),
          chat: chat(),
        },
      ],
    ]),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Refazer a resposta' }));
  expect(await screen.findByText('Nova versão da minuta.')).toBeTruthy();
  expect(screen.queryByText('Segue a minuta.')).toBeNull();
  expect(response).toHaveBeenCalledWith(
    'POST',
    '/captain/chat/messages',
    { chatId: 'c1', regenerate: true },
    expect.anything(),
  );

  fireEvent.click(screen.getByRole('button', { name: 'Opções da conversa' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Excluir' }));
  const dialog = await screen.findByRole('dialog', { name: 'Excluir conversa?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/captain/chats/c1'));
  await waitFor(() => expect(screen.getByLabelText('Endereço').textContent).toBe('/app/captain'));
});

it('renomeia a conversa aberta pela lista ou pelo cabeçalho, com um campo só e já focado', async () => {
  let title = 'Contrato de honorários';
  open('/app/captain/c1', (p) => {
    if (p === '/captain/chats') return [chat({ title })];
    if (p === '/captain/chats/c1')
      return {
        chat: chat({ title }),
        messages: [msg({ id: 'm-a', content: 'Oi.', parts: [{ type: 'text', text: 'Oi.' }] })],
      };
    return undefined;
  });
  const patch = vi.spyOn(api, 'patch').mockImplementation(async (_p: string, body?: unknown) => {
    title = (body as { title: string }).title;
    return chat({ title }) as never;
  });
  expect(await screen.findByText('Oi.')).toBeTruthy();

  // Pela lista (as recentes do menu da tela cheia): a conversa aberta também está no cabeçalho, mas só a lista vira
  // campo (dois campos disputavam o foco).
  const list = await screen.findByRole('navigation', { name: 'Menu do Assistente' });
  fireEvent.click(
    await within(list).findByRole('button', { name: 'Opções da conversa Contrato de honorários' }),
  );
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Renomear' }));
  const field = await screen.findByRole('textbox', { name: 'Nome da conversa' });
  expect(screen.getAllByRole('textbox', { name: 'Nome da conversa' })).toHaveLength(1);
  expect(
    within(screen.getByRole('navigation', { name: 'Menu do Assistente' })).getByRole('textbox'),
  ).toBe(field);
  await waitFor(() => expect(document.activeElement).toBe(field));
  fireEvent.change(field, { target: { value: 'Honorários do contrato novo' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith('/captain/chats/c1', { title: 'Honorários do contrato novo' }),
  );
  // O nome novo aparece no cabeçalho.
  expect(await screen.findByText(/^Honorários do contrato novo$/, { selector: 'header p' })).toBeTruthy();

  // Pelo cabeçalho: o campo fica no lugar do título e o Escape desiste sem gravar.
  fireEvent.click(screen.getByRole('button', { name: 'Opções da conversa' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Renomear' }));
  const inHeader = await screen.findByRole('textbox', { name: 'Nome da conversa' });
  expect(screen.getAllByRole('textbox', { name: 'Nome da conversa' })).toHaveLength(1);
  expect(inHeader.closest('header')).toBeTruthy();
  fireEvent.keyDown(inHeader, { key: 'Escape' });
  expect(screen.queryByRole('textbox', { name: 'Nome da conversa' })).toBeNull();
  expect(patch).toHaveBeenCalledTimes(1);
});

it('a pergunta recusada antes de começar volta para a caixa; parar guarda a resposta como interrompida', async () => {
  open('/app/captain', (p) => {
    if (p === '/captain/chats') return [];
    if (p === '/captain/chats/c5')
      return {
        chat: chat({ id: 'c5', title: 'Resuma o processo' }),
        messages: [msg({ id: 'u5', role: 'USER', content: 'Resuma o processo' })],
      };
    return undefined;
  });
  const response = vi
    .spyOn(api, 'response')
    .mockRejectedValueOnce(
      new ApiError(422, 'CAPTAIN_LIMIT', 'O escritório chegou ao teto de ações do mês.'),
    );
  const box = (await screen.findByLabelText('Mensagem para o Assistente')) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: 'Resuma o processo' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(await screen.findByText('O escritório chegou ao teto de ações do mês.')).toBeTruthy();
  await waitFor(() =>
    expect((screen.getByLabelText('Mensagem para o Assistente') as HTMLTextAreaElement).value).toBe(
      'Resuma o processo',
    ),
  );
  expect(screen.getByRole('heading', { name: 'Como posso ajudar, Ana?' })).toBeTruthy();

  response.mockImplementationOnce(async (_m, _p, _b, options) => {
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              `event: start\ndata: ${JSON.stringify({ chat: chat({ id: 'c5', title: 'Resuma o processo' }), message: msg({ id: 'u5', role: 'USER', content: 'Resuma o processo' }) })}\n\n`,
            ),
          );
          controller.enqueue(
            encoder.encode(`event: text\ndata: ${JSON.stringify({ text: 'Começando o resumo' })}\n\n`),
          );
          options?.signal?.addEventListener('abort', () =>
            controller.error(new DOMException('Interrompida', 'AbortError')),
          );
        },
      }),
    );
  });
  const again = screen.getByLabelText('Mensagem para o Assistente');
  fireEvent.keyDown(again, { key: 'Enter' });
  expect(await screen.findByText('Começando o resumo')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Parar a resposta' }));
  expect(await screen.findByText('Resposta interrompida.')).toBeTruthy();
  expect(screen.getByText('Começando o resumo')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Enviar' })).toBeTruthy();
});

it('ao trocar de conversa, a resposta segue em segundo plano sem fechar a leitura', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue(undefined as never);
  let signal: AbortSignal | undefined;
  let finish = () => {};
  vi.spyOn(api, 'response').mockImplementation(async (_m, _p, _b, options) => {
    signal = options?.signal;
    const encoder = new TextEncoder();
    const frame = (event: string, data: unknown) =>
      encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            frame('start', { chat: chat(), message: msg({ id: 'u5', role: 'USER', content: 'Resuma' }) }),
          );
          controller.enqueue(frame('text', { text: 'Começando' }));
          finish = () => {
            controller.enqueue(frame('done', { message: msg({ id: 'a5', content: 'Pronto' }), chat: chat() }));
            controller.close();
          };
        },
      }),
    );
  });
  let saved: ChatMessage[] = [];
  open('/app/captain/c1', (p) =>
    p === '/captain/chats/c1' ? { chat: chat(), messages: saved } : p === '/captain/chats' ? [chat()] : [],
  );
  const box = await screen.findByLabelText('Mensagem para o Assistente');
  fireEvent.change(box, { target: { value: 'Resuma' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(await screen.findByText('Começando')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Novo chat' })[0]);
  await waitFor(() => expect(screen.queryByText('Começando')).toBeNull());
  expect(signal?.aborted).toBe(false);
  expect(post).not.toHaveBeenCalledWith('/captain/chats/c1/stop');
  saved = [
    msg({ id: 'u5', role: 'USER', content: 'Resuma' }),
    msg({ id: 'a5', content: 'Pronto', parts: [{ type: 'text', text: 'Pronto' }] }),
  ];
  finish();
  // A resposta que terminou não invade a conversa nova, e está na conversa dela quando a pessoa volta.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByText('Pronto')).toBeNull();
  fireEvent.click(screen.getAllByText('Contrato de honorários')[0]);
  expect(await screen.findByText('Pronto')).toBeTruthy();
});

it('de volta à conversa, acompanha a resposta que segue no servidor até o fim e pode parar', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue(undefined as never);
  const question = msg({ id: 'u1', role: 'USER', content: 'Analise' });
  const live = msg({ id: 'a1', status: 'STREAMING', live: true, startedAt: NOW, parts: [{ type: 'text', text: 'Até aqui' }] });
  let answer = live;
  open('/app/captain/c1', (p) =>
    p === '/captain/chats/c1' ? { chat: chat(), messages: [question, answer] } : p === '/captain/chats' ? [chat()] : [],
  );
  expect(await screen.findByText('Até aqui')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Parar a resposta' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/captain/chats/c1/stop'));
  answer = msg({ id: 'a1', parts: [{ type: 'text', text: 'Até aqui e o fim' }] });
  expect(await screen.findByText('Até aqui e o fim', {}, { timeout: 4000 })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Enviar' })).toBeTruthy();
});

it('sem o Assistente ligado no escritório, explica e leva às configurações', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (p: string) =>
      (p === '/captain/status' ? { available: true, features: { copilot: false } } : []) as never,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app/captain']}>
        <FeedbackProvider>
          <CaptainAssistantProvider>
          <Routes>
            <Route path="/app/captain/:chatId?" element={<CaptainChatPage />} />
            <Route path="*" element={<Where />} />
          </Routes>
          </CaptainAssistantProvider>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('O Assistente não está ativo neste escritório')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Abrir as configurações do Assistente' }));
  await waitFor(() => expect(screen.getByLabelText('Endereço').textContent).toBe('/app/config/captain'));
});

it('vindo de um processo, a caixa já chega com o processo citado (pelo estado da navegação, fora da URL)', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (p: string) =>
      (p === '/captain/status' ? STATUS : p === '/captain/chat/config' ? CONFIG : []) as never,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/app/captain',
            state: { captain: { mention: { type: 'matter', id: 'm1', label: 'Silva x Banco' } } },
          },
        ]}
      >
        <FeedbackProvider>
          <CaptainAssistantProvider>
          <Routes>
            <Route
              path="/app/captain/:chatId?"
              element={
                <>
                  <CaptainChatPage />
                  <Where />
                </>
              }
            />
          </Routes>
          </CaptainAssistantProvider>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  // O item citado vira um selo na caixa, com o × para tirá-lo.
  expect(await screen.findByRole('button', { name: 'Tirar Silva x Banco' })).toBeTruthy();
  expect(screen.getByText('Silva x Banco')).toBeTruthy();
  expect(screen.getByLabelText('Endereço').textContent).toBe('/app/captain');
});
