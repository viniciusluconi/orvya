import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { siteUrl } from '@/lib/siteLinks';
import { SupportChat } from './SupportChat';
import SupportChatHost from './SupportChatHost';
import type { ChatMessage, ChatStatus } from './chat';

const auth = vi.hoisted(() => ({ phone: '45999991234' as string | null, features: { supportChat: true } as Record<string, boolean> }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'u1', name: 'Maria Souza', nickname: null, phone: auth.phone }, features: auth.features }),
}));

const STATUS: ChatStatus = { enabled: true, online: true, hours: 'dias úteis, das 8h às 18h', assistant: false, open: false, phone: null, preview: false };
const msg = (id: string, seq: number, author: ChatMessage['author'], text: string): ChatMessage => ({ id, seq, author, text, at: '2026-11-25T13:05:00.000Z' });

// Sem animação: os pontinhos antes de cada pergunta não atrasam a conversa guiada.
const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  window.matchMedia = ((query: string) => ({ ...originalMatchMedia(query), matches: query.includes('prefers-reduced-motion') || query.includes('min-width') })) as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.matchMedia = originalMatchMedia;
  localStorage.clear();
  auth.phone = '45999991234';
  auth.features = { supportChat: true };
});

function mockApi({ status = STATUS, messages = [], typing = false, statusError }: { status?: ChatStatus; messages?: ChatMessage[]; typing?: boolean; statusError?: unknown } = {}) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    if (path === '/support/chat/status') {
      if (statusError) throw statusError;
      return status as never;
    }
    if (path === '/support/chat/messages') return { status: 'open', online: status.online, typing, messages } as never;
    throw new Error(`consulta inesperada: ${path}`);
  });
  const post = vi.spyOn(api, 'post');
  return { get, post };
}

const launcher = () => screen.getByRole('button', { name: /chat de suporte/ });
async function openPanel() {
  fireEvent.click(launcher());
  return within(await screen.findByRole('dialog', { name: 'Suporte Orvya' }));
}
/** Abre o painel (no Início) e entra na conversa pelo cartão, como no Messenger. */
async function openConversation() {
  const panel = await openPanel();
  fireEvent.click(await panel.findByRole('button', { name: /^(Envie uma mensagem|Continuar a conversa)/ }));
  return panel;
}
/** O balão inteiro (rótulo, texto e hora) de uma mensagem, pelo texto dela. */
const bubble = (text: string) => screen.getByText(text).closest<HTMLElement>('[data-slot="support-chat-message"]');

describe('chat de suporte no app', () => {
  it('sem a chave supportChat no /auth/me, o botão não existe e nada é consultado', () => {
    auth.features = {};
    const get = vi.spyOn(api, 'get');
    render(<SupportChat />);
    expect(screen.queryByRole('button', { name: /chat de suporte/ })).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('com a chave, mostra só o ícone no canto, com o nome acessível, e abre e fecha o painel no Início', async () => {
    mockApi();
    render(<SupportChat />);
    const button = await screen.findByRole('button', { name: 'Abrir o chat de suporte' });
    // Só o ícone, sem texto.
    expect(button.textContent).toBe('');
    // O balão do botão do canto, no estilo do Messenger (desenho do Orvya, sem o sorriso do Intercom).
    expect(button.querySelector('[data-messenger-icon="launcher"]')).toBeTruthy();
    expect(button.querySelector('[data-messenger-icon="launcher"]')?.getAttribute('viewBox')).toBe('0 0 28 32');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    const panel = await openPanel();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('Fechar o chat de suporte');
    expect(button.querySelector('[data-messenger-icon="chevron-down"]')).toBeTruthy();
    // Abre no Início: a saudação, o cartão com a situação do atendimento e as abas.
    expect(await panel.findByText('Equipe online')).toBeTruthy();
    expect(panel.getByText(/Como podemos ajudar\?/)).toBeTruthy();
    expect(panel.getByRole('button', { name: 'Início' }).getAttribute('aria-current')).toBe('page');
    expect(panel.getByRole('button', { name: 'Mensagens' }).getAttribute('aria-current')).toBeNull();
    // Aba atual com o ícone cheio, a outra com o contorno.
    expect(panel.getByRole('button', { name: 'Início' }).querySelector('[data-messenger-icon="home-filled"]')).toBeTruthy();
    expect(panel.getByRole('button', { name: 'Mensagens' }).querySelector('[data-messenger-icon="messages"]')).toBeTruthy();
    expect(document.querySelector('[data-slot="support-chat-panel"]')?.getAttribute('data-state')).toBe('open');
    // Esc fecha o painel e devolve o foco ao botão.
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Suporte Orvya' }), { key: 'Escape' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
    expect(screen.queryByRole('dialog', { name: 'Suporte Orvya' })).toBeNull();
    expect(document.querySelector('[data-slot="support-chat-panel"]')?.getAttribute('data-state')).toBe('closed');
  });

  it('aba Mensagens: sem atendimento, o vazio com o botão que abre a conversa; o voltar leva ao Início', async () => {
    mockApi({ status: { ...STATUS, phone: '5545999991234' } });
    render(<SupportChatHost />);
    const panel = await openPanel();
    fireEvent.click(panel.getByRole('button', { name: 'Mensagens' }));
    expect(await panel.findByText('Nenhuma mensagem')).toBeTruthy();
    expect(panel.getByRole('button', { name: 'Mensagens' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(panel.getByRole('button', { name: 'Envie uma mensagem' }));
    expect(await panel.findByText('Antes de começarmos, poderia nos informar o melhor telefone para contato? Assim conseguimos falar com você se a conversa for interrompida.')).toBeTruthy();
    // Na conversa as abas somem.
    expect(panel.queryByRole('button', { name: 'Início' })).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Voltar ao início' }));
    expect(await panel.findByText(/Como podemos ajudar\?/)).toBeTruthy();
    expect(panel.getByRole('button', { name: 'Início' }).getAttribute('aria-current')).toBe('page');
  });

  it('conversa guiada: confirma o telefone com um toque, pergunta a mensagem e começa o atendimento no mesmo lugar', async () => {
    const { post } = mockApi({ status: { ...STATUS, phone: '5545999991234' } });
    post.mockResolvedValue({ status: 'open', online: true, messages: [msg('m1', 1, 'VISITOR', 'Preciso de ajuda com os prazos'), msg('m2', 2, 'SYSTEM', 'Recebemos a sua mensagem.')] } as never);
    render(<SupportChatHost />);
    const panel = await openConversation();
    // Primeiro a saudação, sem pedir nada; depois a pergunta do telefone.
    const hello = 'Olá, Maria! Que bom ter você por aqui. Estamos prontos para ajudar no que você precisar.';
    const question = 'Antes de começarmos, poderia nos informar o melhor telefone para contato? Assim conseguimos falar com você se a conversa for interrompida.';
    expect(await panel.findByText(hello)).toBeTruthy();
    expect(bubble(hello)?.dataset.from).toBe('support');
    expect(await panel.findByText(question)).toBeTruthy();
    expect(bubble(question)?.dataset.from).toBe('support');
    const phone = panel.getByRole('textbox', { name: 'Telefone' });
    expect(phone.getAttribute('type')).toBe('tel');
    expect(phone.getAttribute('inputmode')).toBe('tel');
    expect(phone.getAttribute('autocomplete')).toBe('tel');
    await waitFor(() => expect(document.activeElement).toBe(phone));

    fireEvent.click(panel.getByRole('button', { name: '(45) 99999-1234' }));
    expect(await panel.findByText('Muito obrigado! Agora conte para nós: como podemos ajudar você hoje?')).toBeTruthy();
    expect(bubble('(45) 99999-1234')?.dataset.from).toBe('visitor');
    const message = panel.getByRole('textbox', { name: 'Mensagem' });
    await waitFor(() => expect(document.activeElement).toBe(message));
    expect(panel.queryByText(/caracteres/)).toBeNull();
    expect(panel.queryByText(/privacidade/i)).toBeNull();

    fireEvent.change(message, { target: { value: 'Preciso de ajuda com os prazos' } });
    fireEvent.keyDown(message, { key: 'Enter' });
    await waitFor(() => expect(post).toHaveBeenCalledWith('/support/chat', { phone: '+5545999991234', message: 'Preciso de ajuda com os prazos', page: '/' }));
    expect(await panel.findByText('Recebemos a sua mensagem.')).toBeTruthy();
    // As perguntas e as respostas continuam na tela, e a resposta do suporte aparece embaixo.
    expect(panel.getByText(hello)).toBeTruthy();
    expect(panel.getByText(question)).toBeTruthy();
    expect(panel.getByText('Muito obrigado! Agora conte para nós: como podemos ajudar você hoje?')).toBeTruthy();
    expect(bubble('Preciso de ajuda com os prazos')?.dataset.from).toBe('visitor');
    expect(bubble('Recebemos a sua mensagem.')?.dataset.from).toBe('support');
    expect(panel.getByRole('textbox', { name: 'Mensagem' })).toBeTruthy();
    expect(panel.queryByRole('textbox', { name: 'Telefone' })).toBeNull();
  });

  it('prévia da equipe do Orvya: percorre a conversa guiada, mas não envia nada', async () => {
    const { post } = mockApi({ status: { ...STATUS, phone: '5545999991234', preview: true } });
    render(<SupportChatHost />);
    const panel = await openConversation();
    expect(await panel.findByText('Antes de começarmos, poderia nos informar o melhor telefone para contato? Assim conseguimos falar com você se a conversa for interrompida.')).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: '(45) 99999-1234' }));
    expect(await panel.findByText('Muito obrigado! Agora conte para nós: como podemos ajudar você hoje?')).toBeTruthy();
    const message = panel.getByRole('textbox', { name: 'Mensagem' });
    fireEvent.change(message, { target: { value: 'Testando a prévia' } });
    fireEvent.keyDown(message, { key: 'Enter' });
    expect(await panel.findByText('Prévia da equipe do Orvya: a mensagem não é enviada.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    expect((panel.getByRole('textbox', { name: 'Mensagem' }) as HTMLTextAreaElement).value).toBe('Testando a prévia');
  });

  it('sem o assistente virtual, avisa que recebeu a mensagem até a equipe responder', async () => {
    const { post } = mockApi({ status: { ...STATUS, phone: '5545999991234' } });
    post.mockResolvedValue({ status: 'open', online: true, messages: [msg('m1', 1, 'VISITOR', 'Não acho a agenda')] } as never);
    render(<SupportChatHost />);
    const panel = await openConversation();
    fireEvent.click(await panel.findByRole('button', { name: '(45) 99999-1234' }));
    const message = await panel.findByRole('textbox', { name: 'Mensagem' });
    await waitFor(() => expect(message.hasAttribute('disabled')).toBe(false));
    fireEvent.change(message, { target: { value: 'Não acho a agenda' } });
    fireEvent.keyDown(message, { key: 'Enter' });
    const notice = 'Recebemos a sua mensagem! A equipe já vai responder por aqui.';
    expect(await panel.findByText(notice)).toBeTruthy();
    expect(bubble(notice)?.dataset.from).toBe('support');
    expect(document.querySelector('[data-slot="support-chat-typing"]')).toBeNull();
  });

  it('confere o telefone digitado e deixa voltar para corrigir', async () => {
    auth.phone = null;
    const { post } = mockApi();
    render(<SupportChatHost />);
    const panel = await openConversation();
    const phone = await panel.findByRole<HTMLInputElement>('textbox', { name: 'Telefone' });
    await waitFor(() => expect(phone.disabled).toBe(false));
    // Sem telefone conhecido, não há resposta rápida.
    expect(document.querySelector('[data-slot="support-chat-quick-reply"]')).toBeNull();
    fireEvent.change(phone, { target: { value: '4599' } });
    fireEvent.click(panel.getByRole('button', { name: 'Enviar telefone' }));
    expect((await panel.findByRole('alert')).textContent).toBe('Use o DDD e o número, como (45) 99999-1234, ou + e o código do país.');
    expect(phone.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(phone, { target: { value: '+351 912 345 678' } });
    fireEvent.click(panel.getByRole('button', { name: 'Enviar telefone' }));
    expect(await panel.findByText('Muito obrigado! Agora conte para nós: como podemos ajudar você hoje?')).toBeTruthy();
    expect(bubble('+351912345678')?.dataset.from).toBe('visitor');

    fireEvent.click(panel.getByRole('button', { name: 'Voltar' }));
    expect(await panel.findByRole('textbox', { name: 'Telefone' })).toBeTruthy();
    expect(panel.queryByText('Muito obrigado! Agora conte para nós: como podemos ajudar você hoje?')).toBeNull();
    expect(panel.queryByText('+351912345678')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('na conversa: rótulos dos autores, links seguros e "digitando" só com os pontinhos', async () => {
    mockApi({
      status: { ...STATUS, open: true },
      typing: true,
      messages: [
        msg('m1', 1, 'VISITOR', 'Oi, tudo bem?'),
        msg('m2', 2, 'ASSISTANT', 'Olá! Veja https://orvya.net/ajuda/prazos.'),
        msg('m3', 3, 'TEAM', 'Sou a Ana, da equipe.'),
        msg('m4', 4, 'SYSTEM', 'A conversa foi passada para a equipe.'),
      ],
    });
    render(<SupportChatHost />);
    const panel = await openConversation();
    expect(await panel.findByText('Sou a Ana, da equipe.')).toBeTruthy();
    expect(panel.getByRole('log').getAttribute('aria-live')).toBe('polite');
    expect(bubble('Oi, tudo bem?')?.dataset.from).toBe('visitor');
    expect(bubble('Sou a Ana, da equipe.')?.dataset.from).toBe('support');
    // Quem escreveu fica embaixo do balão, junto com a hora.
    expect(bubble('Sou a Ana, da equipe.')?.textContent?.startsWith('Sou a Ana')).toBe(true);
    expect(within(bubble('Sou a Ana, da equipe.')!).getByText('Equipe Orvya')).toBeTruthy();
    expect(panel.getByText('Assistente virtual · IA')).toBeTruthy();
    // Aviso do sistema: à esquerda, sem rótulo.
    expect(bubble('A conversa foi passada para a equipe.')?.textContent).not.toContain('Equipe Orvya');
    expect(bubble('A conversa foi passada para a equipe.')?.dataset.from).toBe('support');
    expect(bubble('A conversa foi passada para a equipe.')?.textContent?.startsWith('A conversa')).toBe(true);
    const link = panel.getByRole('link', { name: 'https://orvya.net/ajuda/prazos' });
    expect(link.getAttribute('href')).toBe('https://orvya.net/ajuda/prazos');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');

    const typing = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-slot="support-chat-typing"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(typing.querySelectorAll('.support-chat-dot')).toHaveLength(3);
    // O único texto é o do leitor de tela.
    expect(within(typing).getByText('Digitando').className).toContain('sr-only');
    const visible = [...typing.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()));
    expect(visible).toHaveLength(0);
    expect(screen.queryByText(/está digitando|escrevendo/i)).toBeNull();
  });

  it('com o painel fechado, conta as respostas novas no botão; aberto, elas ficam vistas e o Início mostra a última', async () => {
    mockApi({ status: { ...STATUS, open: true }, messages: [msg('m1', 1, 'VISITOR', 'Oi'), msg('m2', 2, 'TEAM', 'Olá!')] });
    render(<SupportChatHost />);
    const button = await screen.findByRole('button', { name: 'Abrir o chat de suporte (1 mensagem nova)' });
    expect(button.querySelector('[data-slot="support-chat-unread"]')?.textContent).toBe('1');
    fireEvent.click(button);
    expect(await screen.findByText('Olá!')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Continuar a conversa/ })).toBeTruthy();
    expect(button.querySelector('[data-slot="support-chat-unread"]')).toBeNull();
    expect(JSON.parse(localStorage.getItem('orvya.supportChat.seen') ?? 'null')).toEqual({ user: 'u1', seq: 2 });
  });

  it('envia com "Enviando…" e, na falha, mostra o erro no campo e mantém o texto', async () => {
    const { post } = mockApi({ status: { ...STATUS, open: true }, messages: [msg('m1', 1, 'TEAM', 'Como posso ajudar?')] });
    let reject: (error: unknown) => void = () => undefined;
    post.mockImplementation(() => new Promise((_, fail) => { reject = fail; }) as never);
    render(<SupportChatHost />);
    const panel = await openConversation();
    expect(await panel.findByText('Como posso ajudar?')).toBeTruthy();
    const field = panel.getByRole<HTMLTextAreaElement>('textbox', { name: 'Mensagem' });
    fireEvent.change(field, { target: { value: 'Minha dúvida' } });
    fireEvent.click(panel.getByRole('button', { name: 'Enviar mensagem' }));
    expect(await panel.findByText('Enviando…')).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/support/chat/messages', { text: 'Minha dúvida' });
    await act(async () => { reject(new ApiError(429, 'RATE_LIMITED', 'Muitas mensagens seguidas. Aguarde um pouco.')); });
    expect((await panel.findByRole('alert')).textContent).toBe('Muitas mensagens seguidas. Aguarde um pouco.');
    expect(field.value).toBe('Minha dúvida');
    expect(panel.queryByText('Enviando…')).toBeNull();
  });

  it('com o chat no app desligado (503), mostra no Início o indisponível com o e-mail e a central de ajuda', async () => {
    mockApi({ statusError: new ApiError(503, 'CHAT_DISABLED', 'O chat está desligado.') });
    render(<SupportChatHost />);
    const panel = await openPanel();
    expect(await panel.findByText(/O chat está indisponível agora/)).toBeTruthy();
    expect(panel.getByRole('link', { name: 'suporte@orvya.net' }).getAttribute('href')).toBe('mailto:suporte@orvya.net');
    const help = panel.getByRole('link', { name: 'Central de ajuda' });
    expect(help.getAttribute('href')).toBe(siteUrl('/ajuda'));
    expect(help.getAttribute('target')).toBe('_blank');
    expect(panel.getByText('Atendimento por e-mail')).toBeTruthy();
    expect(panel.queryByRole('textbox')).toBeNull();
  });
});
