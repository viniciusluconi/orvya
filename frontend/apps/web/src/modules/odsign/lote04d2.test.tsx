import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import type { EnvelopeDetail, OdsignPlan } from './api';
import EnvelopeComposePage from './EnvelopeComposePage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, feature: () => true, planFeature: () => true, readOnly: false }),
  useMe: () => ({
    user: { id: 'u1', name: 'Ana Prado', email: 'ana@escritorio.com.br', platformRole: 'NONE' },
    tenant: { id: 't1', name: 'Escritório' },
    membership: { profile: 'COORDINATOR', isAdmin: true },
    features: { odsign: true },
  }),
}));

type Recipient = EnvelopeDetail['recipients'][number];
/** Envelope concluído, como a cópia (`?copiar=`) o recebe. */
const envelope = (patch: Partial<EnvelopeDetail> = {}, recipient: Partial<Recipient> = {}) =>
  ({
    id: 'e1',
    subject: 'Contrato',
    message: null,
    status: 'completed',
    signingOrder: false,
    contact: null,
    matter: null,
    fields: [],
    recipients: [
      {
        type: 'signer',
        name: 'Erico Henrique',
        email: 'erico@exemplo.com.br',
        phone: null,
        channel: 'email',
        authMethod: 'link',
        requireTaxId: false,
        whatsappAuth: false,
        smsAuth: false,
        routingOrder: 1,
        contact: null,
        ...recipient,
      },
    ],
    ...patch,
  }) as unknown as EnvelopeDetail;

let answers: Record<string, unknown>;
/** Abre o Configurar envelope; o padrão é a cópia de um envelope concluído, já pronta para enviar. */
const compose = async (
  query = '?copiar=e1',
  routes: Record<string, unknown> = {},
  odsignPlan?: OdsignPlan,
) => {
  answers = {
    '/odsign/connection': { connected: true, status: 'ACTIVE', canManage: true, plan: odsignPlan ?? null },
    '/odsign/envelopes/e1': envelope(),
    ...routes,
  };
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path in answers) return answers[path] as never;
    throw new Error(path);
  });
  const router = createMemoryRouter(
    [
      { path: '/app/odsign/new', element: <EnvelopeComposePage /> },
      { path: '/app/odsign/envelopes/:id', element: <p>Detalhes do envelope</p> },
    ],
    { initialEntries: [`/app/odsign/new${query}`] },
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Escolher dos documentos do Orvya' });
  return router;
};

const addFiles = async (...names: string[]) => {
  fireEvent.change(document.querySelector('input[type=file]')!, {
    target: { files: names.map((n) => new File(['%PDF-1.7'], n, { type: 'application/pdf' })) },
  });
  await waitFor(() => expect(files()).toContain(names[0]));
};
const files = () =>
  Array.from(
    screen.getByRole('list', { name: 'Documentos do envelope' }).children,
    (li) => li.querySelector('.truncate')!.textContent!,
  );
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const send = () => click('Enviar para assinatura');
const uploads = () => vi.spyOn(api, 'upload').mockResolvedValue({ id: 'novo' } as never);
const payload = (upload: ReturnType<typeof uploads>, call = 0) =>
  JSON.parse(String((upload.mock.calls[call] as [string, FormData])[1].get('payload')));
const refused = (fieldErrors: { path: string; message: string }[], more: object = {}) =>
  new ApiError(422, 'ODSIGN_VALIDATION', 'Revise os campos indicados.', { fieldErrors, ...more });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Configurar envelope › campos no documento', () => {
  /** Dois arquivos e um campo de assinatura em cada um. */
  const twoFiles = async () => {
    await compose('?copiar=e1', { '/odsign/envelopes/e1': envelope({ status: 'sent' }) });
    await addFiles('contrato.pdf', 'procuracao.pdf');
    click('Campos no documento');
    click('Adicionar campo');
    click('Adicionar campo');
    const select = screen.getAllByRole<HTMLSelectElement>('combobox', { name: 'Documento' })[1];
    fireEvent.change(select, {
      target: { value: Array.from(select.options).find((o) => o.text === 'procuracao.pdf')!.value },
    });
  };
  const chosen = () =>
    screen
      .getAllByRole<HTMLSelectElement>('combobox', { name: 'Documento' })
      .map((s) => s.selectedOptions[0].text);

  it('trocar a ordem dos arquivos não leva o campo para outro arquivo', async () => {
    const upload = uploads();
    await twoFiles();
    expect(chosen()).toEqual(['contrato.pdf', 'procuracao.pdf']);
    click('Mover procuracao.pdf para cima');
    expect(files()).toEqual(['procuracao.pdf', 'contrato.pdf']);
    expect(chosen()).toEqual(['contrato.pdf', 'procuracao.pdf']);
    const order = files();
    send();
    await waitFor(() => expect(upload).toHaveBeenCalled());
    const { fields, documents } = payload(upload);
    expect(fields.map((f: { documentIndex: number }) => order[f.documentIndex])).toEqual([
      'contrato.pdf',
      'procuracao.pdf',
    ]);
    expect(documents).toHaveLength(2);
    expect(fields[0]).not.toHaveProperty('documentKey');
  });

  it('o campo do arquivo removido fica marcado e segura o envio, sem passar para o que sobrou', async () => {
    const upload = uploads();
    await twoFiles();
    click('Remover contrato.pdf');
    expect(chosen()).toEqual(['Escolha o documento', 'procuracao.pdf']);
    expect(
      screen.getByText('O arquivo deste campo saiu do envelope. Escolha outro ou remova o campo.'),
    ).toBeTruthy();
    send();
    await screen.findByText('Revise os campos indicados');
    expect(upload).not.toHaveBeenCalled();
    const [lost] = screen.getAllByRole<HTMLSelectElement>('combobox', { name: 'Documento' });
    expect(lost.getAttribute('aria-invalid')).toBe('true');

    // O arquivo que entra no lugar também não herda o campo sozinho.
    await addFiles('contrato-v2.pdf');
    expect(chosen()).toEqual(['Escolha o documento', 'procuracao.pdf']);
    fireEvent.change(lost, { target: { value: lost.options[2].value } });
    expect(chosen()).toEqual(['contrato-v2.pdf', 'procuracao.pdf']);
    expect(lost.getAttribute('aria-invalid')).toBeNull();
    send();
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(payload(upload).fields).toMatchObject([{ documentIndex: 1 }, { documentIndex: 0 }]);
  });

  it('o campo posto antes do arquivo fica com o primeiro que entrar', async () => {
    const upload = uploads();
    await compose('?copiar=e1', { '/odsign/envelopes/e1': envelope({ status: 'sent' }) });
    click('Campos no documento');
    click('Adicionar campo');
    await addFiles('contrato.pdf');
    await addFiles('procuracao.pdf');
    click('Mover contrato.pdf para baixo');
    expect(chosen()).toEqual(['contrato.pdf']);
    send();
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(payload(upload).fields).toMatchObject([{ documentIndex: 1 }]);
  });

  it('o erro de um arquivo ou destinatário sai junto com ele, sem passar para o seguinte', async () => {
    vi.spyOn(api, 'upload').mockRejectedValue(
      refused([
        { path: 'documents.0', message: 'Arquivo ilegível.' },
        { path: 'recipients.0.email', message: 'E-mail recusado.' },
      ]),
    );
    await compose('?copiar=e1', { '/odsign/envelopes/e1': envelope({ status: 'sent' }) });
    await addFiles('contrato.pdf', 'procuracao.pdf');
    click('Incluir-me');
    send();
    await screen.findByText('Arquivo ilegível.');
    expect(screen.getByText('E-mail recusado.')).toBeTruthy();
    click('Remover contrato.pdf');
    expect(screen.queryByText('Arquivo ilegível.')).toBeNull();
    click('Remover destinatário 1');
    expect(screen.queryByText('E-mail recusado.')).toBeNull();
  });
});

describe('Configurar envelope › cópia', () => {
  const fields = [{ id: 1, type: 'signature', page: 2, x: 100, y: 200 }];
  const fieldsSection = () => screen.getByRole('button', { name: 'Campos no documento' });

  it('avisa que os campos posicionados não vieram, abre a seção e diz quem assinava só pelo campo', async () => {
    await compose('?copiar=e1', {
      '/odsign/envelopes/e1': envelope({ fields }, { authMethod: null, authMethods: null }),
    });
    const notice = screen.getByText(/Cópia de “Contrato”/).closest('[data-slot=alert]')!;
    expect(notice.textContent).toContain(
      'A posição dos campos no documento não vem na cópia: posicione-os de novo em Campos no documento, ou as assinaturas vão para o fim.',
    );
    expect(notice.textContent).toContain(
      'Erico Henrique assinava só pelo campo e ficou com Documento pessoal: confira a forma de autenticação.',
    );
    expect(fieldsSection().getAttribute('aria-expanded')).toBe('true');
  });

  it('sem campos no original, a cópia não avisa nem abre a seção', async () => {
    await compose();
    expect(screen.queryByText(/posição dos campos|assinava só pelo campo/)).toBeNull();
    expect(fieldsSection().getAttribute('aria-expanded')).toBe('false');
  });
});
