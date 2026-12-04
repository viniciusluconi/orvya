import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeMessages, type PublicInbox, type WidgetConversation, type WidgetMessage } from './api';
import { FormattedText } from './format';
import { isLight, WidgetApp } from './WidgetApp';

const INBOX: PublicInbox = {
  name: 'Site Orvya', color: '#1f93ff', position: 'right', launcher: 'standard', launcherTitle: 'Fale conosco', welcomeTitle: 'Olá! 👋', // lint-allow-hex: cor da caixa (dado do servidor)
  welcomeTagline: 'Estamos aqui para ajudar.', greeting: 'Oi! Como podemos ajudar?', replyTime: 'in_a_few_minutes', replyTimeLabel: 'Normalmente responde em alguns minutos',
  online: true, awayMessage: null, preChat: { enabled: false, message: '', name: 'off', email: 'off', phone: 'off' }, csat: true, attachments: true,
  endConversation: true, hmacMandatory: false, maxText: 4096, maxUpload: 16 * 1024 * 1024, captain: false,
};
const msg = (seq: string, direction: 'IN' | 'OUT', text: string, extra: Partial<WidgetMessage> = {}): WidgetMessage => ({
  id: `m${seq}`, seq, direction, author: direction === 'IN' ? 'CONTACT' : 'TEAM', senderName: direction === 'OUT' ? 'Ana' : null, type: 'text', text, file: null,
  interactive: null, status: 'sent', at: '2026-12-03T12:00:00.000Z', ...extra,
});
const CONV = (messages: WidgetMessage[], extra: Partial<WidgetConversation> = {}): WidgetConversation => ({ status: 'open', typing: false, online: true, ratingRequested: false, rating: null, messages, ...extra });
const VISITOR = { token: 'v1.tok', name: null, email: null, identified: false };

type Route = (body: unknown, init: RequestInit) => unknown;
function mockApi(routes: Record<string, Route>) {
  const calls: { path: string; method: string; body: unknown; headers: Record<string, string> }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = `${init.method ?? 'GET'} ${url.replace('/api/v1/widget/', '').split('?')[0]}`;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ path, method: init.method ?? 'GET', body, headers: init.headers as Record<string, string> });
    const route = routes[path];
    if (!route) return new Response(null, { status: 204 });
    const out = route(body, init);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('widget das caixas de website', () => {
  it('mostra as boas-vindas e a saudação, e a primeira mensagem cria o visitante com o token da caixa', async () => {
    const calls = mockApi({
      'POST config': () => ({ inbox: INBOX, visitor: null, conversation: null }),
      'POST messages': () => ({ visitor: VISITOR, conversation: CONV([msg('1', 'OUT', 'Oi! Como podemos ajudar?', { author: 'SYSTEM', senderName: null }), msg('2', 'IN', 'Quero saber dos planos')]), message: { id: 'm2', seq: '2' } }),
    });
    render(<WidgetApp websiteToken="site123" initialToken={null} />);
    expect(await screen.findByRole('heading', { name: 'Olá! 👋' })).toBeTruthy();
    expect(screen.getByText('Estamos online')).toBeTruthy();
    expect(screen.getByText('Oi! Como podemos ajudar?')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'Quero saber dos planos' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('Quero saber dos planos')).toBeTruthy();
    const send = calls.find((c) => c.path === 'POST messages');
    expect(send?.headers['X-Website-Token']).toBe('site123');
    expect(send?.headers['X-Widget-Token']).toBeUndefined();
    expect(send?.body).toMatchObject({ text: 'Quero saber dos planos' });
    expect(localStorage.getItem('orvya_widget_site123')).toBe('v1.tok');
    // Depois do envio, o cabeçalho já é o resumo da conversa.
    expect(screen.queryByRole('heading', { name: 'Olá! 👋' })).toBeNull();
    expect(screen.getByText('Normalmente responde em alguns minutos')).toBeTruthy();
  });

  it('continua a conversa do visitante, mostra quem respondeu, os botões da nota e o "digitando…"', async () => {
    const calls = mockApi({
      'POST config': () => ({
        inbox: INBOX,
        visitor: VISITOR,
        conversation: CONV([
          msg('1', 'IN', 'Oi'),
          msg('2', 'OUT', 'Olá, *tudo bem*?'),
          msg('3', 'OUT', 'Como foi o atendimento?', { author: 'SYSTEM', senderName: null, interactive: { type: 'button', buttons: [{ id: 'rate:5', title: '5 Excelente' }, { id: 'rate:1', title: '1 Ruim' }] } }),
        ], { typing: true }),
      }),
      'POST messages': () => ({ visitor: VISITOR, conversation: CONV([msg('4', 'IN', '5 Excelente', { type: 'interactive' })]) }),
    });
    render(<WidgetApp websiteToken="site123" initialToken="v1.tok" />);
    expect(await screen.findByText('Ana')).toBeTruthy();
    expect(screen.getByText('tudo bem').tagName).toBe('STRONG');
    expect(screen.getByLabelText('A equipe está digitando')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '5 Excelente' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'POST messages')?.body).toMatchObject({ replyId: 'rate:5' }));
    expect(calls[0].headers['X-Widget-Token']).toBe('v1.tok');
  });

  it('pede o formulário inicial e manda os dados junto da primeira mensagem', async () => {
    const calls = mockApi({
      'POST config': () => ({ inbox: { ...INBOX, preChat: { enabled: true, message: 'Conte quem é você.', name: 'optional', email: 'required', phone: 'off' } }, visitor: null, conversation: null }),
      'POST messages': () => ({ visitor: { ...VISITOR, email: 'ana@exemplo.com' }, conversation: CONV([msg('1', 'IN', 'Preciso de ajuda')]) }),
    });
    render(<WidgetApp websiteToken="site123" initialToken={null} />);
    expect(await screen.findByText('Conte quem é você.')).toBeTruthy();
    expect(screen.queryByLabelText('Celular')).toBeNull();
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText('E-mail *'), { target: { value: 'ana@exemplo.com' } });
    fireEvent.change(screen.getByLabelText('Mensagem *'), { target: { value: 'Preciso de ajuda' } });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar conversa' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'POST messages')?.body).toMatchObject({ text: 'Preciso de ajuda', contact: { name: 'Ana', email: 'ana@exemplo.com' } }));
    expect(await screen.findByLabelText('Mensagem')).toBeTruthy();
  });

  it('encerra a conversa e manda a transcrição para o e-mail do visitante', async () => {
    const calls = mockApi({
      'POST config': () => ({ inbox: INBOX, visitor: { ...VISITOR, email: 'ana@exemplo.com' }, conversation: CONV([msg('1', 'IN', 'Oi')]) }),
      'POST end': () => ({ conversation: CONV([msg('1', 'IN', 'Oi')], { status: 'resolved' }) }),
    });
    render(<WidgetApp websiteToken="site123" initialToken="v1.tok" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mais opções' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Encerrar conversa' }));
    expect(await screen.findByText('Conversa encerrada. Escreva para começar de novo.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções' }));
    expect(screen.queryByRole('menuitem', { name: 'Encerrar conversa' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Enviar a conversa por e-mail' }));
    expect(await screen.findByText('Enviamos a conversa para ana@exemplo.com.')).toBeTruthy();
    expect(calls.some((c) => c.path === 'POST transcript')).toBe(true);
  });

  it('avisa quando a caixa não existe ou está desligada', async () => {
    mockApi({ 'POST config': () => new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Não encontrado.' } }), { status: 404 }) });
    render(<WidgetApp websiteToken="x" initialToken={null} />);
    expect(await screen.findByText('Este chat não está disponível.')).toBeTruthy();
  });

  it('mostra o aviso do Captain quando a caixa tem um assistente', async () => {
    mockApi({ 'POST config': () => ({ inbox: { ...INBOX, captain: true }, visitor: null, conversation: null }) });
    render(<WidgetApp websiteToken="site123" initialToken={null} />);
    expect(await screen.findByText(/geradas pelo Captain/)).toBeTruthy();
  });
});

describe('auxiliares do widget', () => {
  it('junta as mensagens por id em ordem de seq', () => {
    const merged = mergeMessages([msg('2', 'OUT', 'b'), msg('1', 'IN', 'a')], [msg('3', 'IN', 'c'), { ...msg('2', 'OUT', 'b'), status: 'read' }]);
    expect(merged.map((m) => [m.seq, m.status])).toEqual([['1', 'sent'], ['2', 'read'], ['3', 'sent']]);
  });

  it('formata a marcação do WhatsApp sem interpretar HTML', () => {
    render(<p data-testid="t"><FormattedText text={'*negrito* _itálico_ ~riscado~ <b>x</b> https://orvya.net/ajuda.'} /></p>);
    const p = screen.getByTestId('t');
    expect(p.querySelector('strong')?.textContent).toBe('negrito');
    expect(p.querySelector('em')?.textContent).toBe('itálico');
    expect(p.querySelector('s')?.textContent).toBe('riscado');
    expect(p.querySelector('b')).toBeNull();
    expect(p.querySelector('a')?.getAttribute('href')).toBe('https://orvya.net/ajuda');
  });

  it('escolhe o texto escuro sobre cores claras', () => {
    expect(isLight('#ffffff')).toBe(true); // lint-allow-hex
    expect(isLight('#1f93ff')).toBe(false); // lint-allow-hex
  });
});
