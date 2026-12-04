import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import InboxEditRoute from './InboxEditPage';
import InboxesRoute from './InboxesPage';
import type { InboxDetail } from './types';

const auth = vi.hoisted(() => ({ features: { support: true } as Record<string, boolean> }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'me', name: 'Ana', platformRole: 'SUPER_ADMIN', platformAreas: ['CLIENTS', 'PLATFORM'], isPrimarySuperAdmin: false }, memberships: [], features: auth.features }),
}));
vi.mock('@/pages/NotFoundPage', () => ({ default: () => 'Página não encontrada' }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  auth.features = { support: true };
});

function Location() {
  const l = useLocation();
  return <output aria-label="Endereço">{l.pathname}{l.search}</output>;
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/superadmin/support/inboxes" element={<InboxesRoute />} />
            <Route path="/superadmin/support/inboxes/:id" element={<InboxEditRoute />} />
            <Route path="*" element={null} />
          </Routes>
          <Location />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

const DETAIL: InboxDetail = {
  id: 'i2', channel: 'WEBSITE', name: 'Site Orvya', enabled: true, color: '#1f93ff', websiteToken: 'tok123', hmacSecret: 'segredo', hmacMandatory: false, // lint-allow-hex
  allowedDomains: ['orvya.net'], allowMobileWebview: false, script: '<script>window.orvyaSDK.run({websiteToken: "tok123"})</script>',
  settings: {
    color: '#1f93ff', position: 'right', launcher: 'standard', launcherTitle: 'Fale conosco', welcomeTitle: 'Olá!', welcomeTagline: 'Pergunte.', greetingEnabled: false, greetingMessage: '', // lint-allow-hex
    replyTime: 'in_a_few_minutes', preChat: { enabled: false, message: '', name: 'off', email: 'off', phone: 'off' }, csat: true, attachments: true, endConversation: true,
    hours: { enabled: false, timezone: 'America/Sao_Paulo', days: {} }, awayMessage: 'Fora do horário.', linkOrvyaUsers: false,
  },
};

describe('caixas de entrada do Atendimento', () => {
  it('lista a caixa do WhatsApp e as de website, com as conversas abertas', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ inboxes: [
      { id: 'i1', channel: 'WHATSAPP', name: 'WhatsApp', enabled: true, color: null, openConversations: 3 },
      { id: 'i2', channel: 'WEBSITE', name: 'Site Orvya', enabled: false, color: '#1f93ff', openConversations: 0, captainAssistantId: 'a1' }, // lint-allow-hex
    ] } as never);
    renderAt('/superadmin/support/inboxes');
    expect(await screen.findByText('Site Orvya')).toBeTruthy();
    expect(screen.getByText('Website (widget)')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText('Desligada')).toBeTruthy();
    fireEvent.click(screen.getByText('Site Orvya'));
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/support/inboxes/i2');
  });

  it('cria a caixa e abre a aba de instalação', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ inbox: DETAIL } as never);
    vi.spyOn(api, 'get').mockResolvedValue({ inbox: DETAIL } as never);
    renderAt('/superadmin/support/inboxes/new');
    fireEvent.change(screen.getByLabelText(/Nome da caixa/), { target: { value: 'Site Orvya' } });
    fireEvent.change(screen.getByLabelText(/Domínios permitidos/), { target: { value: 'orvya.net\n*.orvya.net' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar caixa' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/support/inboxes', expect.objectContaining({ name: 'Site Orvya', allowedDomains: ['orvya.net', '*.orvya.net'] })));
    await waitFor(() => expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/support/inboxes/i2?tab=install'));
    expect(await screen.findByText(/window\.orvyaSDK\.run/)).toBeTruthy();
  });

  it('salva os ajustes da caixa', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ inbox: DETAIL } as never);
    const put = vi.spyOn(api, 'put').mockResolvedValue({ inbox: DETAIL } as never);
    renderAt('/superadmin/support/inboxes/i2');
    const name = await screen.findByLabelText(/Nome da caixa/);
    fireEvent.change(name, { target: { value: 'Site novo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/inboxes/i2', expect.objectContaining({ name: 'Site novo', allowedDomains: ['orvya.net'] })));
  });

  it('esconde as caixas sem o Atendimento ligado', () => {
    auth.features = { support: false };
    renderAt('/superadmin/support/inboxes');
    expect(screen.getByText('Página não encontrada')).toBeTruthy();
  });
});
