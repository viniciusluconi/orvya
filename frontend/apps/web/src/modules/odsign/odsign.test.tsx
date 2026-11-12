import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import type { EnvelopeItem, OdsignConnection } from './api';
import EnvelopesPage from './EnvelopesPage';
import EnvelopeComposePage from './EnvelopeComposePage';

const state = vi.hoisted(() => ({ admin: true }));

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => state.admin, canCreateActivity: () => true, feature: () => true, planFeature: () => true, readOnly: false }),
  useMe: () => ({ user: { id: 'u1', name: 'Ana Prado', email: 'ana@escritorio.com.br', platformRole: 'NONE' }, tenant: { id: 't1', name: 'Escritório' }, membership: { profile: 'COORDINATOR', isAdmin: state.admin }, features: { odsign: true } }),
}));

const connection = (patch: Partial<OdsignConnection> = {}): OdsignConnection => ({
  connected: true, status: 'ACTIVE', canManage: true, appUrl: 'https://app.odsign.com.br', autoArchive: true, lastSyncAt: '2026-11-12T10:00:00.000Z',
  lastWebhookAt: null, webhookSecretConfigured: true, ...patch,
});

const envelope = (patch: Partial<EnvelopeItem>): EnvelopeItem => ({
  id: 'e1', odsignId: '01a1cc92-f28f-73b8-8dcc-f15232d31a3f', subject: 'Assine: Contrato.pdf', status: 'sent', statusLabel: 'Em curso', progress: 0,
  waitingFor: 'Erico Henrique', recipientsText: 'Erico Henrique', senderName: 'Ana Prado', origin: 'ORVYA', createdBy: null, contact: null, matter: null,
  matterRestricted: false, signedDocumentId: null, expiresAt: null, completedAt: null, updatedAt: '2026-11-12T12:24:00.000Z', ...patch,
});

function renderAt(path: string, routes: { path: string; element: ReactNode }[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([...routes, { path: '/app/odsign/envelopes/:id', element: <p>Detalhes do envelope</p> }], { initialEntries: [path] });
  render(<QueryClientProvider client={client}><FeedbackProvider><RouterProvider router={router} /></FeedbackProvider></QueryClientProvider>);
  return router;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); state.admin = true; });

describe('ODSign › Envelopes', () => {
  it('mostra a lista no formato do app do ODSign: estado com quem está na vez e o botão principal de cada situação', async () => {
    const rows = [
      envelope({ id: 'e1', subject: 'Assine: Detalhe do Pedido.pdf', recipientsText: 'Erico Henrique' }),
      envelope({ id: 'e2', subject: 'Assine: Redesim - CNPJ.pdf', status: 'completed', statusLabel: 'Concluído', progress: 100, waitingFor: null, recipientsText: 'Vinicius Luconi' }),
      envelope({ id: 'e3', subject: 'Assine: Petição.pdf', status: 'voided', statusLabel: 'Anulado', waitingFor: null }),
      envelope({ id: 'e4', subject: 'Assine: Procuração.pdf', waitingFor: 'me', progress: 50 }),
    ];
    const get = vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === '/odsign/envelopes/counts') return { all: 4, action: 1, drafts: 0, progress: 2, completed: 1, expiring: 0, closed: 1 } as never;
      if (path === '/odsign/envelopes') return { items: rows, nextCursor: null, total: rows.length } as never;
      throw new Error(path);
    });
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    expect(await screen.findByRole('heading', { name: 'Todos os envelopes' })).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Todos os envelopes' });
    expect(within(table).getByText('Aguardando Erico Henrique')).toBeTruthy();
    expect(within(table).getByText('É necessário assinar')).toBeTruthy();
    expect(within(table).getByText('Concluído')).toBeTruthy();
    expect(within(table).getByText('Anulado')).toBeTruthy();
    expect(within(table).getByText('Para: Vinicius Luconi')).toBeTruthy();
    for (const label of ['Reenviar', 'Baixar', 'Copiar', 'Assinar']) expect(within(table).getByRole('button', { name: label })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Pastas de envelopes' });
    fireEvent.click(within(nav).getByRole('button', { name: /Concluídos/ }));
    await waitFor(() => expect(get.mock.calls.some(([path, query]) => path === '/odsign/envelopes' && (query as Record<string, unknown>)?.folder === 'completed')).toBe(true));
  });

  it('sem conta conectada, o administrador segue para a conexão e os demais sabem a quem pedir', async () => {
    vi.spyOn(api, 'get').mockImplementation(async () => connection({ connected: false, status: null }) as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    expect(await screen.findByText('Conecte a conta ODSign do escritório')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Conectar o ODSign' })).toBeTruthy();
    cleanup();
    vi.spyOn(api, 'get').mockImplementation(async () => connection({ connected: false, status: null, canManage: false }) as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    expect(await screen.findByText(/Um administrador do escritório precisa conectar/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Conectar o ODSign' })).toBeNull();
  });
});

describe('ODSign › Configurar envelope', () => {
  it('confere as pendências como o ODSign e envia o multipart com o payload e os arquivos', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      throw new Error(path);
    });
    const upload = vi.spyOn(api, 'upload').mockResolvedValue({ id: 'novo' } as never);
    const router = renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    const send = (await screen.findAllByRole('button', { name: 'Enviar para assinatura' }))[0];
    fireEvent.click(send);
    expect(await screen.findByText('Adicione pelo menos um documento.')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();

    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    fireEvent.change(input, { target: { files: [new File(['%PDF-1.7'], 'contrato.pdf', { type: 'application/pdf' })] } });
    await screen.findByText('contrato.pdf');
    expect((screen.getByRole('textbox', { name: /Assunto/ }) as HTMLInputElement).value).toBe('Assine: contrato.pdf');
    fireEvent.change(screen.getByRole('textbox', { name: /Nome/ }), { target: { value: 'Maria Souza' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), { target: { value: 'maria@exemplo.com.br' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de autenticação' }), { target: { value: 'sms' } });
    fireEvent.click(send);
    expect(await screen.findByText('Informe o celular que recebe o token.')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox', { name: /Celular que recebe o token/ }), { target: { value: '11987654321' } });
    fireEvent.click(send);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    const [path, form] = upload.mock.calls[0] as [string, FormData];
    expect(path).toBe('/odsign/envelopes');
    const payload = JSON.parse(String(form.get('payload')));
    expect(payload).toMatchObject({
      subject: 'Assine: contrato.pdf', send: true, signingOrder: false, documents: ['upload:0'],
      recipients: [{ name: 'Maria Souza', email: 'maria@exemplo.com.br', type: 'signer', channel: 'email', phone: '11987654321', authMethod: 'sms', requireTaxId: true }],
    });
    expect((form.get('files') as File).name).toBe('contrato.pdf');
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/odsign/envelopes/novo'));
  });

  it('token por e-mail só aparece com a forma de envio E-mail; com WhatsApp, pede também o e-mail exigido pelo ODSign', async () => {
    vi.spyOn(api, 'get').mockImplementation(async () => connection() as never);
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    const channel = await screen.findByRole('combobox', { name: 'Forma de envio' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de autenticação' }), { target: { value: 'email' } });
    fireEvent.change(channel, { target: { value: 'whatsapp' } });
    const method = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Forma de autenticação' });
    expect(method.value).toBe('signature');
    expect(screen.getByRole<HTMLOptionElement>('option', { name: 'Token por e-mail (só com envio por e-mail)' }).disabled).toBe(true);
    expect(screen.getByRole('textbox', { name: 'Celular com DDD' })).toBeTruthy();
    expect(screen.getByText(/O ODSign pede o e-mail de todos os destinatários/)).toBeTruthy();
    for (const label of ['Link pessoal', 'Assinatura manuscrita', 'Token por SMS', 'Token pelo WhatsApp', 'Documento pessoal', 'Selfie com documento']) {
      expect(screen.getByRole('option', { name: label })).toBeTruthy();
    }
  });
});
