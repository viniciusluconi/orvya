import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import SupportPage, { lastSeq, mergeThread } from './SupportPage';
import { firstName, type AssistantStatus, type InItem, type OutItem, type SupportDetail, type SupportList, type SupportRow, type SupportThread } from './types';
import { WaText } from './wa';

const auth = vi.hoisted(() => ({ features: { support: true } as Record<string, boolean>, role: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'me', name: 'Ana', platformRole: auth.role, platformAreas: ['CLIENTS', 'PLATFORM'], isPrimarySuperAdmin: false }, memberships: [], features: auth.features }),
}));
vi.mock('@/pages/NotFoundPage', () => ({ default: () => 'Página não encontrada' }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  vi.useRealTimers();
  auth.features = { support: true };
  auth.role = 'SUPER_ADMIN';
});

const COUNTS = { waiting: 0, mine: 0, unread: 1, attention: 1 };
const ROW: SupportRow = {
  id: 'c1', channel: 'WHATSAPP', title: 'Maria Silva', phone: '+55 45 99182-7364', username: null, preview: 'Oi, preciso de ajuda', direction: 'IN',
  lastMessageAt: '2026-11-13T12:00:00.000000Z', unread: 1, mode: 'AI', waiting: false, assignee: null, windowOpen: true, verified: false,
  tenants: ['Silva Advogados'], portal: [], rating: null, closed: false, hasInbound: true,
};
const MEDIA = { label: 'Imagem', maxMb: 5, accept: '.jpg,.png,image/jpeg,image/png' };
const DETAIL: SupportDetail = {
  ...ROW,
  contact: { id: 'k1', name: 'Maria Silva', nameSource: 'WHATSAPP', saved: null, profileName: 'Maria S.', number: '+5545991827364', phone: '+55 45 99182-7364', bsuid: null, username: null, email: null },
  user: null, verifiedUser: null, windowEndsAt: '2026-11-14T12:00:00.000000Z', handoffReason: null, handoffAt: null, openedAt: '2026-11-13T12:00:00.000000Z', closedAt: null,
  awaitingRating: false, ratingComment: null, channelReady: true, channelReason: null, replyBlocked: null,
  capabilities: { windowHours: 24, templates: true, buttons: true, media: { image: MEDIA, video: { ...MEDIA, label: 'Vídeo' }, audio: { ...MEDIA, label: 'Áudio' }, document: { ...MEDIA, label: 'Documento' } }, maxText: 4096 },
};
const inbound = (seq: string, text: string, at = '2026-11-13T12:00:00.000000Z'): InItem => ({ key: `m-in${seq}`, kind: 'in', id: `in${seq}`, seq, at, type: 'text', typeLabel: null, text, media: null, interactive: null, intent: null });
const outbound = (seq: string, text: string, extra: Partial<OutItem> = {}): OutItem => ({
  key: `m-out${seq}`, kind: 'out', id: `out${seq}`, seq, at: '2026-11-13T12:00:05.000000Z', type: 'text', typeLabel: null, text, media: null, author: 'SYSTEM', label: 'Resposta automática',
  template: null, interactive: null, status: 'sent', statusLabel: 'Enviada', error: null, pricing: null, ...extra,
});
const THREAD: SupportThread = { conversation: DETAIL, counts: COUNTS, items: [inbound('1', 'Oi, preciso de ajuda'), outbound('2', 'Obrigado pela avaliação!')], hasMore: false, since: '2026-11-13T12:00:00.000Z' };
const LIST: SupportList = { conversations: [ROW], more: false, counts: COUNTS, quickReplies: [{ shortcut: 'oi', text: 'Olá, {nome}! Como posso ajudar?' }], hours: 'dias úteis, das 9h às 18h', channel: { ready: true, reason: null } };

// Chat do site: e-mail no lugar do celular, sem janela, modelos, botões nem arquivos; a IA só com a chave dos ajustes.
const SITE_ROW: SupportRow = {
  ...ROW, id: 's1', channel: 'SITE', assistant: false, title: 'Joana Lima', phone: null, email: 'joana@exemplo.com.br', preview: 'Quero saber dos planos', unread: 0,
  mode: 'HUMAN', waiting: true, tenants: [],
};
const SITE_DETAIL: SupportDetail = {
  ...SITE_ROW,
  contact: { id: 'k2', name: 'Joana Lima', nameSource: null, saved: null, profileName: null, number: null, phone: null, bsuid: null, username: null, email: 'joana@exemplo.com.br' },
  user: null, verifiedUser: null, windowEndsAt: null, handoffReason: 'Chat do site (sem assistente de IA)', handoffAt: '2026-11-13T12:00:00.000000Z', openedAt: '2026-11-13T12:00:00.000000Z', closedAt: null,
  awaitingRating: false, ratingComment: null, channelReady: true, channelReason: null, replyBlocked: null,
  capabilities: { windowHours: null, templates: false, buttons: false, media: {}, maxText: 1000, assistant: false },
  site: { page: '/precos', present: true },
};
const ASSISTANT: AssistantStatus = { enabled: true, ready: true, issues: [], paused: false, active: true, model: 'claude-opus-5-5', modelLabel: 'Claude Opus 5.5', effort: 'medium', dailyBudgetUsd: 5, spentToday: 0 };

function Location() {
  const location = useLocation();
  return <output aria-label="Endereço">{location.pathname}{location.search}</output>;
}

function renderPage(path = '/superadmin/support', thread: SupportThread = THREAD, list: SupportList = LIST) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/superadmin/support/conversations') return list as never;
    if (url === '/superadmin/support/conversations/c1') return thread as never;
    throw new Error(`consulta inesperada: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><FeedbackProvider><SupportPage /><Location /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return get;
}

/** A conversa aberta (espera ela aparecer). */
const conversation = async () => within(await screen.findByRole('region', { name: 'Conversa' }));

describe('Atendimento: junção da conversa aberta', () => {
  it('acrescenta o que é novo, troca as mensagens que mudaram e mantém as anteriores já carregadas', () => {
    const current: SupportThread = { ...THREAD, items: [inbound('0', 'Mensagem antiga', '2026-11-12T09:00:00.000000Z'), ...THREAD.items], hasMore: true };
    const read = outbound('2', 'Obrigado pela avaliação!', { status: 'read', statusLabel: 'Lida' });
    const next = mergeThread(current, { ...THREAD, items: [inbound('3', 'Obrigada!', '2026-11-13T12:01:00.000000Z')], hasMore: false, updates: [read, outbound('9', 'Nunca mostrada')], since: 'depois' }, 'after');
    expect(next.items.map((i) => i.key)).toEqual(['m-in0', 'm-in1', 'm-out2', 'm-in3']);
    expect((next.items[2] as OutItem).status).toBe('read');
    expect(next.hasMore).toBe(true);
    expect(next.since).toBe('depois');
    expect(next.updates).toBeUndefined();
    expect(lastSeq(next.items)).toBe('3');
  });

  it('ordena como o servidor (hora, depois recebida, enviada e evento) e compara o seq como número', () => {
    const at = '2026-11-13T12:00:00.000000Z';
    const event = { key: 'ev-1', kind: 'event' as const, at, seq: '0', action: 'support.takeover', text: 'Ana assumiu a conversa' };
    const merged = mergeThread(null, { ...THREAD, items: [event, outbound('10', 'b', { at }), inbound('9', 'a', at)] }, 'full');
    expect(merged.items.map((i) => i.key)).toEqual(['m-in9', 'm-out10', 'ev-1']);
    expect(lastSeq([inbound('9', 'a'), inbound('10', 'b'), event])).toBe('10');
  });

  it('outra conversa substitui a da tela; a resposta completa sem nada anterior carregado vale como veio', () => {
    const other = { ...THREAD, conversation: { ...DETAIL, id: 'c2' }, items: [inbound('5', 'Outra')], hasMore: true };
    expect(mergeThread(THREAD, other, 'after').items.map((i) => i.key)).toEqual(['m-in5']);
    expect(mergeThread(THREAD, { ...THREAD, hasMore: true }, 'full').hasMore).toBe(true);
  });
});

describe('Super Admin › Atendimento', () => {
  it('não existe sem a chave do servidor', () => {
    auth.features = {};
    const get = vi.spyOn(api, 'get');
    render(<MemoryRouter><SupportPage /></MemoryRouter>);
    expect(screen.getByText('Página não encontrada')).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
  });

  it('abre a conversa pelo link do aviso, mostra quem fala e responde', async () => {
    renderPage('/superadmin/support?conversation=c1');
    expect(await (await conversation()).findByText('Oi, preciso de ajuda')).toBeTruthy();
    expect((await conversation()).getByText('Resposta automática')).toBeTruthy();
    expect((await conversation()).getByText('Automático')).toBeTruthy();
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      ...THREAD,
      conversation: { ...DETAIL, mode: 'HUMAN', assignee: { id: 'me', name: 'Ana' } },
      items: [outbound('3', 'Olá, Maria!', { author: 'TEAM', label: 'Ana', status: 'accepted', statusLabel: 'Aceita pela Meta', at: '2026-11-13T12:02:00.000000Z' })],
    });
    const box = (await conversation()).getByRole('textbox', { name: 'Resposta' });
    fireEvent.change(box, { target: { value: 'Olá, Maria!' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/support/conversations/c1/messages', { text: 'Olá, Maria!' }));
    expect(await (await conversation()).findByText('Olá, Maria!')).toBeTruthy();
    expect((await conversation()).getByText('Com você')).toBeTruthy();
    // As mensagens anteriores ficam na tela, e a caixa fica vazia para a próxima.
    expect((await conversation()).getByText('Oi, preciso de ajuda')).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe('');
  });

  it('a lista abre a conversa e grava o endereço; voltar tira a conversa do endereço', async () => {
    renderPage();
    const list = within(await screen.findByRole('list', { name: 'Conversas' }));
    fireEvent.click(list.getByRole('button', { name: /Maria Silva/ }));
    expect(await (await conversation()).findByText('Oi, preciso de ajuda')).toBeTruthy();
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/support?conversation=c1');
    fireEvent.click((await conversation()).getByRole('button', { name: 'Voltar para as conversas' }));
    await waitFor(() => expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/support'));
    expect(screen.queryByRole('region', { name: 'Conversa' })).toBeNull();
  });

  it('falha na agenda oferece nova tentativa em vez de anunciar uma agenda vazia', async () => {
    const get = renderPage();
    await screen.findByRole('list', { name: 'Conversas' });
    get.mockRejectedValueOnce(new Error('Sem conexão.'));
    fireEvent.click(screen.getByRole('button', { name: 'Nova conversa' }));
    expect(await screen.findByText('Não foi possível carregar a agenda.')).toBeTruthy();
    expect(screen.queryByText('Agenda vazia')).toBeNull();
    get.mockResolvedValueOnce({ contacts: [], more: false, typed: null });
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Agenda vazia')).toBeTruthy();
    expect(screen.queryByText('Não foi possível carregar a agenda.')).toBeNull();
  });

  it('aceita o prefixo internacional no novo contato e mantém o número para corrigir um erro de campo', async () => {
    const get = renderPage();
    await screen.findByRole('list', { name: 'Conversas' });
    get.mockResolvedValueOnce({ contacts: [], more: false, typed: null });
    fireEvent.click(screen.getByRole('button', { name: 'Nova conversa' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Novo contato' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Novo contato' }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Nome completo' }), { target: { value: 'Ana' } });
    const phone = dialog.getByRole<HTMLInputElement>('textbox', { name: 'Celular' });
    fireEvent.change(phone, { target: { value: '+' } });
    expect(phone.value).toBe('+');
    fireEvent.change(phone, { target: { value: '+351 912 345 678' } });
    const post = vi.spyOn(api, 'post').mockRejectedValueOnce(new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', { fieldErrors: [{ path: 'phone', message: 'Confira o número.' }] }));
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar e abrir a conversa' }));
    expect(await dialog.findByText('Confira o número.')).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/superadmin/support/conversations', { name: 'Ana', phone: '+351912345678' });
    expect(phone.value).toBe('+351912345678');
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(phone));
  });

  it('a conversa aberta se atualiza pedindo só o que é novo e o que mudou', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const get = renderPage('/superadmin/support?conversation=c1');
    expect(await (await conversation()).findByText('Oi, preciso de ajuda')).toBeTruthy();
    get.mockImplementation(async (url: string, query?: unknown) => {
      if (url === '/superadmin/support/conversations') return LIST as never;
      if (url === '/superadmin/support/conversations/c1' && (query as { after?: string } | undefined)?.after === '2') {
        return { ...THREAD, items: [inbound('3', 'Chegou agora', '2026-11-13T12:03:00.000000Z')], updates: [outbound('2', 'Obrigado pela avaliação!', { status: 'read', statusLabel: 'Lida' })], since: 'proxima' } as never;
      }
      throw new Error(`consulta inesperada: ${url} ${JSON.stringify(query)}`);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/superadmin/support/conversations/c1', { after: '2', since: THREAD.since }, expect.anything()));
    expect(await (await conversation()).findByText('Chegou agora')).toBeTruthy();
    expect((await conversation()).getByLabelText('Lida')).toBeTruthy();
  });

  it('resposta rápida com "/" traz o texto com o primeiro nome da pessoa', async () => {
    renderPage('/superadmin/support?conversation=c1');
    const box = await (await conversation()).findByRole('textbox', { name: 'Resposta' });
    fireEvent.change(box, { target: { value: '/oi' } });
    const options = within(await (await conversation()).findByRole('listbox', { name: 'Respostas rápidas' }));
    expect(options.getByText('/oi')).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect((box as HTMLTextAreaElement).value).toBe('Olá, Maria! Como posso ajudar?');
  });

  it('a lista diz o canal de cada conversa, e no site o assistente de IA só aparece com a IA ligada no chat', async () => {
    renderPage('/superadmin/support', THREAD, { ...LIST, conversations: [
      ROW, SITE_ROW, { ...SITE_ROW, id: 's2', title: 'Pedro Alves', mode: 'AI', waiting: false }, { ...SITE_ROW, id: 's3', title: 'Rita Souza', mode: 'AI', waiting: false, assistant: true },
    ], assistant: ASSISTANT });
    const list = within(await screen.findByRole('list', { name: 'Conversas' }));
    const whatsapp = within(list.getByRole('button', { name: /Maria Silva/ }));
    expect(whatsapp.getByText('WhatsApp')).toBeTruthy();
    expect(whatsapp.getByText('Assistente de IA')).toBeTruthy();
    const site = within(list.getByRole('button', { name: /Joana Lima/ }));
    expect(site.getByText('Site')).toBeTruthy();
    expect(site.getByText('Aguardando a equipe')).toBeTruthy();
    const automatic = within(list.getByRole('button', { name: /Pedro Alves/ }));
    expect(automatic.getByText('Automático')).toBeTruthy();
    expect(automatic.queryByText('Assistente de IA')).toBeNull();
    const withAi = within(list.getByRole('button', { name: /Rita Souza/ }));
    expect(withAi.getByText('Site')).toBeTruthy();
    expect(withAi.getByText('Assistente de IA')).toBeTruthy();
  });

  it('conversa do chat do site: e-mail no lugar do celular, a página, só texto e sem a janela de 24 h', async () => {
    const thread: SupportThread = { ...THREAD, conversation: { ...SITE_DETAIL, id: 'c1' }, items: [inbound('1', 'Quero saber dos planos')] };
    renderPage('/superadmin/support?conversation=c1', thread, { ...LIST, conversations: [{ ...SITE_ROW, id: 'c1' }] });
    const view = await conversation();
    expect(await view.findByText('Quero saber dos planos')).toBeTruthy();
    expect(view.getByText('joana@exemplo.com.br')).toBeTruthy();
    expect(view.getByText('Site')).toBeTruthy();
    expect(view.getByText('/precos')).toBeTruthy();
    expect(view.getByText('Com o chat aberto agora')).toBeTruthy();
    expect(view.getByText('E-mail informado no chat, sem confirmação')).toBeTruthy();
    expect(view.queryByText(/Janela de 24 h/)).toBeNull();
    // No "+", só as respostas rápidas: sem arquivos nem modelos.
    fireEvent.click(view.getByRole('button', { name: 'Anexar' }));
    expect(await screen.findByRole('menuitem', { name: /Respostas rápidas/ })).toBeTruthy();
    expect(screen.getAllByRole('menuitem')).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole('menuitem', { name: /Respostas rápidas/ }), { key: 'Escape' });
    // Encerrar no site não pede nota: a pessoa vê o aviso de encerramento.
    fireEvent.click(view.getByRole('button', { name: 'Mais ações para Joana Lima' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Encerrar atendimento' }));
    const confirm = await screen.findByRole('dialog', { name: 'Encerrar o atendimento?' });
    expect(within(confirm).getByText(/A pessoa vê no chat do site o aviso de que o atendimento foi encerrado/)).toBeTruthy();
  });

  it('conversa do chat no app: a origem, a conta informada e o telefone formatado', async () => {
    const thread: SupportThread = {
      ...THREAD,
      conversation: { ...SITE_DETAIL, id: 'c1', site: { page: '/app/matters', present: false, source: 'app', account: 'client', phone: '5545999991234' } },
      items: [inbound('1', 'Como cadastro um prazo?')],
    };
    renderPage('/superadmin/support?conversation=c1', thread, { ...LIST, conversations: [{ ...SITE_ROW, id: 'c1' }] });
    const view = await conversation();
    expect(await view.findByText('Como cadastro um prazo?')).toBeTruthy();
    expect(view.getByText('Site')).toBeTruthy();
    expect(view.getByText('Pelo app')).toBeTruthy();
    expect(view.getByText('E-mail da conta logada no app')).toBeTruthy();
    expect(view.queryByText('E-mail informado no chat, sem confirmação')).toBeNull();
    expect(view.getByText('Já é cliente')).toBeTruthy();
    expect(view.getByText('(45) 99999-1234')).toBeTruthy();
    expect(view.getByText('/app/matters')).toBeTruthy();
    expect(view.getByText('Com o chat fechado (sem consulta há 2 min)')).toBeTruthy();
  });

  it('no chat do site, mostra o tipo de conta e o telefone de outro país informados na conversa guiada', async () => {
    const thread: SupportThread = { ...THREAD, conversation: { ...SITE_DETAIL, id: 'c1', site: { page: '/precos', present: true, source: 'site', account: 'trial', phone: '351912345678' } }, items: [inbound('1', 'Olá')] };
    renderPage('/superadmin/support?conversation=c1', thread, { ...LIST, conversations: [{ ...SITE_ROW, id: 'c1' }] });
    const view = await conversation();
    expect(await view.findByText('No teste grátis')).toBeTruthy();
    expect(view.getByText('+351912345678')).toBeTruthy();
    expect(view.queryByText('Pelo app')).toBeNull();
    expect(view.getByText('E-mail informado no chat, sem confirmação')).toBeTruthy();
  });

  it('o suporte só lê quando não responde no Atendimento', async () => {
    auth.role = 'NONE';
    renderPage('/superadmin/support?conversation=c1');
    expect(await (await conversation()).findByText('Somente leitura: o seu acesso não responde no Atendimento.')).toBeTruthy();
    expect((await conversation()).queryByRole('textbox', { name: 'Resposta' })).toBeNull();
    expect((await conversation()).queryByRole('button', { name: /Assumir/ })).toBeNull();
  });
});

describe('nome para as respostas rápidas', () => {
  it('usa o primeiro nome, nunca o número, o nome de usuário nem o e-mail do chat do site', () => {
    expect(firstName('Maria Silva')).toBe('Maria');
    expect(firstName('+55 45 99182-7364')).toBeNull();
    expect(firstName('@mariasouza')).toBeNull();
    expect(firstName('joana@exemplo.com.br')).toBeNull();
    expect(firstName('Sem número')).toBeNull();
  });
});

describe('texto das mensagens', () => {
  it('formata como o WhatsApp sem interpretar HTML de quem escreveu', () => {
    const { container } = render(<p><WaText text={'*Oi* _tudo_ ~bem~ <img src=x onerror=alert(1)> https://orvya.net'} links /></p>);
    expect(container.querySelector('strong')?.textContent).toBe('Oi');
    expect(container.querySelector('em')?.textContent).toBe('tudo');
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://orvya.net');
  });
});
