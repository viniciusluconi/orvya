import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { SettingsDrawer } from './SettingsDrawer';
import type { SiteChatSettings, SupportSettings } from './types';

const auth = vi.hoisted(() => ({ features: { support: true, siteChat: true } as Record<string, boolean> }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'me', name: 'Ana', platformRole: 'SUPER_ADMIN', platformAreas: ['CLIENTS', 'PLATFORM'], isPrimarySuperAdmin: false }, memberships: [], features: auth.features }),
}));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  auth.features = { support: true, siteChat: true };
});

const SITE_CHAT: SiteChatSettings = { enabled: false, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', timezone: 'America/Sao_Paulo', assistant: false, online: false, assistantActive: true };
const SETTINGS: SupportSettings = { hours: 'dias úteis, das 9h às 18h', defaultHours: 'dias úteis, das 9h às 18h', retentionDays: 365, supportEmail: 'suporte@orvya.net', siteChat: SITE_CHAT };

function renderDrawer(settings: SupportSettings = SETTINGS, canEdit = true) {
  vi.spyOn(api, 'get').mockResolvedValue(settings as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onClose = vi.fn();
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><SettingsDrawer canEdit={canEdit} onClose={onClose} /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return { onClose };
}

const drawer = async () => within(await screen.findByRole('dialog', { name: 'Ajustes do atendimento' }));

describe('Atendimento › Ajustes › Chat do site', () => {
  it('sem a chave do servidor, a seção não aparece e salvar manda só o horário', async () => {
    auth.features = { support: true };
    const put = vi.spyOn(api, 'put').mockResolvedValue(SETTINGS as never);
    renderDrawer();
    const dialog = await drawer();
    await dialog.findByLabelText('Horário da equipe');
    expect(dialog.queryByText('Chat do site')).toBeNull();
    expect(dialog.queryByRole('switch')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/settings', { hours: null }));
  });

  it('ligar pede a confirmação e salva os dias e o horário da equipe no chat', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ ...SETTINGS, siteChat: { ...SITE_CHAT, enabled: true, days: [1, 2, 3, 4, 5, 6], end: '17:30', online: true } } as never);
    const { onClose } = renderDrawer();
    const dialog = await drawer();
    expect(await dialog.findByText('Chat do site')).toBeTruthy();
    expect(dialog.getByText('Agora').nextSibling?.textContent).toBe('Desligado');
    fireEvent.click(dialog.getByRole('switch', { name: /Atender pelo chat do site/ }));
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Sáb' }));
    fireEvent.change(dialog.getByLabelText('Termina às'), { target: { value: '17:30' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    const confirm = await screen.findByRole('dialog', { name: 'Ligar o chat do site?' });
    expect(within(confirm).getByText(/publique a Política de Privacidade com o trecho do chat do site/)).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ligar o chat' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/settings', { hours: null, siteChat: { enabled: true, days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '17:30', assistant: false, app: false } }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('ligar as respostas com IA pede a confirmação, com a nota da política, e salva a chave', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ ...SETTINGS, siteChat: { ...SITE_CHAT, enabled: true, assistant: true } } as never);
    renderDrawer({ ...SETTINGS, siteChat: { ...SITE_CHAT, enabled: true } });
    const dialog = await drawer();
    expect(await dialog.findByText('Antes de ligar, publique a Política de Privacidade com a IA no chat do site.')).toBeTruthy();
    const ai = dialog.getByRole('switch', { name: 'Respostas com IA (assistente virtual)' });
    expect(ai.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(ai);
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    const confirm = await screen.findByRole('dialog', { name: 'Ligar as respostas com IA no chat do site?' });
    expect(within(confirm).getByText(/Antes de ligar, publique a Política de Privacidade com a IA no chat do site/)).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ligar as respostas com IA' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/settings', { hours: null, siteChat: { enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', assistant: true, app: false } }));
  });

  it('o chat no app depende do chat do site; ligar pede a confirmação e vai junto no PUT', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ ...SETTINGS, siteChat: { ...SITE_CHAT, enabled: true, app: true } } as never);
    renderDrawer();
    const dialog = await drawer();
    const app = await dialog.findByRole('switch', { name: 'Chat no app (ícone no canto do app)' });
    // Com o chat do site desligado, a chave fica desabilitada e explicada.
    expect((app as HTMLButtonElement).disabled).toBe(true);
    expect(dialog.getByText('Depende do chat do site: ligue o chat do site para usar o chat no app.')).toBeTruthy();
    fireEvent.click(dialog.getByRole('switch', { name: /Atender pelo chat do site/ }));
    expect((app as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(app);
    expect(app.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Ligar o chat do site?' })).getByRole('button', { name: 'Ligar o chat' }));
    const confirm = await screen.findByRole('dialog', { name: 'Ligar o chat no app?' });
    expect(within(confirm).getByText(/O ícone do chat passa a aparecer no canto do app/)).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ligar o chat no app' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/settings', { hours: null, siteChat: { enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', assistant: false, app: true } }));
  });

  it('com o chat no app já ligado, salvar não pede a confirmação de novo', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ ...SETTINGS, siteChat: { ...SITE_CHAT, enabled: true, app: true } } as never);
    renderDrawer({ ...SETTINGS, siteChat: { ...SITE_CHAT, enabled: true, app: true } });
    const dialog = await drawer();
    expect((await dialog.findByRole('switch', { name: 'Chat no app (ícone no canto do app)' })).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/settings', { hours: null, siteChat: { enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', assistant: false, app: true } }));
    expect(screen.queryByRole('dialog', { name: 'Ligar o chat no app?' })).toBeNull();
  });

  it('com a IA no site ligada e o assistente parado, avisa que o chat segue só com a equipe', async () => {
    renderDrawer({ ...SETTINGS, siteChat: { ...SITE_CHAT, enabled: true, assistant: true, assistantActive: false } });
    const dialog = await drawer();
    expect(await dialog.findByText(/O assistente de IA não está respondendo agora/)).toBeTruthy();
    expect(dialog.getByRole('switch', { name: 'Respostas com IA (assistente virtual)' }).getAttribute('aria-checked')).toBe('true');
  });

  it('sem nenhum dia ou com o fim antes do começo, não salva e mostra o erro no campo', async () => {
    const put = vi.spyOn(api, 'put');
    renderDrawer({ ...SETTINGS, siteChat: { ...SITE_CHAT, enabled: true, days: [1] } });
    const dialog = await drawer();
    fireEvent.click(await dialog.findByRole('checkbox', { name: 'Seg' }));
    fireEvent.change(dialog.getByLabelText('Termina às'), { target: { value: '08:00' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    expect(await dialog.findByText('Escolha pelo menos um dia.')).toBeTruthy();
    expect(dialog.getByText('O fim do horário precisa ser depois do começo.')).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
  });

  it('ligado e no horário, diz que o site mostra a equipe disponível; sem platform.write, só leitura', async () => {
    renderDrawer({ ...SETTINGS, siteChat: { ...SITE_CHAT, enabled: true, online: true } }, false);
    const dialog = await drawer();
    expect(await dialog.findByText('No horário: o site mostra a equipe disponível')).toBeTruthy();
    expect((dialog.getByRole('switch', { name: /Atender pelo chat do site/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((dialog.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
