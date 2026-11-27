import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { OutreachDrawer, outreachState } from './OutreachDrawer';
import SupportPage from './SupportPage';
import type { OutreachJourney, OutreachSend, OutreachView, SupportList } from './types';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'me', name: 'Ana', platformRole: 'SUPER_ADMIN', platformAreas: ['CLIENTS', 'PLATFORM'], isPrimarySuperAdmin: false }, memberships: [], features: { support: true } }),
}));
vi.mock('@/pages/NotFoundPage', () => ({ default: () => 'Página não encontrada' }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const STATS = { sent: 12, delivered: 11, read: 9, replied: 3, failed: 1, skipped: 0 };
const PREVIEW = { header: null, media: null, body: 'Olá, Maria! Lembrete do *Orvya*: a fatura vence em 20/11/2026.', footer: 'Responda PARAR para não receber estes avisos.', buttons: [{ type: 'QUICK_REPLY', text: 'Receber por e-mail' }] };
const journey = (j: Partial<OutreachJourney> & Pick<OutreachJourney, 'key' | 'label'>): OutreachJourney => ({
  group: 'account', purpose: 'ACCOUNT', category: 'UTILITY', description: 'Quando sai.', audience: 'Administradores do escritório', enabled: true,
  days: null, defaultDays: null, daysLabel: null, daysMax: null, templateName: `orvya_${j.key}`, template: null, stats: { ...STATS, sent: 0, delivered: 0, read: 0, replied: 0, failed: 0 }, ...j,
});
const VIEW: OutreachView = {
  settings: { enabled: false, startHour: 9, endHour: 20, sundays: false, dailyLimit: 2, marketingEveryDays: 7 },
  status: { enabled: false, ready: true, issues: [], active: false, inWindow: true, window: 'das 9h às 20h (horário de Brasília), de segunda a sábado' },
  groups: [{ key: 'account', label: 'Conta e cobrança' }, { key: 'marketing', label: 'Relacionamento e marketing' }],
  journeys: [
    journey({ key: 'welcome', label: 'Boas-vindas' }),
    journey({ key: 'invoice_due', label: 'Fatura vencendo', days: [3], defaultDays: [3], daysLabel: 'Dias antes do vencimento', daysMax: 15, template: { status: 'APPROVED', statusLabel: 'Aprovado', category: 'UTILITY', categoryLabel: 'Utilidade', preview: PREVIEW }, stats: STATS }),
    journey({ key: 'invoice_overdue', label: 'Fatura em atraso', template: { status: 'PENDING', statusLabel: 'Em análise', category: 'UTILITY', categoryLabel: 'Utilidade', preview: PREVIEW } }),
    journey({ key: 'reactivation', label: 'Sentimos sua falta', group: 'marketing', purpose: 'MARKETING', category: 'MARKETING', enabled: false, days: [21], defaultDays: [21], daysLabel: 'Dias sem entrar', daysMax: 180 }),
  ],
  consents: { account: 42, marketing: 7 },
  dunning: { enabled: true, overdueNoticeDays: [1, 5, 10], suspendAfterDays: 15 },
  defaults: { startHour: 9, endHour: 20, sundays: false, dailyLimit: 2, marketingEveryDays: 7 },
  texts: { ACCOUNT: { label: 'Avisos da conta e da assinatura', text: '…' }, MARKETING: { label: 'Novidades, dicas e ofertas', text: '…' } },
};
const SENDS: OutreachSend[] = [
  { id: 's1', journey: 'invoice_due', journeyLabel: 'Fatura vencendo', category: 'UTILITY', at: '2026-11-18T13:00:00.000Z', person: 'Maria Silva', phone: '+55 45 •••••-7364', tenant: 'Silva Advogados', status: 'read', reason: null, reply: 'email', repliedAt: '2026-11-18T13:05:00.000Z', conversationId: 'c1' },
  { id: 's2', journey: 'invoice_due', journeyLabel: 'Fatura vencendo', category: 'UTILITY', at: '2026-11-18T13:00:00.000Z', person: null, phone: '+55 11 •••••-0000', tenant: 'Souza ME', status: 'skipped', reason: 'Limite de 2 mensagens automáticas por dia para este número.', reply: null, repliedAt: null, conversationId: null },
];

function renderDrawer(view: OutreachView = VIEW, canEdit = true) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url: string) => (url.endsWith('/sends') ? { sends: SENDS } : view) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onClose = vi.fn();
  const onOpen = vi.fn();
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><OutreachDrawer canEdit={canEdit} onClose={onClose} onOpenConversation={onOpen} /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return { get, onClose, onOpen };
}

describe('Atendimento › Mensagens automáticas', () => {
  it('situação em poucas palavras', () => {
    expect(outreachState(undefined)).toEqual({ label: 'desligadas', tone: 'neutral' });
    expect(outreachState({ enabled: true, active: false })).toEqual({ label: 'não prontas', tone: 'warning' });
    expect(outreachState({ enabled: true, active: true })).toEqual({ label: 'ligadas', tone: 'success' });
  });

  it('mostra as jornadas por grupo, a situação do modelo, os dias da régua, os números e os últimos envios', async () => {
    const { onOpen } = renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Mensagens automáticas' }));
    const account = within(await dialog.findByRole('region', { name: 'Conta e cobrança' }));
    expect(account.getByText('Modelo aprovado')).toBeTruthy();
    expect(account.getByText('Modelo em análise')).toBeTruthy();
    expect(account.getByText('Modelo não criado')).toBeTruthy();
    expect(account.getByText('Dias de atraso da régua: 1 e 5.')).toBeTruthy();
    expect(account.getByText('30 dias: 12 enviadas · 9 lidas · 3 com resposta · 1 com falha')).toBeTruthy();
    expect(account.getByRole('link', { name: /Criar o modelo orvya_welcome/ }).getAttribute('href')).toBe('/superadmin/support/whatsapp?tab=templates');
    fireEvent.click(account.getAllByRole('button', { name: 'Ver a mensagem' })[0]);
    expect(await dialog.findByLabelText('Prévia da mensagem no WhatsApp')).toBeTruthy();
    expect(within(dialog.getByRole('region', { name: 'Relacionamento e marketing' })).getByText(/A Meta cobra cada mensagem de Marketing/)).toBeTruthy();
    expect(dialog.getByText('Aceites no app').nextSibling?.textContent).toBe('42 números com os avisos da conta · 7 com novidades');

    const sends = within(await dialog.findByRole('list', { name: 'Últimos envios' }));
    expect(sends.getByText('Lida')).toBeTruthy();
    expect(sends.getByText(/pediu a fatura por e-mail/)).toBeTruthy();
    expect(sends.getByText(/Limite de 2 mensagens automáticas/)).toBeTruthy();
    fireEvent.click(sends.getByRole('button', { name: 'Abrir conversa' }));
    expect(onOpen).toHaveBeenCalledWith('c1');
  });

  it('ligar pede a confirmação e salva o horário, os limites e as jornadas', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ ...VIEW, settings: { ...VIEW.settings, enabled: true }, status: { ...VIEW.status, enabled: true, active: true } } as never);
    const { onClose } = renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Mensagens automáticas' }));
    fireEvent.click(await dialog.findByRole('switch', { name: 'Enviar as mensagens automáticas pelo WhatsApp do Orvya' }));
    fireEvent.change(dialog.getByLabelText('Termina às'), { target: { value: '18' } });
    fireEvent.change(dialog.getByLabelText('Avisos por número'), { target: { value: '3' } });
    fireEvent.change(dialog.getByLabelText('Dias antes do vencimento'), { target: { value: '5, 2' } });
    fireEvent.click(dialog.getByRole('switch', { name: 'Sentimos sua falta' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    const confirm = await screen.findByRole('dialog', { name: 'Ligar as mensagens automáticas?' });
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ligar as mensagens' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/outreach', {
      enabled: true, startHour: 9, endHour: 18, sundays: false, dailyLimit: 3, marketingEveryDays: 7,
      journeys: { welcome: { enabled: true }, invoice_due: { enabled: true, days: [2, 5] }, invoice_overdue: { enabled: true }, reactivation: { enabled: true, days: [21] } },
    }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('dias inválidos não chegam ao servidor; sem platform.write, só leitura', async () => {
    const put = vi.spyOn(api, 'put');
    renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Mensagens automáticas' }));
    fireEvent.change(await dialog.findByLabelText('Dias antes do vencimento'), { target: { value: '3, vinte' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    expect(await dialog.findByText('Use dias de 1 a 15, separados por vírgula.')).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
    cleanup();
    renderDrawer(VIEW, false);
    const ro = within(await screen.findByRole('dialog', { name: 'Mensagens automáticas' }));
    expect((await ro.findByRole('switch', { name: 'Enviar as mensagens automáticas pelo WhatsApp do Orvya' }) as HTMLButtonElement).disabled).toBe(true);
    expect((ro.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a lista mostra o botão com a situação e abre a gaveta', async () => {
    const list: SupportList = { conversations: [], more: false, counts: { waiting: 0, mine: 0, unread: 0, attention: 0 }, quickReplies: [], hours: 'dias úteis, das 9h às 18h', channel: { ready: true, reason: null }, outreach: { enabled: true, active: true } };
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/superadmin/support/conversations') return list as never;
      if (url === '/superadmin/support/outreach') return VIEW as never;
      if (url === '/superadmin/support/outreach/sends') return { sends: [] } as never;
      throw new Error(`consulta inesperada: ${url}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/superadmin/support']}><FeedbackProvider><SupportPage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Opções do atendimento' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Mensagens automáticas\s*ligadas/ }));
    expect(await screen.findByRole('dialog', { name: 'Mensagens automáticas' })).toBeTruthy();
    // Vazio da lista no padrão único (EmptyState compacto, título sem ponto final).
    expect(await screen.findByRole('heading', { name: 'Nenhuma mensagem automática enviada' })).toBeTruthy();
  });
});
