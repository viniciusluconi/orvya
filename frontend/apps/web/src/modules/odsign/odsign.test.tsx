import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import type {
  Availability,
  EnvelopeDetail,
  EnvelopeItem,
  OdsignAttempt,
  OdsignConnection,
  OdsignPlan,
  PlanUsage,
} from './api';
import EnvelopesPage from './EnvelopesPage';
import EnvelopeComposePage from './EnvelopeComposePage';
import EnvelopeDetailPage from './EnvelopeDetailPage';
import OdsignConnectReturnPage from './OdsignConnectReturnPage';
import OdsignSettingsPage from './OdsignSettingsPage';
import { VOID_REASONS } from './labels';

const state = vi.hoisted(() => ({ admin: true }));

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({
    can: () => state.admin,
    canCreateActivity: () => true,
    feature: () => true,
    planFeature: () => true,
    readOnly: false,
  }),
  useMe: () => ({
    user: { id: 'u1', name: 'Ana Prado', email: 'ana@escritorio.com.br', platformRole: 'NONE' },
    tenant: { id: 't1', name: 'Escritório' },
    membership: { profile: 'COORDINATOR', isAdmin: state.admin },
    features: { odsign: true },
  }),
}));

const connection = (patch: Partial<OdsignConnection> = {}): OdsignConnection => ({
  connected: true,
  status: 'ACTIVE',
  statusLabel: 'Conectada',
  canManage: true,
  oauthAvailable: true,
  appUrl: 'https://app.odsign.com.br',
  autoArchive: true,
  lastSyncAt: '2026-11-12T10:00:00.000Z',
  lastWebhookAt: null,
  account: { id: '7', name: 'Frutuoso e Luconi Advogados' },
  plan: null,
  reason: null,
  ...patch,
});
const disconnected = (patch: Partial<OdsignConnection> = {}) =>
  connection({ connected: false, status: null, statusLabel: null, account: null, ...patch });

const avail = (key: string, label: string, reason: string | null = null): Availability => ({
  key,
  label,
  available: reason === null,
  reason,
});
/** Leitura do plano como o `GET /api/v1/account` do ODSign devolve (fixtures `account-*.json` do backend). */
const plan = (
  patch: {
    name?: string;
    envelopes?: PlanUsage;
    channels?: Availability[];
    authMethods?: Availability[];
    features?: OdsignPlan['features'];
  } = {},
): OdsignPlan => {
  const name = patch.name ?? 'Corporate';
  return {
    plan: {
      id: 3,
      name,
      cycle: 'monthly',
      free: false,
      status: 'active',
      status_label: 'Ativo',
      until: null,
    },
    usage: {
      envelopes: patch.envelopes ?? { used: 12, limit: 300, remaining: 288 },
      whatsapp: { used: 4, limit: null, remaining: null },
      sms: { used: 0, limit: 0, remaining: 0 },
    },
    capabilities: {
      channels: patch.channels ?? [
        avail('email', 'E-mail'),
        avail('whatsapp', 'WhatsApp'),
        avail('sms', 'SMS', `O plano ${name} não inclui envios por SMS.`),
      ],
      auth_methods: patch.authMethods ?? [
        avail('link', 'Link pessoal'),
        avail('signature', 'Assinatura manuscrita'),
        avail('email', 'Token por e-mail'),
        avail('sms', 'Token por SMS', `O plano ${name} não inclui envios por SMS.`),
        avail('whatsapp', 'Token pelo WhatsApp'),
        avail('document', 'Documento pessoal'),
        avail('selfie', 'Selfie com documento'),
      ],
      file_types: ['pdf', 'docx', 'jpg', 'png'],
      max_files: 10,
      max_file_mb: 25,
    },
    features: patch.features ?? {
      signer_attachments: true,
      docx_conversion: true,
      reminders: true,
      templates: true,
      access_code: true,
    },
    links: {
      plan: 'https://app.odsign.test/settings/plan',
      connected_apps: 'https://app.odsign.test/settings/api',
    },
    fetchedAt: '2026-11-16T12:00:00.000Z',
  };
};

const AUTHORIZE_URL =
  'https://secure.odsign.test/oauth/authorize?response_type=code&client_id=orvya&state=estado';

/** BroadcastChannel de mentira: entrega a mensagem aos outros canais do mesmo nome, como o do navegador. */
class FakeChannel {
  static open: FakeChannel[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  constructor(public name: string) {
    FakeChannel.open.push(this);
  }
  postMessage(data: unknown) {
    for (const c of FakeChannel.open)
      if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
  }
  close() {
    FakeChannel.open = FakeChannel.open.filter((c) => c !== this);
  }
}
/** O que a página de retorno manda pelo canal, vindo de outra janela. */
const broadcast = (data: unknown) => {
  const c = new FakeChannel('orvya:odsign');
  c.postMessage(data);
  c.close();
};
const fakePopup = () => ({ location: { href: '' }, close: vi.fn() });

const envelope = (patch: Partial<EnvelopeItem>): EnvelopeItem => ({
  id: 'e1',
  odsignId: '01a1cc92-f28f-73b8-8dcc-f15232d31a3f',
  subject: 'Assine: Contrato.pdf',
  status: 'sent',
  statusLabel: 'Em curso',
  progress: 0,
  waitingFor: 'Erico Henrique',
  recipientsText: 'Erico Henrique',
  senderName: 'Ana Prado',
  origin: 'ORVYA',
  createdBy: null,
  contact: null,
  matter: null,
  matterRestricted: false,
  signedDocumentId: null,
  expiresAt: null,
  completedAt: null,
  updatedAt: '2026-11-12T12:24:00.000Z',
  ...patch,
});

/** Detalhes como `GET odsign/envelopes/{id}` devolve, com um destinatário na vez. */
const detail = (patch: Partial<EnvelopeDetail> = {}): EnvelopeDetail => ({
  ...envelope({}),
  message: null,
  editable: false,
  signingOrder: false,
  currentRoutingOrder: 1,
  sender: { name: 'Ana Prado', email: 'ana@escritorio.com.br' },
  folder: null,
  voidReason: null,
  reminders: { enabled: false, delayDays: null, frequencyDays: null },
  expiration: { enabled: false, afterDays: null, warnDays: null },
  originalSha256: null,
  finalSha256: null,
  hasFinal: false,
  hasCertificate: false,
  proofs: { timestamp: null, seal: null, package: false },
  createdAt: '2026-11-12T12:00:00.000Z',
  sentAt: '2026-11-12T12:01:00.000Z',
  voidedAt: null,
  declinedAt: null,
  documents: [{ id: 1, name: 'Contrato.pdf', order: 1, pages: 2, size: 120_000 }],
  recipients: [
    {
      id: 1,
      type: 'signer',
      typeLabel: 'Assinatura obrigatória',
      roleName: null,
      name: 'Erico Henrique',
      email: 'erico@exemplo.com.br',
      phone: null,
      channel: 'email',
      authMethod: 'selfie',
      authLabel: 'Selfie com documento',
      requireTaxId: null,
      taxId: null,
      hasAccessCode: false,
      whatsappAuth: false,
      smsAuth: false,
      privateMessage: null,
      colorIndex: 0,
      routingOrder: 1,
      status: 'sent',
      statusLabel: 'Enviado',
      current: true,
      sentAt: '2026-11-12T12:01:00.000Z',
      deliveredAt: null,
      signedAt: null,
      declinedAt: null,
      declineReason: null,
      contact: null,
    },
  ],
  fields: [],
  signedDocument: null,
  autoArchive: true,
  autoArchiveOverride: null,
  actions: { send: false, resend: true, void: true, download: false, archive: false, sign: false },
  appUrl: 'https://app.odsign.com.br/envelopes/01a1cc92-f28f-73b8-8dcc-f15232d31a3f',
  stale: false,
  staleReason: null,
  lastSyncedAt: null,
  ...patch,
});

function renderAt(path: string, routes: { path: string; element: ReactNode }[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [...routes, { path: '/app/odsign/envelopes/:id', element: <p>Detalhes do envelope</p> }],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  vi.stubGlobal('BroadcastChannel', FakeChannel);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  FakeChannel.open = [];
  state.admin = true;
});

describe('ODSign › Envelopes', () => {
  const listQuery = (get: { mock: { calls: unknown[][] } }) =>
    get.mock.calls.filter(([path]) => path === '/odsign/envelopes').at(-1)?.[1] as
      Record<string, unknown> | undefined;

  it('mostra todos os envelopes numa lista só, sem pastas: quem está na vez, o botão de cada situação e o menu sem o app do ODSign', async () => {
    const rows = [
      envelope({ id: 'e1', subject: 'Assine: Detalhe do Pedido.pdf', recipientsText: 'Erico Henrique' }),
      envelope({
        id: 'e2',
        subject: 'Assine: Redesim - CNPJ.pdf',
        status: 'completed',
        statusLabel: 'Concluído',
        progress: 100,
        waitingFor: null,
        recipientsText: 'Vinicius Luconi',
      }),
      envelope({
        id: 'e3',
        subject: 'Assine: Petição.pdf',
        status: 'voided',
        statusLabel: 'Anulado',
        waitingFor: null,
      }),
      envelope({ id: 'e4', subject: 'Assine: Procuração.pdf', waitingFor: 'me', progress: 50 }),
      envelope({
        id: 'e5',
        subject: 'Assine: Minuta.pdf',
        status: 'created',
        statusLabel: 'Rascunho',
        waitingFor: null,
      }),
    ];
    const get = vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === '/odsign/envelopes/counts')
        return {
          all: 5,
          action: 1,
          drafts: 1,
          progress: 2,
          completed: 1,
          expiring: 0,
          closed: 1,
          deleted: 0,
        } as never;
      if (path === '/odsign/envelopes') return { items: rows, nextCursor: null, total: rows.length } as never;
      throw new Error(path);
    });
    const router = renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    // O título é o do item do menu, só em texto; a página abre sempre em todos os envelopes, sem o menu de pastas nem recorte de data.
    const heading = await screen.findByRole('heading', { level: 1, name: 'Assinatura digital' });
    expect(heading.querySelector('[data-icon]')).toBeNull();
    const table = await screen.findByRole('table', { name: 'Envelopes' });
    expect(screen.queryByRole('navigation', { name: 'Pastas de envelopes' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filtrar' })).toBeTruthy();
    expect(screen.queryByText(/Última alteração: /)).toBeNull();
    expect(listQuery(get)).toMatchObject({
      folder: 'all',
      period: 'all',
      sender: 'all',
      sort: 'updated',
      dir: 'desc',
    });
    // A ordem padrão aparece no título da coluna.
    expect(
      within(table)
        .getByRole('columnheader', { name: /Última alteração/ })
        .getAttribute('aria-sort'),
    ).toBe('descending');

    expect(within(table).getByText('Aguardando Erico Henrique')).toBeTruthy();
    // Na vez do próprio remetente da conta ODSign, o nome dele, e não o "É necessário assinar" do app de lá.
    expect(within(table).getByText('Aguardando Ana Prado')).toBeTruthy();
    expect(within(table).queryByText('É necessário assinar')).toBeNull();
    // Fora de curso, o estado é um selo no tom do status, sem ícone: o Concluído vem cheio (verde, texto branco) e os
    // demais contornados (Anulado e Rascunho em cinza).
    for (const [label, tone, solid] of [
      ['Concluído', 'success', true],
      ['Anulado', 'neutral', false],
      ['Rascunho', 'neutral', false],
    ] as const) {
      const badge = within(table).getByText(label).closest<HTMLElement>('[data-slot="badge"]');
      expect(badge?.dataset.tone, label).toBe(tone);
      expect(badge?.classList.contains('text-white'), label).toBe(solid);
      expect(badge?.querySelector('[data-symbol]'), label).toBeNull();
    }
    expect(within(table).getByText('Para: Vinicius Luconi')).toBeTruthy();
    // Em curso é sempre Reenviar, inclusive na vez do remetente: Assinar levava ao app do ODSign.
    expect(within(table).getAllByRole('button', { name: 'Reenviar' })).toHaveLength(2);
    // Concluído: Visualizar abre o documento assinado no visualizador do app (o download fica lá dentro).
    for (const label of ['Visualizar', 'Copiar', 'Enviar'])
      expect(within(table).getByRole('button', { name: label })).toBeTruthy();
    expect(within(table).queryByRole('button', { name: 'Assinar' })).toBeNull();

    // O menu não repete o botão da linha nem abre o envelope no app do ODSign.
    fireEvent.click(
      within(table).getByRole('button', { name: 'Mais ações de Assine: Detalhe do Pedido.pdf' }),
    );
    for (const name of [
      'Abrir detalhes',
      'Copiar',
      'Vincular contato ou processo',
      'Histórico',
      'Anular',
      'Anular e excluir',
    ])
      expect(await screen.findByRole('menuitem', { name })).toBeTruthy();
    for (const name of ['Reenviar', 'Abrir no ODSign', 'Corrigir no ODSign'])
      expect(screen.queryByRole('menuitem', { name }), name).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    // A situação faz o papel das pastas: escolhida no filtro, com o total de cada uma, vai para o endereço e vira etiqueta.
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar' }));
    const panel = await screen.findByRole('dialog', { name: 'Filtros dos envelopes' });
    for (const name of [
      'Todas (5)',
      'Em curso (2)',
      'Expiram em breve (0)',
      'Rascunhos (1)',
      'Recusados, anulados ou expirados (1)',
      'Excluídos (0)',
    ]) {
      expect(await within(panel).findByRole('radio', { name }), name).toBeTruthy();
    }
    // Só os filtros que importam: situação, enviados por mim e processo (sem período, estado em várias escolhas ou contato).
    expect(within(panel).getByRole('checkbox', { name: 'Enviados por mim' })).toBeTruthy();
    expect(within(panel).getByRole('combobox', { name: 'Filtrar por processo' })).toBeTruthy();
    expect(within(panel).queryByRole('radiogroup', { name: 'Última alteração' })).toBeNull();
    expect(within(panel).queryByRole('combobox', { name: 'Filtrar por contato' })).toBeNull();
    fireEvent.click(within(panel).getByRole('radio', { name: 'Concluídos (1)' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Aplicar' }));
    await waitFor(() => expect(listQuery(get)).toMatchObject({ folder: 'completed', period: 'all' }));
    expect(router.state.location.search).toBe('?situacao=completed');
    expect(await screen.findByText('Situação: Concluídos')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filtrar (1)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    await waitFor(() => expect(listQuery(get)).toMatchObject({ folder: 'all' }));
    expect(router.state.location.search).toBe('');
  });

  it('abre filtrada pelos atalhos da Área de trabalho, também com o endereço antigo das pastas', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === '/odsign/envelopes/counts')
        return { all: 1, action: 0, drafts: 0, progress: 1, completed: 0, expiring: 0, closed: 0 } as never;
      if (path === '/odsign/envelopes') return { items: [envelope({})], nextCursor: null, total: 1 } as never;
      throw new Error(path);
    });
    const router = renderAt('/app/odsign?pasta=progress', [
      { path: '/app/odsign', element: <EnvelopesPage /> },
    ]);
    fireEvent.click(await screen.findByRole('button', { name: 'Remover Situação: Em curso' }));
    expect(
      get.mock.calls.some(
        ([path, query]) =>
          path === '/odsign/envelopes' && (query as Record<string, unknown>)?.folder === 'progress',
      ),
    ).toBe(true);
    await waitFor(() => expect(listQuery(get)).toMatchObject({ folder: 'all' }));
    expect(router.state.location.search).toBe('');
  });

  it('o envio do rascunho que falha oferece Copiar, pelo Orvya, no lugar de abrir o ODSign', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === '/odsign/envelopes/counts')
        return { all: 1, action: 0, drafts: 1, progress: 0, completed: 0, expiring: 0, closed: 0 } as never;
      if (path === '/odsign/envelopes')
        return {
          items: [
            envelope({
              id: 'e5',
              subject: 'Assine: Minuta.pdf',
              status: 'created',
              statusLabel: 'Rascunho',
              waitingFor: null,
            }),
          ],
          nextCursor: null,
          total: 1,
        } as never;
      throw new Error(path);
    });
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(422, 'ODSIGN_REJECTED', 'O ODSign recusou o envio: falta o campo de assinatura.'),
    );
    const router = renderAt('/app/odsign', [
      { path: '/app/odsign', element: <EnvelopesPage /> },
      { path: '/app/odsign/new', element: <p>Configurar envelope</p> },
    ]);
    const table = await screen.findByRole('table', { name: 'Envelopes' });
    fireEvent.click(await within(table).findByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('O ODSign recusou o envio: falta o campo de assinatura.')).toBeTruthy();
    expect(screen.getByText(/copie o envelope, ajuste o que faltar e envie de novo/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Abrir no ODSign' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    await waitFor(() =>
      expect(`${router.state.location.pathname}${router.state.location.search}`).toBe(
        '/app/odsign/new?copiar=e5',
      ),
    );
  });

  it('sem conta conectada, o administrador conecta com o botão Conectar com ODSign e os demais sabem a quem pedir', async () => {
    vi.spyOn(api, 'get').mockImplementation(async () => disconnected() as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    expect(await screen.findByText('Conecte a conta ODSign do escritório')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Conectar com ODSign' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Criar conta' })).toBeTruthy();
    expect(screen.queryByText(/autoriza o Orvya a ver a conta, o plano e os envelopes/)).toBeNull();
    cleanup();
    vi.spyOn(api, 'get').mockImplementation(async () => disconnected({ canManage: false }) as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    expect(
      await screen.findByText(/Peça a um administrador do escritório para conectar a conta ODSign/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Conectar com ODSign' })).toBeNull();
    cleanup();
    // Sem o aplicativo Orvya configurado no Super Admin, as ações ficam indisponíveis.
    vi.spyOn(api, 'get').mockImplementation(async () => disconnected({ oauthAvailable: false }) as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    expect(
      (await screen.findByRole<HTMLButtonElement>('button', { name: 'Conectar com ODSign' })).disabled,
    ).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Criar conta' }).disabled).toBe(true);
    expect(screen.queryByText(/A conexão com o ODSign ainda não está disponível/)).toBeNull();
  });

  it('conexão parada: a lista avisa, o administrador reconecta dali e os demais sabem a quem pedir', async () => {
    const listApi = (patch: Partial<OdsignConnection>) =>
      vi.spyOn(api, 'get').mockImplementation(async (path) => {
        if (path === '/odsign/connection') return connection(patch) as never;
        if (path === '/odsign/envelopes/counts')
          return { all: 1, action: 0, drafts: 0, progress: 1, completed: 0, expiring: 0, closed: 0 } as never;
        if (path === '/odsign/envelopes')
          return { items: [envelope({})], nextCursor: null, total: 1 } as never;
        throw new Error(path);
      });
    listApi({ connected: false, status: 'RECONNECT_REQUIRED', statusLabel: 'Reconexão necessária' });
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    // Os envelopes espelhados continuam na lista; o aviso fica no topo.
    expect(await screen.findByText('Reconecte o ODSign')).toBeTruthy();
    expect(await screen.findByRole('table', { name: 'Envelopes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Conectar com ODSign' })).toBeTruthy();
    cleanup();
    listApi({
      connected: false,
      status: 'RECONNECT_REQUIRED',
      statusLabel: 'Reconexão necessária',
      canManage: false,
    });
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    expect(await screen.findByText('A conexão com o ODSign está parada')).toBeTruthy();
    cleanup();
    listApi({
      connected: false,
      status: 'REVOKED',
      statusLabel: 'Desconectada pelo ODSign',
      canManage: false,
    });
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    expect(await screen.findByText('A conexão foi desfeita no ODSign')).toBeTruthy();
    expect(
      screen.getByText(
        'Envios e downloads estão parados. Peça a um administrador do escritório para reconectar o ODSign.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Conectar com ODSign' })).toBeNull();
    cleanup();
    listApi({
      status: 'ACCOUNT_INACTIVE',
      statusLabel: 'Conta parada no ODSign',
      reason: 'A conta está sem plano ativo no ODSign.',
    });
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    expect(await screen.findByText('A conta está parada no ODSign')).toBeTruthy();
    expect(
      screen.getByText(/A conta está sem plano ativo no ODSign\. Envios e downloads voltam sozinhos/),
    ).toBeTruthy();
  });

  it('seleciona envelopes para ações em lote: só as que se aplicam ficam ativas e Anular pede um motivo para todos', async () => {
    const rows = [
      envelope({ id: 'e1', subject: 'Assine: Contrato A.pdf' }),
      envelope({ id: 'e2', subject: 'Assine: Contrato B.pdf', waitingFor: 'Maria Souza' }),
      envelope({
        id: 'e3',
        subject: 'Assine: Minuta.pdf',
        status: 'created',
        statusLabel: 'Rascunho',
        waitingFor: null,
      }),
    ];
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === '/odsign/envelopes/counts')
        return { all: 3, action: 0, drafts: 1, progress: 2, completed: 0, expiring: 0, closed: 0 } as never;
      if (path === '/odsign/envelopes') return { items: rows, nextCursor: null, total: rows.length } as never;
      throw new Error(path);
    });
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    // Atualizar e Exportar CSV só com ícone, como a engrenagem: o nome fica na dica e no leitor de tela.
    for (const name of ['Atualizar', 'Exportar CSV', 'Configurações do ODSign'])
      expect((await screen.findByRole('button', { name })).textContent).toBe('');
    // Exportar CSV e Configurações como os botões do cabeçalho do app: o IconButton padrão, sem fundo.
    for (const name of ['Exportar CSV', 'Configurações do ODSign'])
      expect((await screen.findByRole('button', { name })).getAttribute('data-variant')).toBe('ghost');

    const table = await screen.findByRole('table', { name: 'Envelopes' });
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Selecionar Assine: Contrato A.pdf' }));
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Selecionar Assine: Contrato B.pdf' }));
    const bar = await screen.findByRole('region', { name: 'Ações em lote' });
    expect(within(bar).getByText('2 selecionados')).toBeTruthy();
    // As cinco primeiras ações ficam em linha na barra; as demais, no "Mais" (sem o menu "Ações").
    const action = (name: string) => within(bar).getByRole('button', { name }) as HTMLButtonElement;
    expect(action('Reenviar convites').disabled).toBe(false);
    expect(action('Enviar rascunhos').disabled).toBe(true);
    expect(action('Baixar documentos assinados').disabled).toBe(true);
    expect(action('Anular envelopes').disabled).toBe(false);
    fireEvent.click(within(bar).getByRole('button', { name: 'Mais' }));
    const item = async (name: string) => screen.findByRole('menuitem', { name });
    // Excluir em lote deixa de fora os envelopes em curso (anule antes), como o Eliminar em lote do ODSign.
    expect((await item('Excluir envelopes')).getAttribute('aria-disabled')).toBe('true');
    expect((await item('Restaurar envelopes')).getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.click(action('Anular envelopes'));

    const dialog = await screen.findByRole('dialog', { name: 'Anular 2 envelopes' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Anular' }));
    await waitFor(() =>
      expect(post.mock.calls.filter(([path]) => String(path).endsWith('/void'))).toHaveLength(2),
    );
    expect(post).toHaveBeenCalledWith('/odsign/envelopes/e1/void', { reason: VOID_REASONS[0] });
    expect(post).toHaveBeenCalledWith('/odsign/envelopes/e2/void', { reason: VOID_REASONS[0] });
  });
});

describe('ODSign › Excluir e restaurar', () => {
  const listApi = (rows: EnvelopeItem[]) =>
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === '/odsign/envelopes/counts')
        return {
          all: rows.length,
          action: 0,
          drafts: 1,
          progress: 1,
          completed: 0,
          expiring: 0,
          closed: 0,
          deleted: 0,
        } as never;
      if (path === '/odsign/envelopes') return { items: rows, nextCursor: null, total: rows.length } as never;
      throw new Error(path);
    });

  it('rascunho sai com Excluir, depois de confirmar, e volta pelo Desfazer do aviso', async () => {
    listApi([
      envelope({
        id: 'e2',
        subject: 'Assine: Minuta.pdf',
        status: 'created',
        statusLabel: 'Rascunho',
        waitingFor: null,
      }),
    ]);
    const del = vi.spyOn(api, 'del').mockResolvedValue({ ok: true, voided: false, notice: null } as never);
    const post = vi.spyOn(api, 'post').mockResolvedValue(envelope({ id: 'e2', status: 'created' }) as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    const table = await screen.findByRole('table', { name: 'Envelopes' });
    fireEvent.click(await within(table).findByRole('button', { name: 'Mais ações de Assine: Minuta.pdf' }));
    // O ODSign só anula envelopes em curso: no rascunho, o menu tem só Excluir.
    expect(screen.queryByRole('menuitem', { name: 'Anular' })).toBeNull();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Excluir' }));
    const confirm = await screen.findByRole('dialog', { name: 'Excluir o rascunho?' });
    expect(within(confirm).getByText(/continua em Rascunhos/)).toBeTruthy();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/odsign/envelopes/e2'));
    expect(await screen.findByText('Envelope excluído do Orvya.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Desfazer' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/odsign/envelopes/e2/restore'));
  });

  it('em curso, "Anular e excluir" pede o motivo e anula no ODSign antes de tirar do Orvya', async () => {
    listApi([envelope({ id: 'e1', subject: 'Assine: Contrato.pdf' })]);
    const del = vi.spyOn(api, 'del').mockResolvedValue({ ok: true, voided: true, notice: null } as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    const table = await screen.findByRole('table', { name: 'Envelopes' });
    fireEvent.click(await within(table).findByRole('button', { name: 'Mais ações de Assine: Contrato.pdf' }));
    expect(await screen.findByRole('menuitem', { name: 'Anular' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Excluir' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Anular e excluir' }));
    const dialog = await screen.findByRole('dialog', { name: 'Anular e excluir envelope' });
    expect(within(dialog).getByText(/para sair do Orvya, ele é anulado antes no ODSign/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('radio', { name: VOID_REASONS[1] }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Anular e excluir' }));
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith('/odsign/envelopes/e1', { reason: VOID_REASONS[1] }),
    );
    expect(await screen.findByText('Envelope anulado e excluído do Orvya.')).toBeTruthy();
  });

  it('na situação Excluídos, a data é a da exclusão e o envelope volta com Restaurar, no botão da linha', async () => {
    const get = listApi([
      envelope({
        id: 'e9',
        subject: 'Assine: Antigo.pdf',
        status: 'voided',
        statusLabel: 'Anulado',
        waitingFor: null,
        deletedAt: '2026-11-14T10:00:00.000Z',
        deletedBy: { id: 'u1', name: 'Ana Prado' },
      }),
    ]);
    const post = vi.spyOn(api, 'post').mockResolvedValue(envelope({ id: 'e9', status: 'voided' }) as never);
    renderAt('/app/odsign?situacao=deleted', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    const table = await screen.findByRole('table', { name: 'Envelopes excluídos' });
    expect(screen.getByText('Situação: Excluídos')).toBeTruthy();
    expect(
      get.mock.calls.some(
        ([path, query]) =>
          path === '/odsign/envelopes' && (query as Record<string, unknown>)?.folder === 'deleted',
      ),
    ).toBe(true);
    expect(await within(table).findByText('Excluído por Ana Prado')).toBeTruthy();
    expect(within(table).getByText('Excluído em')).toBeTruthy();
    expect(within(table).queryByRole('button', { name: 'Copiar' })).toBeNull();
    fireEvent.click(within(table).getByRole('button', { name: 'Mais ações de Assine: Antigo.pdf' }));
    expect(await screen.findByRole('menuitem', { name: 'Histórico' })).toBeTruthy();
    // Restaurar é o botão da linha: o menu não o repete, nem as ações que mudam o envelope.
    for (const name of ['Restaurar', 'Excluir', 'Copiar', 'Vincular contato ou processo', 'Abrir no ODSign'])
      expect(screen.queryByRole('menuitem', { name }), name).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.click(within(table).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/odsign/envelopes/e9/restore'));
  });
});

describe('ODSign › Detalhes do envelope', () => {
  const show = (e: EnvelopeDetail) => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === `/odsign/envelopes/${e.id}`) return e as never;
      throw new Error(String(path));
    });
    return renderAt(`/app/odsign/envelopes/${e.id}`, [
      { path: '/app/odsign/envelopes/:id', element: <EnvelopeDetailPage /> },
    ]);
  };

  it('em curso na vez do remetente: Reenviar no lugar de Assinar e nada que abra o envelope no app do ODSign', async () => {
    show(detail({ id: 'e4', subject: 'Assine: Procuração.pdf', waitingFor: 'me', progress: 50 }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Assine: Procuração.pdf' })).toBeTruthy();
    // Quem está na vez é o título do aviso do andamento; o percentual fica ao lado das assinaturas e na barra.
    expect(screen.getByText('Aguardando Ana Prado')).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
    expect(
      screen.getByRole('progressbar', { name: 'Andamento das assinaturas' }).getAttribute('aria-valuenow'),
    ).toBe('50');
    expect(screen.queryByText('É necessário assinar')).toBeNull();
    expect(screen.getByRole('button', { name: 'Reenviar' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Assinar' })).toBeNull();
    // As fotos da selfie ficam no ODSign: a forma aparece, sem o link para lá.
    expect(screen.getByText('Selfie com documento')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /no ODSign/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mais ações' }));
    for (const name of ['Copiar', 'Vincular contato ou processo', 'Histórico', 'Anular', 'Anular e excluir'])
      expect(await screen.findByRole('menuitem', { name })).toBeTruthy();
    for (const name of ['Reenviar', 'Abrir detalhes', 'Abrir no ODSign', 'Corrigir no ODSign'])
      expect(screen.queryByRole('menuitem', { name }), name).toBeNull();
  });

  it('rascunho e envelope em correção explicam a situação sem mandar para o app do ODSign', async () => {
    show(detail({ id: 'e5', status: 'created', statusLabel: 'Rascunho', waitingFor: null }));
    expect(await screen.findByText('Rascunho no ODSign')).toBeTruthy();
    expect(screen.getByText(/Use Enviar para mandá-lo aos destinatários/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Excluir rascunho' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Editar no ODSign' })).toBeNull();
    cleanup();
    show(detail({ id: 'e6', status: 'correct', statusLabel: 'A corrigir', waitingFor: null }));
    expect(await screen.findByText('Envelope em correção')).toBeTruthy();
    expect(screen.getByText(/ninguém assina até ela ser enviada por lá/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Continuar a correção' })).toBeNull();
  });
});

describe('ODSign › Configurar envelope', () => {
  it('abre com documentos, destinatários e vínculos expandidos; mensagem e campos recolhidos até um erro pedir o assunto', async () => {
    vi.spyOn(api, 'get').mockImplementation(async () => connection() as never);
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    const send = (await screen.findAllByRole('button', { name: 'Enviar para assinatura' }))[0];
    const sections = [
      'Adicionar documentos',
      'Adicionar destinatários',
      'Vincular no Orvya',
      'Adicionar mensagem',
      'Campos no documento',
    ];
    expect(
      screen
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent)
        .filter((t) => sections.includes(t ?? '')),
    ).toEqual(sections);
    // O gatilho de cada seção fica dentro do título (`h2 > button`), como no accordion do cadastro de contato.
    const expanded = (name: string) =>
      within(screen.getByRole('heading', { level: 2, name }))
        .getByRole('button')
        .getAttribute('aria-expanded');
    expect(sections.map(expanded)).toEqual(['true', 'true', 'true', 'false', 'false']);
    expect(screen.queryByRole('textbox', { name: /Assunto/ })).toBeNull();

    fireEvent.click(send);
    expect(await screen.findByText('Informe o assunto.')).toBeTruthy();
    expect(expanded('Adicionar mensagem')).toBe('true');
    expect(screen.getByRole('textbox', { name: /Assunto/ })).toBeTruthy();
    expect(expanded('Campos no documento')).toBe('false');
  });

  it('escolhe vários documentos do Orvya de uma vez, sem os formatos que o ODSign não aceita', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === '/documents') {
        return {
          items: [
            {
              id: 'd1',
              description: 'Contrato social',
              fileName: 'contrato.pdf',
              sizeBytes: 1000,
              kind: 'FILE',
            },
            {
              id: 'd2',
              description: 'Procuração',
              fileName: 'procuracao.docx',
              sizeBytes: 2000,
              kind: 'FILE',
            },
            {
              id: 'd3',
              description: 'Planilha de custas',
              fileName: 'custas.xlsx',
              sizeBytes: 300,
              kind: 'FILE',
            },
          ],
        } as never;
      }
      throw new Error(path);
    });
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Escolher dos documentos do Orvya' }));
    const dialog = await screen.findByRole('dialog', { name: 'Documentos do Orvya' });
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'Selecionar Contrato social' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Selecionar Procuração' }));
    expect(
      (within(dialog).getByRole('checkbox', { name: 'Selecionar Planilha de custas' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar selecionados (2)' }));
    const list = await screen.findByRole('list', { name: 'Documentos do envelope' });
    expect(within(list).getByText('contrato.pdf')).toBeTruthy();
    expect(within(list).getByText('procuracao.docx')).toBeTruthy();
  });

  it('confere as pendências como o ODSign e envia o multipart com o payload e os arquivos', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      throw new Error(path);
    });
    const upload = vi.spyOn(api, 'upload').mockResolvedValue({ id: 'novo' } as never);
    const router = renderAt('/app/odsign/new', [
      { path: '/app/odsign/new', element: <EnvelopeComposePage /> },
    ]);
    const send = (await screen.findAllByRole('button', { name: 'Enviar para assinatura' }))[0];
    fireEvent.click(send);
    expect(await screen.findByText('Adicione pelo menos um documento.')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();

    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    fireEvent.change(input, {
      target: { files: [new File(['%PDF-1.7'], 'contrato.pdf', { type: 'application/pdf' })] },
    });
    await screen.findByText('contrato.pdf');
    expect((screen.getByRole('textbox', { name: /Assunto/ }) as HTMLInputElement).value).toBe(
      'Assine: contrato.pdf',
    );
    fireEvent.change(screen.getByRole('textbox', { name: /Nome/ }), { target: { value: 'Maria Souza' } });
    // O envelope começa em WhatsApp com documento pessoal: aqui o cenário é o convite por e-mail com o código por SMS.
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de envio' }), {
      target: { value: 'email' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), {
      target: { value: 'maria@exemplo.com.br' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Documento pessoal' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Código por SMS' }));
    fireEvent.click(send);
    expect(await screen.findByText('Informe o celular que recebe o código.')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox', { name: /Celular que recebe o código por SMS/ }), {
      target: { value: '11987654321' },
    });
    fireEvent.click(send);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    const [path, form] = upload.mock.calls[0] as [string, FormData];
    expect(path).toBe('/odsign/envelopes');
    const payload = JSON.parse(String(form.get('payload')));
    expect(payload).toMatchObject({
      subject: 'Assine: contrato.pdf',
      send: true,
      signingOrder: false,
      documents: ['upload:0'],
      recipients: [
        {
          name: 'Maria Souza',
          email: 'maria@exemplo.com.br',
          type: 'signer',
          channel: 'email',
          phone: '11987654321',
          authMethods: ['sms'],
          requireTaxId: true,
        },
      ],
    });
    expect((form.get('files') as File).name).toBe('contrato.pdf');
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/odsign/envelopes/novo'));
  });

  it('com WhatsApp ou SMS, envia sem e-mail; com envio por e-mail, o e-mail continua obrigatório', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      throw new Error(path);
    });
    const upload = vi.spyOn(api, 'upload').mockResolvedValue({ id: 'novo' } as never);
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    const send = (await screen.findAllByRole('button', { name: 'Enviar para assinatura' }))[0];
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    fireEvent.change(input, {
      target: { files: [new File(['%PDF-1.7'], 'contrato.pdf', { type: 'application/pdf' })] },
    });
    await screen.findByText('contrato.pdf');
    fireEvent.change(screen.getByRole('textbox', { name: /Nome/ }), { target: { value: 'Maria Souza' } });
    // Com o convite por e-mail, o e-mail continua obrigatório.
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de envio' }), {
      target: { value: 'email' },
    });
    fireEvent.click(send);
    expect(await screen.findByText('Informe um e-mail válido.')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de envio' }), {
      target: { value: 'whatsapp' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Celular com DDD' }), {
      target: { value: '11987654321' },
    });
    // Se informado, o e-mail ainda precisa ser válido.
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), { target: { value: 'maria' } });
    fireEvent.click(send);
    expect(await screen.findByText('Informe um e-mail válido.')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), { target: { value: '' } });
    fireEvent.click(send);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(String((upload.mock.calls[0] as [string, FormData])[1].get('payload')));
    expect(payload.recipients).toMatchObject([
      { name: 'Maria Souza', email: null, channel: 'whatsapp', phone: '11987654321' },
    ]);
  });

  it('código por e-mail só aparece com a forma de envio E-mail; com WhatsApp, o e-mail fica opcional', async () => {
    vi.spyOn(api, 'get').mockImplementation(async () => connection() as never);
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    const channel = await screen.findByRole('combobox', { name: 'Forma de envio' });
    // O envelope começa em WhatsApp: o código por e-mail exige o convite por e-mail e não entra na lista.
    expect(screen.queryByRole('checkbox', { name: 'Código por e-mail' })).toBeNull();
    fireEvent.change(channel, { target: { value: 'email' } });
    const byEmail = screen.getByRole('checkbox', { name: 'Código por e-mail' });
    fireEvent.click(byEmail);
    expect(byEmail.getAttribute('data-state')).toBe('checked');
    // Ao voltar para o WhatsApp, a forma sai da lista e deixa de estar escolhida.
    fireEvent.change(channel, { target: { value: 'whatsapp' } });
    expect(screen.queryByRole('checkbox', { name: 'Código por e-mail' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Celular com DDD' })).toBeTruthy();
    expect(screen.getByText('Opcional com envio por WhatsApp ou SMS.')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'E-mail' }).getAttribute('aria-required')).toBeNull();
    // As demais formas continuam à escolha, em Autenticação padrão e Autenticação avançada.
    for (const label of [
      'Link pessoal',
      'Assinatura na tela',
      'Código por SMS',
      'Código pelo WhatsApp',
      'Documento pessoal',
      'Selfie com documento',
    ]) {
      expect(screen.getByRole('checkbox', { name: label }), label).toBeTruthy();
    }
    for (const title of ['Autenticação padrão', 'Autenticação avançada'])
      expect(screen.getByText(title)).toBeTruthy();
  });
});

describe('ODSign › Plano no Configurar envelope', () => {
  it('mostra o uso do mês e marca as formas fora do plano do ODSign, com o motivo e o link para o plano', async () => {
    const starter = plan({
      name: 'Starter',
      envelopes: { used: 3, limit: 5, remaining: 2 },
      channels: [
        avail('email', 'E-mail'),
        avail('whatsapp', 'WhatsApp', 'O plano Starter não inclui envios por WhatsApp.'),
        avail('sms', 'SMS', 'O plano Starter não inclui envios por SMS.'),
      ],
      authMethods: [
        avail('link', 'Link pessoal'),
        avail('signature', 'Assinatura manuscrita'),
        avail('email', 'Token por e-mail'),
        avail('sms', 'Token por SMS', 'O plano Starter não inclui envios por SMS.'),
        avail('whatsapp', 'Token pelo WhatsApp', 'O plano Starter não inclui envios por WhatsApp.'),
        avail('document', 'Documento pessoal'),
        avail('selfie', 'Selfie com documento', 'A selfie com documento não está no plano Starter.'),
      ],
      features: { signer_attachments: false },
    });
    vi.spyOn(api, 'get').mockImplementation(async () => connection({ plan: starter }) as never);
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    expect(await screen.findByText('Plano Starter do ODSign: 3 de 5 envelopes no mês.')).toBeTruthy();
    const option = (select: string, name: string) =>
      within(screen.getByRole('combobox', { name: select })).getByRole<HTMLOptionElement>('option', { name });
    const outside = (label: string) => `${label} (indisponível no plano Starter do ODSign)`;
    // A forma de envio escolhida fica com o nome simples (o select fechado mostra o rótulo inteiro); o motivo vem
    // embaixo. O envelope começa em WhatsApp, então o cenário do plano se vê a partir do convite por e-mail.
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de envio' }), {
      target: { value: 'email' },
    });
    for (const label of ['WhatsApp', 'SMS'])
      expect(option('Forma de envio', outside(label)).disabled, label).toBe(true);
    expect(option('Forma de envio', 'E-mail').disabled).toBe(false);
    // As formas de autenticação fora do plano não entram na lista de caixas; as do plano continuam à escolha.
    for (const label of ['Código por SMS', 'Código pelo WhatsApp', 'Selfie com documento'])
      expect(screen.queryByRole('checkbox', { name: label }), label).toBeNull();
    for (const label of ['Link pessoal', 'Assinatura na tela', 'Código por e-mail', 'Documento pessoal'])
      expect(screen.getByRole('checkbox', { name: label }), label).toBeTruthy();
    // Documentos pedidos dependem da funcionalidade no plano; as opções do destinatário ficam sempre à vista.
    expect(
      await screen.findByText(/Pedir documentos a quem assina faz parte do plano acima do Starter do ODSign\./),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Solicitar documentos em arquivo' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Ver o plano' }).getAttribute('href')).toBe(
      'https://app.odsign.test/settings/plan',
    );
    cleanup();
    // Quem não administra a integração vê o uso e os motivos, sem os links para o plano no app do ODSign.
    vi.spyOn(api, 'get').mockImplementation(
      async () => connection({ plan: starter, canManage: false }) as never,
    );
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    expect(await screen.findByText('Plano Starter do ODSign: 3 de 5 envelopes no mês.')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de envio' }), {
      target: { value: 'email' },
    });
    expect(option('Forma de envio', outside('WhatsApp')).disabled).toBe(true);
    expect(screen.queryByRole('link', { name: /Ver o plano/ })).toBeNull();
  });

  it('sem envelopes restantes no mês, avisa que o ODSign recusa novos envios; sem conexão ativa, o formulário não abre', async () => {
    vi.spyOn(api, 'get').mockImplementation(
      async () =>
        connection({
          plan: plan({ name: 'Starter', envelopes: { used: 5, limit: 5, remaining: 0 } }),
        }) as never,
    );
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    expect(
      await screen.findByText('O limite de envelopes do mês do plano Starter do ODSign foi atingido'),
    ).toBeTruthy();
    expect(screen.getByText(/O rascunho continua disponível/)).toBeTruthy();
    cleanup();
    vi.spyOn(api, 'get').mockImplementation(
      async () =>
        connection({
          connected: false,
          status: 'RECONNECT_REQUIRED',
          statusLabel: 'Reconexão necessária',
        }) as never,
    );
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    expect(await screen.findByText('Reconecte o ODSign')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enviar para assinatura' })).toBeNull();
  });

  it('aceita só os arquivos do plano: sem a conversão no ODSign, DOCX fica de fora no envio e nos documentos do Orvya', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') {
        const starter = plan({ name: 'Starter', features: { docx_conversion: false } });
        return connection({
          plan: {
            ...starter,
            capabilities: {
              ...starter.capabilities,
              file_types: ['pdf', 'jpg', 'jpeg', 'png'],
              max_files: 10,
              max_file_mb: 25,
            },
          },
        }) as never;
      }
      if (path === '/documents')
        return {
          items: [
            {
              id: 'd2',
              description: 'Procuração',
              fileName: 'procuracao.docx',
              sizeBytes: 2000,
              kind: 'FILE',
            },
          ],
        } as never;
      throw new Error(path);
    });
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    // A linha com os tipos e os limites saiu da tela em afd8f35; o que o plano aceita segue conferido pelo `accept`
    // do campo de arquivo e pela recusa explicada, abaixo.
    await screen.findByRole('button', { name: 'Escolher dos documentos do Orvya' });
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    expect(input.accept).toBe('.pdf,.jpg,.jpeg,.png');
    fireEvent.change(input, { target: { files: [new File(['PK'], 'contrato.docx')] } });
    expect(
      await screen.findByText(
        'contrato.docx: o plano Starter do ODSign não aceita DOCX. Envie PDF, imagens (JPG ou PNG).',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Documentos do envelope' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Escolher dos documentos do Orvya' }));
    const dialog = await screen.findByRole('dialog', { name: 'Documentos do Orvya' });
    expect(
      (await within(dialog).findByRole<HTMLButtonElement>('checkbox', { name: 'Selecionar Procuração' }))
        .disabled,
    ).toBe(true);
    expect(within(dialog).getByText(/formato fora do plano do ODSign/)).toBeTruthy();
  });
});

describe('ODSign › Conectar com ODSign', () => {
  it('abre a janela no próprio clique, leva ao ODSign e conclui pelo aviso da página de retorno', async () => {
    const popup = fakePopup();
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    let attempt: OdsignAttempt = {
      id: 'a1',
      status: 'PENDING',
      mode: 'CONNECT',
      code: null,
      message: null,
      result: null,
    };
    const get = vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return disconnected() as never;
      if (path === '/odsign/oauth/attempts/a1') return attempt as never;
      throw new Error(path);
    });
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ attemptId: 'a1', authorizeUrl: AUTHORIZE_URL } as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Conectar com ODSign' }));
    // A janela abre em branco no clique, antes da resposta do Orvya, para o navegador não bloquear.
    expect(open).toHaveBeenCalledWith(
      '',
      'odsign-connect',
      expect.stringContaining('popup,width=520,height=720'),
    );
    expect(post).toHaveBeenCalledWith('/odsign/oauth/start', { mode: 'connect' });
    await waitFor(() => expect(popup.location.href).toBe(AUTHORIZE_URL));
    const waiting = await screen.findByRole('dialog', { name: 'Conclua a conexão na janela do ODSign' });
    fireEvent.click(within(waiting).getByRole('button', { name: 'Abrir de novo' }));
    expect(open).toHaveBeenLastCalledWith(AUTHORIZE_URL, 'odsign-connect', expect.any(String));

    // Mensagem de outra origem ou de outra tentativa não conta.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://outro.test',
        data: { type: 'odsign:oauth', attemptId: 'a1' },
      }),
    );
    broadcast({ type: 'odsign:oauth', attemptId: 'outra' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(get.mock.calls.some(([path]) => path === '/odsign/oauth/attempts/a1')).toBe(false);

    attempt = {
      ...attempt,
      status: 'CONNECTED',
      result: {
        accountName: 'Frutuoso e Luconi Advogados',
        planName: 'Corporate',
        userName: 'Vinicius Luconi',
      },
    };
    broadcast({ type: 'odsign:oauth', attemptId: 'a1', result: 'conectado' });
    expect(
      await screen.findByText('ODSign conectado: Frutuoso e Luconi Advogados (plano Corporate)'),
    ).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Conclua a conexão na janela do ODSign' })).toBeNull(),
    );
  });

  it('a mensagem da própria origem também conclui; Criar conta pede o cadastro e Cancelar desiste da tentativa', async () => {
    const popup = fakePopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return disconnected() as never;
      if (path === '/odsign/oauth/attempts/a2')
        return {
          id: 'a2',
          status: 'FAILED',
          mode: 'SIGNUP',
          code: 'access_denied',
          message: 'Você não permitiu o acesso no ODSign.',
          result: null,
        } as never;
      throw new Error(path);
    });
    const post = vi.spyOn(api, 'post').mockImplementation(async (path) => {
      if (path === '/odsign/oauth/start')
        return { attemptId: 'a2', authorizeUrl: `${AUTHORIZE_URL}&screen_hint=signup` } as never;
      if (path === '/odsign/oauth/attempts/a2/cancel')
        return {
          id: 'a2',
          status: 'CANCELED',
          mode: 'SIGNUP',
          code: null,
          message: 'A conexão foi cancelada.',
          result: null,
        } as never;
      throw new Error(String(path));
    });
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Criar conta' }));
    expect(post).toHaveBeenCalledWith('/odsign/oauth/start', { mode: 'signup' });
    await waitFor(() => expect(popup.location.href).toContain('screen_hint=signup'));
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: window.location.origin,
        data: { type: 'odsign:oauth', attemptId: 'a2', result: 'recusado' },
      }),
    );
    expect(await screen.findByText('Você não permitiu o acesso no ODSign.')).toBeTruthy();

    // De novo, agora desistindo pela espera.
    post.mockClear();
    fireEvent.click(await screen.findByRole('button', { name: 'Conectar com ODSign' }));
    const waiting = await screen.findByRole('dialog', { name: 'Conclua a conexão na janela do ODSign' });
    fireEvent.click(within(waiting).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/odsign/oauth/attempts/a2/cancel'));
    expect(await screen.findByText('A conexão foi cancelada.')).toBeTruthy();
  });

  it('volta pela mesma aba com a tentativa; conta ODSign diferente pede confirmação antes de gravar', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === '/odsign/oauth/attempts/a3') {
        return {
          id: 'a3',
          status: 'CONFIRM',
          mode: 'SWITCH',
          code: 'other_account',
          message: null,
          result: {
            accountName: 'Outra Sociedade',
            planName: 'Business',
            userName: 'Vinicius Luconi',
            previousAccountName: 'Frutuoso e Luconi Advogados',
          },
        } as never;
      }
      throw new Error(path);
    });
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      id: 'a3',
      status: 'CONNECTED',
      mode: 'SWITCH',
      code: null,
      message: null,
      result: { accountName: 'Outra Sociedade', planName: 'Business', userName: 'Vinicius Luconi' },
    } as never);
    const router = renderAt('/app/odsign/settings?tentativa=a3', [
      { path: '/app/odsign/settings', element: <OdsignSettingsPage /> },
    ]);
    const dialog = await screen.findByRole('dialog', { name: 'A conta ODSign é outra' });
    expect(within(dialog).getByText('Outra Sociedade')).toBeTruthy();
    expect(within(dialog).getByText('Frutuoso e Luconi Advogados')).toBeTruthy();
    // A tentativa sai do endereço: recarregar a página não repete a volta.
    expect(router.state.location.search).toBe('');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Conectar mesmo assim' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/odsign/oauth/attempts/a3/confirm'));
    expect(await screen.findByText('ODSign conectado: Outra Sociedade (plano Business)')).toBeTruthy();
  });
});

describe('ODSign › Volta da janela', () => {
  it('avisa a tela do Orvya pelo canal e pela mensagem só para a própria origem, tenta fechar e, aberta, leva às configurações', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    const opener = { postMessage: vi.fn() };
    vi.stubGlobal('opener', opener);
    vi.spyOn(api, 'get').mockResolvedValue({} as never);
    const received: unknown[] = [];
    const listener = new FakeChannel('orvya:odsign');
    listener.onmessage = (e) => received.push(e.data);
    const router = renderAt('/app/odsign/conexao?resultado=conectado&tentativa=a1', [
      { path: '/app/odsign/conexao', element: <OdsignConnectReturnPage /> },
      { path: '/app/odsign/settings', element: <p>Configurações do ODSign</p> },
    ]);
    const message = { type: 'odsign:oauth', attemptId: 'a1', result: 'conectado' };
    await waitFor(() => expect(received).toEqual([message]));
    expect(opener.postMessage).toHaveBeenCalledWith(message, window.location.origin);
    expect(close).toHaveBeenCalled();
    expect(await screen.findByRole('heading', { name: 'ODSign conectado' })).toBeTruthy();
    expect(screen.getByText('Você já pode fechar esta janela e voltar ao Orvya.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ir para as configurações do ODSign' }));
    await waitFor(() =>
      expect(`${router.state.location.pathname}${router.state.location.search}`).toBe(
        '/app/odsign/settings?tentativa=a1',
      ),
    );
  });
});

describe('ODSign › Configurações', () => {
  const admin = {
    connectedAs: {
      name: 'Vinicius Luconi',
      email: 'vinicius@frutuoso.test',
      role: 'admin',
      roleLabel: 'Administrador',
    },
    connectedBy: { id: 'u1', name: 'Ana Prado' },
    connectedAt: '2026-11-16T12:00:00.000Z',
    lastCheckedAt: '2026-11-16T12:30:00.000Z',
  };

  it('mostra a conta, quem conectou e o plano do ODSign; Trocar de conta pede o login de novo', async () => {
    vi.spyOn(window, 'open').mockReturnValue(fakePopup() as unknown as Window);
    vi.spyOn(api, 'get').mockImplementation(async () => connection({ ...admin, plan: plan() }) as never);
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ attemptId: 'a4', authorizeUrl: `${AUTHORIZE_URL}&prompt=login` } as never);
    renderAt('/app/odsign/settings', [{ path: '/app/odsign/settings', element: <OdsignSettingsPage /> }]);
    const account = await screen.findByRole('region', { name: 'Conta ODSign' });
    expect(within(account).getByText('Conectada')).toBeTruthy();
    expect(within(account).getByText('Frutuoso e Luconi Advogados')).toBeTruthy();
    expect(within(account).getByText('Vinicius Luconi · Administrador')).toBeTruthy();
    const planCard = screen.getByRole('region', { name: 'Plano no ODSign' });
    expect(within(planCard).getByText('Corporate')).toBeTruthy();
    expect(within(planCard).getByText('12 de 300 no mês')).toBeTruthy();
    expect(within(planCard).getByText('4 no mês · ilimitado')).toBeTruthy();
    expect(within(planCard).getByText('Não incluído no plano')).toBeTruthy();
    // Só o que fica fora do plano, numa linha; as formas incluídas não são listadas.
    expect(within(planCard).getByText('Fora do plano: Envio por SMS · Token por SMS')).toBeTruthy();
    expect(within(planCard).queryByText('Selfie com documento')).toBeNull();
    expect(
      within(planCard).getByRole('link', { name: 'Mudar de plano no ODSign' }).getAttribute('href'),
    ).toBe('https://app.odsign.test/settings/plan');
    fireEvent.click(within(account).getByRole('button', { name: 'Trocar de conta' }));
    expect(post).toHaveBeenCalledWith('/odsign/oauth/start', { mode: 'switch' });
  });

  it('reconexão necessária: o motivo e o botão Conectar com ODSign no lugar de Atualizar e Trocar', async () => {
    vi.spyOn(api, 'get').mockImplementation(
      async () =>
        connection({
          ...admin,
          connected: false,
          status: 'RECONNECT_REQUIRED',
          statusLabel: 'Reconexão necessária',
          reason: 'A conexão antiga por token pessoal foi substituída pelo Conectar com ODSign.',
        }) as never,
    );
    renderAt('/app/odsign/settings', [{ path: '/app/odsign/settings', element: <OdsignSettingsPage /> }]);
    const account = await screen.findByRole('region', { name: 'Conta ODSign' });
    expect(within(account).getByText('Reconecte o ODSign')).toBeTruthy();
    expect(
      within(account).getByText(
        'A conexão antiga por token pessoal foi substituída pelo Conectar com ODSign.',
      ),
    ).toBeTruthy();
    expect(within(account).getByRole('button', { name: 'Conectar com ODSign' })).toBeTruthy();
    for (const name of ['Atualizar dados', 'Trocar de conta'])
      expect(within(account).queryByRole('button', { name }), name).toBeNull();
    expect(within(account).getByRole('button', { name: 'Desconectar' })).toBeTruthy();
  });

  it('desconecta depois de confirmar e avisa quando o ODSign não respondeu; quem não é administrador só vê a situação', async () => {
    vi.spyOn(api, 'get').mockImplementation(async () => connection(admin) as never);
    const del = vi.spyOn(api, 'del').mockResolvedValue(disconnected({ revokedOnOdsign: false }) as never);
    renderAt('/app/odsign/settings', [{ path: '/app/odsign/settings', element: <OdsignSettingsPage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Desconectar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Desconectar o ODSign?' });
    expect(within(dialog).getByText(/a conexão é desfeita também no ODSign/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Desconectar' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/odsign/connection'));
    expect(
      await screen.findByText(
        /O ODSign não respondeu: confira em Configurações › API › Aplicativos conectados/,
      ),
    ).toBeTruthy();
    cleanup();
    vi.spyOn(api, 'get').mockImplementation(async () => connection({ canManage: false }) as never);
    renderAt('/app/odsign/settings', [{ path: '/app/odsign/settings', element: <OdsignSettingsPage /> }]);
    expect(await screen.findByText('Só administradores do escritório configuram a integração')).toBeTruthy();
    expect(screen.getByText('A conta ODSign Frutuoso e Luconi Advogados está conectada.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Desconectar' })).toBeNull();
  });
});
