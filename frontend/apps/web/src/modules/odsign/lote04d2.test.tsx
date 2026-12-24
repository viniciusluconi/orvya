import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

const change = (role: 'combobox' | 'spinbutton' | 'textbox', name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByRole(role, { name }), { target: { value } });

describe('Configurar envelope › erros que seguram o envio', () => {
  const dialog = () => screen.getByRole('dialog', { name: 'Solicitar documentos em arquivo' });
  const inDialog = (name: string | RegExp) => fireEvent.click(within(dialog()).getByRole('button', { name }));
  const card = () => screen.getByRole('region', { name: /Destinatário 1/ });

  it('documento pedido sem nome: a janela não conclui, e o cartão e o resumo mostram o erro', async () => {
    const upload = uploads();
    await compose();
    click('Solicitar documentos em arquivo');
    inDialog('Pedir um documento');
    inDialog('Concluir');
    expect(within(dialog()).getByText('Informe o nome do documento.')).toBeTruthy();

    // Fechada pelo X, a janela deixa o pedido incompleto: o cartão diz qual é, e o envio aponta para ele.
    inDialog('Fechar');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(card()).getByText('Documento sem nome')).toBeTruthy();
    send();
    expect(await within(card()).findByText('Informe o nome do documento.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Solicitar documentos em arquivo' })).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();

    click('Solicitar documentos em arquivo');
    fireEvent.change(within(dialog()).getByRole('textbox', { name: /Nome do documento/ }), {
      target: { value: 'RG' },
    });
    inDialog('Concluir');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(card()).queryByRole('alert')).toBeNull();
    send();
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(payload(upload).recipients[0].attachmentRequests).toMatchObject([{ name: 'RG' }]);
  });

  it('documentos pedidos com o mesmo nome também seguram a janela e aparecem no cartão', async () => {
    const attachmentRequests = [
      { name: 'CPF', help: null, required: true },
      { name: 'cpf ', help: null, required: true },
    ];
    await compose('?copiar=e1', { '/odsign/envelopes/e1': envelope({}, { attachmentRequests }) });
    send();
    const message = 'Cada documento pedido precisa de um nome diferente.';
    expect(await within(card()).findByText(message)).toBeTruthy();
    click('Solicitar documentos em arquivo');
    inDialog('Concluir');
    expect(within(dialog()).getByText(message)).toBeTruthy();
  });

  it('a recusa do servidor num documento pedido aparece no cartão', async () => {
    vi.spyOn(api, 'upload').mockRejectedValue(
      refused([{ path: 'recipients.0.attachmentRequests.0.help', message: 'Instrução recusada.' }]),
    );
    const attachmentRequests = [{ name: 'CPF', help: 'x', required: true }];
    await compose('?copiar=e1', { '/odsign/envelopes/e1': envelope({}, { attachmentRequests }) });
    send();
    expect(await within(card()).findByText('Instrução recusada.')).toBeTruthy();
    click('Solicitar documentos em arquivo');
    expect(within(dialog()).getByText('Instrução recusada.')).toBeTruthy();
  });

  it('Largura e Altura abaixo do mínimo são conferidas antes do envio, no próprio campo', async () => {
    const upload = uploads();
    await compose();
    click('Campos no documento');
    click('Adicionar campo');
    change('spinbutton', 'Largura', '5');
    change('spinbutton', 'Altura', '7');
    send();
    expect(await screen.findAllByText('Mínimo de 8 pontos.')).toHaveLength(2);
    expect(screen.getByRole('spinbutton', { name: 'Largura' }).getAttribute('aria-invalid')).toBe('true');
    expect(upload).not.toHaveBeenCalled();
  });

  it('a recusa do servidor em Tipo, nos contatos escolhidos e num caminho sem campo próprio aparece', async () => {
    vi.spyOn(api, 'upload').mockRejectedValue(
      refused([
        { path: 'fields.0.type', message: 'Escolha o tipo do campo.' },
        { path: 'recipients', message: 'Um dos contatos escolhidos não foi encontrado.' },
        { path: 'recipients.0.type', message: 'Função fora do plano.' },
      ]),
    );
    await compose();
    click('Campos no documento');
    click('Adicionar campo');
    send();
    expect(await screen.findByText('Escolha o tipo do campo.')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Tipo' }).getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Um dos contatos escolhidos não foi encontrado.')).toBeTruthy();
    expect(screen.getByText('Função fora do plano.')).toBeTruthy();
    // Trocado o destinatário, o aviso dos contatos sai.
    fireEvent.change(within(card()).getByRole('textbox', { name: /Nome/ }), { target: { value: 'Outra' } });
    expect(screen.queryByText('Um dos contatos escolhidos não foi encontrado.')).toBeNull();
  });
});

describe('Configurar envelope › contato da ficha', () => {
  const phone = async (phones: object[]) => {
    await compose('?contato=c1', {
      '/contacts/c1': { id: 'c1', name: 'Loja Sol', emails: [], phones },
    });
    return screen.getByRole<HTMLInputElement>('textbox', { name: 'Celular com DDD' }).value;
  };
  const landline = { type: 'PHONE_BUSINESS', number: '1133334444' };

  it('o convite por WhatsApp vai para o celular cadastrado, mesmo com o fixo na primeira linha', async () => {
    expect(await phone([landline, { type: 'MOBILE_PERSONAL', number: '11987654321' }])).toBe(
      '(11) 98765-4321',
    );
  });

  it('sem celular no cadastro, vem o telefone que houver', async () => {
    expect(await phone([landline])).toBe('(11) 3333-4444');
  });
});

describe('Configurar envelope › limite de arquivos', () => {
  it('diz quantos arquivos carregados ficaram de fora', async () => {
    await compose('');
    await addFiles(...Array.from({ length: 9 }, (_, i) => `a${i}.pdf`));
    await addFiles('b1.pdf', 'b2.pdf', 'b3.pdf');
    expect(files()).toHaveLength(10);
    expect(await screen.findByText('Um envelope aceita até 10 documentos: 2 ficaram de fora.')).toBeTruthy();
  });
});

describe('Configurar envelope › PDF que já tem assinatura digital', () => {
  const NOTICE = /já tem assinatura digital, que não vale no documento assinado/;
  // O jsdom não implementa `arrayBuffer` nos arquivos.
  const add = (body: string, name: string) => {
    const file = Object.assign(new File([body], name, { type: 'application/pdf' }), {
      arrayBuffer: async () => new TextEncoder().encode(body).buffer,
    });
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
  };

  it('avisa na linha do arquivo carregado e deixa enviar', async () => {
    const upload = uploads();
    await compose();
    add('%PDF-1.7 << /Type /Sig /ByteRange [0 840 960 240] >>', 'assinado.pdf');
    const notice = await screen.findByText(NOTICE);
    expect(notice.closest('li')!.textContent).toContain('assinado.pdf');
    // O campo ainda por assinar não conta.
    add('%PDF-1.7 << /FT /Sig /T (Assinatura) >>', 'em-branco.pdf');
    await waitFor(() => expect(files()).toContain('em-branco.pdf'));
    expect(screen.getAllByText(NOTICE)).toHaveLength(1);
    send();
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  });

  it('o documento do Orvya é conferido pelo servidor', async () => {
    await compose('?documento=d1', {
      '/documents/d1': { id: 'd1', description: 'Laudo', fileName: 'laudo.pdf', sizeBytes: 900 },
      '/odsign/documents/d1/signature': { digitallySigned: true },
    });
    expect((await screen.findByText(NOTICE)).closest('li')!.textContent).toContain('laudo.pdf');
  });

  it('sem conseguir conferir, segue sem o aviso', async () => {
    await compose('?documento=d1', {
      '/documents/d1': { id: 'd1', description: 'Laudo', fileName: 'laudo.pdf', sizeBytes: 900 },
    });
    expect(files()).toEqual(['laudo.pdf']);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/odsign/documents/d1/signature'));
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});

describe('Configurar envelope › envio recusado', () => {
  it('a pendência aparece, o formulário fica e o envio seguinte cria um envelope só', async () => {
    const del = vi.spyOn(api, 'del');
    const upload = vi
      .spyOn(api, 'upload')
      .mockRejectedValueOnce(
        refused([{ path: 'envelope', message: 'Forma fora do plano.' }], { draftId: null }),
      )
      .mockResolvedValue({ id: 'novo' } as never);
    const router = await compose();
    send();
    expect((await screen.findAllByText('Forma fora do plano.')).length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Enviar para assinatura' }).disabled).toBe(
        false,
      ),
    );
    send();
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/odsign/envelopes/novo'));
    expect(upload).toHaveBeenCalledTimes(2);
    expect(del).not.toHaveBeenCalled();
  });
});

describe('Configurar envelope › cópia com forma que só existe no ODSign', () => {
  it('a Assinatura pelo WhatsApp vira Documento pessoal, com aviso', async () => {
    const upload = uploads();
    await compose('?copiar=e1', {
      '/odsign/envelopes/e1': envelope({}, { authMethod: 'whatsapp_sign' as never, authMethods: [] }),
    });
    expect(screen.getByText(/A Assinatura pelo WhatsApp só existe no ODSign/)).toBeTruthy();
    send();
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(payload(upload).recipients[0].authMethods).toEqual(['document']);
  });
});

describe('Configurar envelope › papel do destinatário', () => {
  const role = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });

  it('escolher "Assinar" tira todos os papéis', async () => {
    const upload = uploads();
    await compose('?copiar=e1', {
      '/odsign/envelopes/e1': envelope({}, { signAs: ['contractor', 'witness'] }),
    });
    expect(role('Papel 2').value).toBe('witness');
    fireEvent.change(role('Papel'), { target: { value: '' } });
    expect(role('Papel').selectedOptions[0].text).toBe('Assinar');
    expect(screen.queryByRole('combobox', { name: 'Papel 2' })).toBeNull();
    send();
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(payload(upload).recipients[0].signAs).toEqual([]);
  });

  it('"Adicionar papel" abre um campo que pede a escolha; tirar vale para o papel já escolhido', async () => {
    await compose('?copiar=e1', { '/odsign/envelopes/e1': envelope({}, { signAs: ['contractor'] }) });
    click('Adicionar papel');
    expect(role('Papel 2').selectedOptions[0].text).toBe('Escolha o papel');
    expect(within(role('Papel 2')).queryByRole('option', { name: 'Tirar este papel' })).toBeNull();
    fireEvent.change(role('Papel 2'), { target: { value: 'surety' } });
    expect(role('Papel 2').selectedOptions[0].text).toBe('Fiador');
    fireEvent.change(role('Papel 2'), { target: { value: '' } });
    expect(role('Papel').selectedOptions[0].text).toBe('Contratante');
    expect(screen.queryByRole('combobox', { name: 'Papel 2' })).toBeNull();
  });
});

describe('Configurar envelope › campos de número', () => {
  it('a Ordem, a Página e a posição podem ser apagadas para digitar outro número', async () => {
    const upload = uploads();
    await compose();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Definir a ordem de assinatura' }));
    click('Campos no documento');
    click('Adicionar campo');
    for (const [name, back] of [
      ['Ordem', '1'],
      ['Página', '1'],
      ['X', '0'],
      ['Y', '0'],
    ]) {
      const input = screen.getByRole<HTMLInputElement>('spinbutton', { name });
      change('spinbutton', name, '');
      expect(input.value, name).toBe('');
      // Deixado vazio, volta ao valor que será enviado.
      fireEvent.blur(input);
      expect(input.value, name).toBe(back);
      change('spinbutton', name, '');
      change('spinbutton', name, '3');
      expect(input.value, name).toBe('3');
    }
    send();
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(payload(upload)).toMatchObject({
      recipients: [{ routingOrder: 3 }],
      fields: [{ page: 3, x: 3, y: 3 }],
    });
  });
});

const noSms = 'O plano Starter não inclui envios por SMS.';
const plan = (name: string | null, used: number, limit: number | null): OdsignPlan => ({
  plan: {
    id: 1,
    name,
    cycle: 'monthly',
    free: false,
    status: 'active',
    status_label: 'Ativo',
    until: null,
  },
  usage: { envelopes: { used, limit, remaining: limit === null ? null : limit - used } },
  capabilities: {
    auth_methods: [
      { key: 'sms', label: 'Token por SMS', available: false, reason: noSms },
      { key: 'whatsapp', label: 'Token pelo WhatsApp', available: true, reason: null },
    ],
  },
  features: {},
  links: {},
  fetchedAt: null,
});

describe('Configurar envelope › uso do plano', () => {
  it.each([
    [plan('Corporate', 1, null), 'Plano Corporate do ODSign: 1 envelope no mês, sem limite.'],
    [plan('Corporate', 2, null), 'Plano Corporate do ODSign: 2 envelopes no mês, sem limite.'],
    [plan(null, 0, 1), 'Plano do ODSign: 0 de 1 envelope no mês.'],
    [plan(null, 5, 5), 'O limite de envelopes do mês do plano do ODSign foi atingido'],
  ])('%#: %s', async (odsignPlan, text) => {
    await compose('', {}, odsignPlan);
    expect((await screen.findAllByText((_, el) => el?.textContent?.trim() === text)).length).toBeGreaterThan(
      0,
    );
  });

  it('com o excedente sem teto, não avisa limite atingido', async () => {
    const odsignPlan = plan('Starter', 7, 5);
    odsignPlan.usage.envelopes!.remaining = null;
    await compose('', {}, odsignPlan);
    expect(
      await screen.findByText(/Depois do limite, o ODSign cobra cada envelope como excedente/),
    ).toBeTruthy();
    expect(screen.queryByText(/foi atingido/)).toBeNull();
  });

  it('com os envios parados, diz o motivo certo e não chama as formas de fora do plano', async () => {
    const odsignPlan = plan('Starter', 3, 0);
    odsignPlan.plan.status = 'suspended';
    odsignPlan.capabilities.channels = [
      {
        key: 'whatsapp',
        label: 'WhatsApp',
        available: false,
        reason: 'O envio pelo WhatsApp não está incluído no plano.',
      },
    ];
    await compose('', {}, odsignPlan);
    expect(await screen.findByText('Os envios da conta do ODSign estão parados')).toBeTruthy();
    expect(screen.getByText(/Há uma cobrança vencida no ODSign/)).toBeTruthy();
    expect(screen.queryByText(/foi atingido|não está incluído/)).toBeNull();
  });

  it('a forma de envio fora de um plano sem nome não deixa espaço sobrando', async () => {
    const odsignPlan = plan(null, 0, 1);
    odsignPlan.capabilities.channels = [
      { key: 'whatsapp', label: 'WhatsApp', available: false, reason: null },
    ];
    await compose('', {}, odsignPlan);
    expect(screen.getByText(/^Indisponível no plano/).textContent!.trim()).toBe(
      'Indisponível no plano do ODSign.',
    );
  });
});

describe('Configurar envelope › código para abrir o documento', () => {
  const sms = () =>
    screen.getByRole<HTMLButtonElement>('checkbox', { name: 'Exigir código por SMS para abrir o documento' });
  const open = async (recipient: Partial<Recipient> = {}) => {
    await compose('?copiar=e1', { '/odsign/envelopes/e1': envelope({}, recipient) }, plan('Starter', 0, 5));
    click('Código para abrir o documento (opção antiga)');
  };

  it('a forma fora do plano fica desabilitada, com o motivo', async () => {
    await open();
    expect(sms().disabled).toBe(true);
    expect(screen.getByText(noSms)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('checkbox', {
        name: 'Exigir código pelo WhatsApp para abrir o documento',
      }).disabled,
    ).toBe(false);
  });

  it('já marcada numa cópia, ainda pode ser desmarcada', async () => {
    await open({ smsAuth: true, phone: '5511987654321' });
    expect(sms().disabled).toBe(false);
    expect(screen.getByText(noSms)).toBeTruthy();
    fireEvent.click(sms());
    expect(sms().getAttribute('data-state')).toBe('unchecked');
    expect(sms().disabled).toBe(true);
  });
});

describe('Configurar envelope › agenda do ODSign', () => {
  it('a caixa diz que o destinatário entra nos contatos do ODSign, não nos do Orvya', async () => {
    await compose();
    expect(screen.getByRole('checkbox', { name: 'Adicionar aos contatos do ODSign' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Adicionar aos contatos' })).toBeNull();
  });
});

describe('Configurar envelope › envio sem confirmação', () => {
  const uncertain =
    'Não foi possível confirmar o envio. O envelope pode ter sido criado: confira a lista antes de enviar de novo, para não duplicar.';

  it.each([
    ['a conexão cai no meio', new TypeError('Failed to fetch')],
    ['o servidor desiste de esperar', new ApiError(504, 'HTTP_ERROR', 'Gateway Timeout')],
    ['o servidor falha depois de chamar o ODSign', new ApiError(500, 'INTERNAL', 'Erro interno.')],
  ])('%s: a mensagem manda conferir a lista em vez de repetir', async (_, error) => {
    vi.spyOn(api, 'upload').mockRejectedValue(error);
    await compose();
    send();
    expect(await screen.findByText(uncertain)).toBeTruthy();
  });

  it('quando se sabe que nada foi criado, fica a mensagem do servidor', async () => {
    const message = 'O ODSign recusou o acesso da integração.';
    vi.spyOn(api, 'upload').mockRejectedValue(new ApiError(502, 'ODSIGN_UNAUTHORIZED', message));
    await compose();
    send();
    expect(await screen.findByText(message)).toBeTruthy();
  });
});
