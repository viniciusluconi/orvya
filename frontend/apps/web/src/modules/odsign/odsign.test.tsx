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
import { VOID_REASONS } from './labels';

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
      envelope({ id: 'e5', subject: 'Assine: Minuta.pdf', status: 'created', statusLabel: 'Rascunho', waitingFor: null }),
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
    // Fora de curso, o estado é um selo no tom do status, com o ícone preenchido (Concluído em verde, Rascunho em cinza).
    for (const [label, tone, symbol] of [['Concluído', 'success', 'check_circle'], ['Anulado', 'neutral', 'block'], ['Rascunho', 'neutral', 'edit_document']]) {
      const badge = within(table).getByText(label).closest<HTMLElement>('[data-slot="badge"]');
      expect(badge?.dataset.tone, label).toBe(tone);
      expect(badge?.querySelector(`[data-symbol="${symbol}"]`)?.getAttribute('data-filled'), label).toBe('true');
    }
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

  it('seleciona envelopes para ações em lote: só as que se aplicam ficam ativas e Anular pede um motivo para todos', async () => {
    const rows = [
      envelope({ id: 'e1', subject: 'Assine: Contrato A.pdf' }),
      envelope({ id: 'e2', subject: 'Assine: Contrato B.pdf', waitingFor: 'Maria Souza' }),
      envelope({ id: 'e3', subject: 'Assine: Minuta.pdf', status: 'created', statusLabel: 'Rascunho', waitingFor: null }),
    ];
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      if (path === '/odsign/envelopes/counts') return { all: 3, action: 0, drafts: 1, progress: 2, completed: 0, expiring: 0, closed: 0 } as never;
      if (path === '/odsign/envelopes') return { items: rows, nextCursor: null, total: rows.length } as never;
      throw new Error(path);
    });
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    // Atualizar e Exportar CSV só com ícone, como a engrenagem: o nome fica na dica e no leitor de tela.
    for (const name of ['Atualizar', 'Exportar CSV', 'Configurações do ODSign']) expect((await screen.findByRole('button', { name })).textContent).toBe('');

    const table = await screen.findByRole('table', { name: 'Todos os envelopes' });
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Selecionar Assine: Contrato A.pdf' }));
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Selecionar Assine: Contrato B.pdf' }));
    const bar = await screen.findByRole('region', { name: 'Ações em lote' });
    expect(within(bar).getByText('2 selecionado(s)')).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Ações' }));
    const item = async (name: string) => screen.findByRole('menuitem', { name });
    expect((await item('Reenviar convites')).getAttribute('aria-disabled')).not.toBe('true');
    expect((await item('Enviar rascunhos')).getAttribute('aria-disabled')).toBe('true');
    expect((await item('Baixar documentos assinados')).getAttribute('aria-disabled')).toBe('true');
    // Excluir em lote deixa de fora os envelopes em curso (anule antes), como o Eliminar em lote do ODSign.
    expect((await item('Excluir envelopes')).getAttribute('aria-disabled')).toBe('true');
    expect((await item('Restaurar envelopes')).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(await item('Anular envelopes'));

    const dialog = await screen.findByRole('dialog', { name: 'Anular 2 envelopes' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Anular' }));
    await waitFor(() => expect(post.mock.calls.filter(([path]) => String(path).endsWith('/void'))).toHaveLength(2));
    expect(post).toHaveBeenCalledWith('/odsign/envelopes/e1/void', { reason: VOID_REASONS[0] });
    expect(post).toHaveBeenCalledWith('/odsign/envelopes/e2/void', { reason: VOID_REASONS[0] });
  });
});

describe('ODSign › Excluir e restaurar', () => {
  const listApi = (rows: EnvelopeItem[]) => vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/odsign/connection') return connection() as never;
    if (path === '/odsign/envelopes/counts') return { all: rows.length, action: 0, drafts: 1, progress: 1, completed: 0, expiring: 0, closed: 0, deleted: 0 } as never;
    if (path === '/odsign/envelopes') return { items: rows, nextCursor: null, total: rows.length } as never;
    throw new Error(path);
  });

  it('rascunho sai com Excluir, depois de confirmar, e volta pelo Desfazer do aviso', async () => {
    listApi([envelope({ id: 'e2', subject: 'Assine: Minuta.pdf', status: 'created', statusLabel: 'Rascunho', waitingFor: null })]);
    const del = vi.spyOn(api, 'del').mockResolvedValue({ ok: true, voided: false, notice: null } as never);
    const post = vi.spyOn(api, 'post').mockResolvedValue(envelope({ id: 'e2', status: 'created' }) as never);
    renderAt('/app/odsign', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    const table = await screen.findByRole('table', { name: 'Todos os envelopes' });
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
    const table = await screen.findByRole('table', { name: 'Todos os envelopes' });
    fireEvent.click(await within(table).findByRole('button', { name: 'Mais ações de Assine: Contrato.pdf' }));
    expect(await screen.findByRole('menuitem', { name: 'Anular' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Excluir' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Anular e excluir' }));
    const dialog = await screen.findByRole('dialog', { name: 'Anular e excluir envelope' });
    expect(within(dialog).getByText(/para sair do Orvya, ele é anulado antes no ODSign/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('radio', { name: VOID_REASONS[1] }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Anular e excluir' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/odsign/envelopes/e1', { reason: VOID_REASONS[1] }));
    expect(await screen.findByText('Envelope anulado e excluído do Orvya.')).toBeTruthy();
  });

  it('na pasta Excluídos, a data é a da exclusão e o envelope volta com Restaurar, no botão e no menu', async () => {
    const get = listApi([envelope({
      id: 'e9', subject: 'Assine: Antigo.pdf', status: 'voided', statusLabel: 'Anulado', waitingFor: null,
      deletedAt: '2026-11-14T10:00:00.000Z', deletedBy: { id: 'u1', name: 'Ana Prado' },
    })]);
    const post = vi.spyOn(api, 'post').mockResolvedValue(envelope({ id: 'e9', status: 'voided' }) as never);
    renderAt('/app/odsign?pasta=deleted', [{ path: '/app/odsign', element: <EnvelopesPage /> }]);
    const table = await screen.findByRole('table', { name: 'Excluídos' });
    expect(get.mock.calls.some(([path, query]) => path === '/odsign/envelopes' && (query as Record<string, unknown>)?.folder === 'deleted')).toBe(true);
    expect(await within(table).findByText('Excluído por Ana Prado')).toBeTruthy();
    expect(within(table).getByText('Excluído em')).toBeTruthy();
    expect(within(table).queryByRole('button', { name: 'Copiar' })).toBeNull();
    fireEvent.click(within(table).getByRole('button', { name: 'Mais ações de Assine: Antigo.pdf' }));
    for (const name of ['Excluir', 'Copiar', 'Vincular contato ou processo']) expect(screen.queryByRole('menuitem', { name })).toBeNull();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Restaurar' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/odsign/envelopes/e9/restore'));
    fireEvent.click(within(table).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  });
});

describe('ODSign › Configurar envelope', () => {
  it('abre com documentos, destinatários e vínculos expandidos; mensagem e campos recolhidos até um erro pedir o assunto', async () => {
    vi.spyOn(api, 'get').mockImplementation(async () => connection() as never);
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    const send = (await screen.findAllByRole('button', { name: 'Enviar para assinatura' }))[0];
    const sections = ['Adicionar documentos', 'Adicionar destinatários', 'Vincular no Orvya', 'Adicionar mensagem', 'Campos no documento'];
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent).filter((t) => sections.includes(t ?? ''))).toEqual(sections);
    // O gatilho de cada seção fica dentro do título (`h2 > button`), como no accordion do cadastro de contato.
    const expanded = (name: string) => within(screen.getByRole('heading', { level: 2, name })).getByRole('button').getAttribute('aria-expanded');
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
        return { items: [
          { id: 'd1', description: 'Contrato social', fileName: 'contrato.pdf', sizeBytes: 1000, kind: 'FILE' },
          { id: 'd2', description: 'Procuração', fileName: 'procuracao.docx', sizeBytes: 2000, kind: 'FILE' },
          { id: 'd3', description: 'Planilha de custas', fileName: 'custas.xlsx', sizeBytes: 300, kind: 'FILE' },
        ] } as never;
      }
      throw new Error(path);
    });
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Escolher dos documentos do Orvya' }));
    const dialog = await screen.findByRole('dialog', { name: 'Documentos do Orvya' });
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'Selecionar Contrato social' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Selecionar Procuração' }));
    expect((within(dialog).getByRole('checkbox', { name: 'Selecionar Planilha de custas' }) as HTMLButtonElement).disabled).toBe(true);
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

  it('com WhatsApp ou SMS, envia sem e-mail; com envio por e-mail, o e-mail continua obrigatório', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/odsign/connection') return connection() as never;
      throw new Error(path);
    });
    const upload = vi.spyOn(api, 'upload').mockResolvedValue({ id: 'novo' } as never);
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    const send = (await screen.findAllByRole('button', { name: 'Enviar para assinatura' }))[0];
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    fireEvent.change(input, { target: { files: [new File(['%PDF-1.7'], 'contrato.pdf', { type: 'application/pdf' })] } });
    await screen.findByText('contrato.pdf');
    fireEvent.change(screen.getByRole('textbox', { name: /Nome/ }), { target: { value: 'Maria Souza' } });
    fireEvent.click(send);
    expect(await screen.findByText('Informe um e-mail válido.')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de envio' }), { target: { value: 'whatsapp' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Celular com DDD' }), { target: { value: '11987654321' } });
    // Se informado, o e-mail ainda precisa ser válido.
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), { target: { value: 'maria' } });
    fireEvent.click(send);
    expect(await screen.findByText('Informe um e-mail válido.')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), { target: { value: '' } });
    fireEvent.click(send);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(String((upload.mock.calls[0] as [string, FormData])[1].get('payload')));
    expect(payload.recipients).toMatchObject([{ name: 'Maria Souza', email: null, channel: 'whatsapp', phone: '11987654321' }]);
  });

  it('token por e-mail só aparece com a forma de envio E-mail; com WhatsApp, o e-mail fica opcional', async () => {
    vi.spyOn(api, 'get').mockImplementation(async () => connection() as never);
    renderAt('/app/odsign/new', [{ path: '/app/odsign/new', element: <EnvelopeComposePage /> }]);
    const channel = await screen.findByRole('combobox', { name: 'Forma de envio' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de autenticação' }), { target: { value: 'email' } });
    fireEvent.change(channel, { target: { value: 'whatsapp' } });
    const method = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Forma de autenticação' });
    expect(method.value).toBe('signature');
    expect(screen.getByRole<HTMLOptionElement>('option', { name: 'Token por e-mail (só com envio por e-mail)' }).disabled).toBe(true);
    expect(screen.getByRole('textbox', { name: 'Celular com DDD' })).toBeTruthy();
    expect(screen.getByText('Opcional com envio por WhatsApp ou SMS.')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'E-mail' }).getAttribute('aria-required')).toBeNull();
    for (const label of ['Link pessoal', 'Assinatura manuscrita', 'Token por SMS', 'Token pelo WhatsApp', 'Documento pessoal', 'Selfie com documento']) {
      expect(screen.getByRole('option', { name: label })).toBeTruthy();
    }
  });
});
