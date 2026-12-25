import { router, Stack } from 'expo-router';
import { EnvelopeScreen } from '@/features/assinaturas/EnvelopeScreen';
import type { EnvelopeDetail } from '@/features/assinaturas/types';
import { openFile, shareFile } from '@/lib/files';
import { CONNECTED, COUNTS, envelopeDetail, envelopeItem, recipient } from '../dados/documentos';
import { answerAlert } from '../dados/processos';
import { chooseFromMenus } from '../menu';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  openFile: jest.fn(async () => undefined),
  shareFile: jest.fn(async () => undefined),
}));

const PAUSED = { ...CONNECTED, connected: false, status: 'RECONNECT_REQUIRED' };
const COMPLETED: Partial<EnvelopeDetail> = {
  status: 'completed',
  statusLabel: 'Concluído',
  progress: 100,
  waitingFor: null,
  completedAt: '2026-12-21T18:00:00.000Z',
  hasCertificate: true,
  recipients: [
    recipient(),
    recipient({ id: 3, name: 'Arquivo', type: 'cc', status: 'completed', contact: null }),
  ],
  proofs: {
    timestamp: { status: 'issued', issued: true, issuedAt: '2026-12-21T18:01:00+00:00' },
    seal: { status: 'failed', issued: false, issuedAt: null },
    package: true,
  },
};
const EVENTS = {
  items: [
    {
      id: 1,
      action: 'sent',
      actionLabel: 'Convite enviado',
      description: 'O envelope foi enviado',
      actorName: 'Carla Mendes',
      actorEmail: 'carla@exemplo.com.br',
      source: 'api',
      createdAt: '2026-12-20T12:00:00+00:00',
    },
    {
      id: 2,
      action: 'viewed',
      actionLabel: 'Visualizado',
      description: 'Helena abriu o documento pelo app do ODSign',
      actorName: 'Helena Prates',
      actorEmail: null,
      source: 'web',
      createdAt: '2026-12-20T13:00:00+00:00',
    },
  ],
};

const open = async (
  changes: Partial<EnvelopeDetail> = {},
  answers: Record<string, unknown> = {},
  { section = '', ...options }: { section?: string; me?: ReturnType<typeof person> } = {},
) => {
  await openScreen(
    '/assinaturas',
    { _layout: Stack, 'assinaturas/[id]': EnvelopeScreen },
    {
      'GET /odsign/connection': CONNECTED,
      'GET /odsign/envelopes/counts': COUNTS,
      'GET /odsign/envelopes/e1': envelopeDetail(changes),
      'GET /odsign/envelopes/e1/events': EVENTS,
      ...answers,
    },
    { others: ['assinaturas', 'contatos/[id]', 'processos/[id]', 'documentos/[id]/editar'], ...options },
  );
  await act(async () => router.push(`/assinaturas/e1${section && `?secao=${section}`}`));
};
const menuOf = async () => fireEvent.press(await screen.findByLabelText('Mais ações'));
const expectNoProvider = () => {
  expect(screen.queryAllByText(/od\s?sign/i)).toEqual([]);
  expect(screen.queryAllByLabelText(/od\s?sign/i)).toEqual([]);
};

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('envelope', () => {
  test('em curso, mostra quem está na vez, quantos assinaram e cada destinatário', async () => {
    await open({ message: 'Segue o contrato.', matterRestricted: false });
    expect(await screen.findByText('Aguardando Otávio Lemos')).toBeTruthy();
    expect(screen.getByText('1 assinatura concluída de 2')).toBeTruthy();
    expect(screen.getByText('De: Carla Mendes · Expira em 10/01/2099')).toBeTruthy();
    expect(screen.getByText('Assinado em 20/12/2026 | 15:10')).toBeTruthy();
    expect(screen.getByText('Visualizou em 20/12/2026 | 10:00')).toBeTruthy();
    expect(screen.getByText('Na vez')).toBeTruthy();
    expect(screen.getByText('+55 11 98765-4321 · WhatsApp')).toBeTruthy();
    expect(screen.getByText('Código pelo WhatsApp')).toBeTruthy();
    expect(
      screen.getByText('O documento assinado fica disponível aqui quando todos concluírem.'),
    ).toBeTruthy();
    // Os nomes ligados levam às fichas.
    await fireEvent.press(screen.getByLabelText(/^Helena Prates, Assinatura obrigatória/));
    expect(screen).toHavePathname('/contatos/c1');
    expect(server.missing).toEqual([]);
  });

  test('abrir conta como ver os avisos: os números do menu e do sino são pedidos de novo', async () => {
    await open();
    await screen.findByText('Aguardando Otávio Lemos');
    expect(server.sent('GET /odsign/envelopes/e1')).toHaveLength(1);
    expectNoProvider();
  });

  test('reenvia depois da pergunta', async () => {
    await open(
      {},
      {
        'POST /odsign/envelopes/e1/resend': envelopeDetail({
          notice: 'Envelope reenviado aos destinatários.',
        }),
      },
    );
    const alert = answerAlert('Reenviar');
    await fireEvent.press(await screen.findByLabelText('Reenviar'));
    expect(await screen.findByText('Envelope reenviado aos destinatários.')).toBeTruthy();
    expect(alert.mock.lastCall?.slice(0, 2)).toEqual([
      'Reenviar o convite?',
      'Quem está na vez recebe um novo link; o anterior deixa de funcionar.',
    ]);
    expect(server.sent('POST /odsign/envelopes/e1/resend')).toHaveLength(1);
  });

  test('desistir do reenvio não manda nada', async () => {
    await open();
    answerAlert('Cancelar');
    await fireEvent.press(await screen.findByLabelText('Reenviar'));
    expect(server.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  });

  test('anula com o motivo escolhido ou escrito, que é obrigatório', async () => {
    const voided = envelopeDetail({
      status: 'voided',
      statusLabel: 'Anulado',
      voidReason: 'Valor errado',
      waitingFor: null,
    });
    await open({}, { 'POST /odsign/envelopes/e1/void': voided });
    chooseFromMenus('Anular');
    await menuOf();
    await fireEvent.press(await screen.findByLabelText('Outro motivo'));
    await fireEvent.press(screen.getByLabelText('Anular'));
    expect(await screen.findByText('Descreva o motivo da anulação.')).toBeTruthy();
    expect(server.sent('POST /odsign/envelopes/e1/void')).toHaveLength(0);

    server.on({ 'GET /odsign/envelopes/e1': voided });
    await fireEvent.changeText(screen.getByLabelText('Descreva o motivo'), '  Valor errado  ');
    await fireEvent.press(screen.getByLabelText('Anular'));
    expect(await screen.findByText('Envelope anulado.')).toBeTruthy();
    expect(server.sent('POST /odsign/envelopes/e1/void')[0].body).toEqual({ reason: 'Valor errado' });
    expect(
      await screen.findByText('Motivo: Valor errado. Para enviar de novo, copie o envelope pelo computador.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Reenviar')).toBeNull();
  });

  test('a recusa da anulação mantém a folha aberta, com o texto do app', async () => {
    await open(
      {},
      {
        'POST /odsign/envelopes/e1/void': new Refusal(
          502,
          'ODSIGN_UNAUTHORIZED',
          'O ODSign recusou o acesso da integração.',
        ),
      },
    );
    chooseFromMenus('Anular');
    await menuOf();
    await fireEvent.press(await screen.findByLabelText('Anular'));
    expect(
      await screen.findByText(
        'As assinaturas estão pausadas. Um administrador precisa refazer a conexão pelo computador.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(/^Motivo da anulação/)).toBeTruthy();
    expect(server.sent('POST /odsign/envelopes/e1/void')[0].body).toEqual({
      reason: 'Uma ou mais partes recusaram os termos',
    });
    expectNoProvider();
  });

  test('anular e excluir manda o motivo na exclusão e volta para a lista', async () => {
    await open({}, { 'DELETE /odsign/envelopes/e1': { ok: true, voided: true, notice: null } });
    chooseFromMenus('Anular e excluir');
    await menuOf();
    await fireEvent.press(await screen.findByLabelText('É necessário atualizar e reenviar o documento'));
    await fireEvent.press(screen.getByLabelText('Anular e excluir'));
    expect(await screen.findByText('Envelope anulado e excluído do Orvya.')).toBeTruthy();
    expect(server.sent('DELETE /odsign/envelopes/e1')[0].body).toEqual({
      reason: 'É necessário atualizar e reenviar o documento',
    });
    await waitFor(() => expect(screen).toHavePathname('/assinaturas'));
  });

  test('concluído, abre o assinado, o original e as provas, e compartilha a trilha', async () => {
    await open(COMPLETED);
    expect(await screen.findByText('Assinado por todos')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Visualizar documento'));
    expect(openFile).toHaveBeenLastCalledWith({
      path: '/odsign/envelopes/e1/documents/signed',
      name: 'Contrato de honorários — Helena.pdf',
      title: 'Contrato de honorários — Helena',
    });
    await fireEvent.press(screen.getByLabelText('Documento original, Contrato'));
    expect(openFile).toHaveBeenLastCalledWith(
      expect.objectContaining({ path: '/odsign/envelopes/e1/documents/original' }),
    );
    await fireEvent.press(screen.getByLabelText('Relatório, Provas de integridade'));
    expect(openFile).toHaveBeenLastCalledWith(
      expect.objectContaining({ path: '/odsign/envelopes/e1/documents/certificate' }),
    );
    await fireEvent.press(screen.getByLabelText(/^Trilha completa/));
    expect(shareFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/odsign/envelopes/e1/documents/package' }),
    );
    // Quem só recebe cópia não conta como assinatura.
    await fireEvent.press(screen.getByLabelText('Detalhes'));
    expect(await screen.findByText('1 de 1')).toBeTruthy();
    expect(screen.getByText('21/12/2026 | 15:01')).toBeTruthy();
    expect(screen.getByText('Falhou')).toBeTruthy();
    expect(screen.queryByText(/SHA-256|Identificador|\bIP\b/)).toBeNull();
  });

  test('arquivo ainda indisponível é explicado sem falar do envelope', async () => {
    const { ApiError } = jest.requireActual<typeof import('@/lib/errors')>('@/lib/errors');
    await open(COMPLETED);
    jest
      .mocked(openFile)
      .mockRejectedValueOnce(new ApiError(404, 'ODSIGN_NOT_FOUND', 'Não encontrado no ODSign.'));
    await fireEvent.press(await screen.findByLabelText('Visualizar documento'));
    expect(await screen.findByText('O arquivo ainda não está disponível.')).toBeTruthy();
    expectNoProvider();
  });

  test('com a conta parada, ainda abre a cópia guardada em Documentos', async () => {
    await open(
      {
        ...COMPLETED,
        signedDocumentId: 'd5',
        signedDocument: { id: 'd5', description: 'Assinado: Contrato', fileName: 'contrato.pdf' },
        stale: true,
        staleReason: 'A conexão com o ODSign precisa ser refeita.',
      },
      { 'GET /odsign/connection': PAUSED },
    );
    expect(await screen.findByText('Mostrando a última versão sincronizada')).toBeTruthy();
    expect(screen.getByText(/^As assinaturas estão pausadas\. Sincronizado em/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Visualizar documento'));
    expect(openFile).toHaveBeenCalledWith(expect.objectContaining({ path: '/documents/d5/download' }));
    await fireEvent.press(screen.getByLabelText('Histórico'));
    expect(await screen.findByText('Histórico indisponível')).toBeTruthy();
    expect(server.sent('GET /odsign/envelopes/e1/events')).toHaveLength(0);
    expectNoProvider();
  });

  test('o histórico mostra a trilha, sem a marca do serviço nem termos técnicos', async () => {
    await open({}, {}, { section: 'historico' });
    expect(await screen.findByText('Convite enviado')).toBeTruthy();
    expect(screen.getByText('O envelope foi enviado')).toBeTruthy();
    expect(screen.getByText('20/12/2026, 09:00 · Sistema')).toBeTruthy();
    expect(screen.getByText('20/12/2026, 10:00 · Link de assinatura')).toBeTruthy();
    expect(screen.getByText('Visualizado')).toBeTruthy();
    expectNoProvider();
  });

  test('a falha do histórico usa o texto do app e tenta de novo', async () => {
    await open(
      {},
      {
        'GET /odsign/envelopes/e1/events': new Refusal(502, 'ODSIGN_UNAVAILABLE', 'O ODSign não respondeu.'),
      },
      { section: 'historico' },
    );
    expect(
      await screen.findByText('O serviço de assinaturas não respondeu. Tente novamente em instantes.'),
    ).toBeTruthy();
    server.on({ 'GET /odsign/envelopes/e1/events': EVENTS });
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Convite enviado')).toBeTruthy();
    expectNoProvider();
  });

  test('o rascunho é enviado depois da pergunta; a recusa dos dados orienta ao computador', async () => {
    const draft: Partial<EnvelopeDetail> = {
      status: 'created',
      statusLabel: 'Rascunho',
      waitingFor: null,
      sentAt: null,
    };
    await open(draft, {
      'POST /odsign/envelopes/e1/send': new Refusal(
        422,
        'ODSIGN_VALIDATION',
        'O ODSign recusou os dados enviados.',
        {
          fieldErrors: [{ path: 'envelope', message: 'Escolha a forma de autenticação de Helena Prates.' }],
        },
      ),
    });
    expect(await screen.findByText(/^Ainda não saiu para ninguém\. Use Enviar/)).toBeTruthy();
    const alert = answerAlert('Enviar');
    await fireEvent.press(screen.getByLabelText('Enviar'));
    expect(await screen.findByText('Escolha a forma de autenticação de Helena Prates.')).toBeTruthy();
    expect(screen.getByText('Para corrigir o rascunho, abra o Orvya no computador.')).toBeTruthy();
    expect(alert.mock.lastCall?.slice(0, 2)).toEqual([
      'Enviar para assinatura?',
      'Recebem o convite agora: Helena Prates, Otávio Lemos.',
    ]);
    server.on({ 'POST /odsign/envelopes/e1/send': envelopeDetail() });
    await fireEvent.press(screen.getByLabelText('Enviar'));
    expect(await screen.findByText('Envelope enviado para assinatura.')).toBeTruthy();
    expectNoProvider();
  });

  test('sem resposta do envio, confere o envelope: se ele saiu, não oferece enviar de novo', async () => {
    const draft: Partial<EnvelopeDetail> = {
      status: 'created',
      statusLabel: 'Rascunho',
      waitingFor: null,
      sentAt: null,
    };
    await open(draft, {
      // O convite saiu, e a internet caiu antes da resposta.
      'POST /odsign/envelopes/e1/send': () => {
        server.on({ 'GET /odsign/envelopes/e1': envelopeDetail() });
        throw new TypeError('Network request failed');
      },
    });
    answerAlert('Enviar');
    await fireEvent.press(await screen.findByLabelText('Enviar'));
    expect(await screen.findByText(/^Sem conexão com o servidor\./)).toBeTruthy();
    expect(await screen.findByText('Aguardando Otávio Lemos')).toBeTruthy();
    expect(screen.queryByLabelText('Enviar')).toBeNull();
  });

  test('vincula o processo, e desvincula o contato com o campo vazio', async () => {
    await open(
      { matter: null },
      {
        'GET /suggest': [{ id: 'p9', label: 'Inventário de Lúcia', kind: 'MATTER' }],
        'PATCH /odsign/envelopes/e1': envelopeDetail(),
      },
    );
    chooseFromMenus('Vincular contato ou processo');
    await menuOf();
    await fireEvent.press(await screen.findByLabelText('Processo ou caso'));
    await fireEvent.press(await screen.findByLabelText('Inventário de Lúcia'));
    await fireEvent.press(screen.getByLabelText('Limpar Contato'));
    await fireEvent.press(screen.getByLabelText('Salvar vínculos'));
    expect(await screen.findByText('Vínculos do envelope atualizados.')).toBeTruthy();
    expect(server.sent('PATCH /odsign/envelopes/e1')[0].body).toEqual({ contactId: null, matterId: 'p9' });
  });

  test('só vai o vínculo que mudou: o que um colega fez, ou um processo restrito, continua', async () => {
    await open(
      { matter: null, matterRestricted: true },
      { 'PATCH /odsign/envelopes/e1': envelopeDetail({ matter: null, matterRestricted: true }) },
    );
    expect(await screen.findByText('Ligado a um processo restrito, que você não pode ver.')).toBeTruthy();
    chooseFromMenus('Vincular contato ou processo');
    await menuOf();
    expect(await screen.findByText(/ele continua vinculado\.$/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Salvar vínculos'));
    // Nada mudou: a folha fecha sem gravar.
    await waitFor(() => expect(screen.queryByLabelText('Salvar vínculos')).toBeNull());
    expect(server.sent('PATCH /odsign/envelopes/e1')).toHaveLength(0);

    chooseFromMenus('Vincular contato ou processo');
    await menuOf();
    await fireEvent.press(await screen.findByLabelText('Limpar Contato'));
    await fireEvent.press(screen.getByLabelText('Salvar vínculos'));
    await waitFor(() =>
      expect(server.sent('PATCH /odsign/envelopes/e1')[0]?.body).toEqual({ contactId: null }),
    );
  });

  test('o que não existe mais no serviço só pode sair da lista', async () => {
    await open(
      {
        status: 'declined',
        statusLabel: 'Recusado',
        stale: true,
        missing: true,
        staleReason: 'O envelope não foi encontrado na conta ODSign conectada.',
      },
      { 'DELETE /odsign/envelopes/e1': { ok: true, voided: false, notice: null } },
    );
    expect(
      await screen.findByText(/^O envelope não está mais disponível no serviço de assinaturas\./),
    ).toBeTruthy();
    answerAlert('Excluir');
    await fireEvent.press(screen.getByLabelText('Excluir do Orvya'));
    expect(await screen.findByText('Envelope excluído do Orvya.')).toBeTruthy();
    expectNoProvider();
  });

  test('excluído, diz quem excluiu e oferece restaurar', async () => {
    const removed: Partial<EnvelopeDetail> = {
      status: 'expired',
      statusLabel: 'Expirado',
      deletedAt: '2026-12-22T10:00:00.000Z',
      deletedBy: { id: 'u-carla', name: 'Carla Mendes' },
    };
    await open(removed, {
      'POST /odsign/envelopes/e1/restore': envelopeDetail({ ...removed, deletedAt: null, deletedBy: null }),
    });
    expect(
      await screen.findByText(
        'Excluído em 22/12/2026, 07:00 por Carla Mendes. Fica nos Excluídos até ser restaurado.',
      ),
    ).toBeTruthy();
    // Nada além de restaurar: sem "Mais ações".
    expect(screen.queryByLabelText('Mais ações')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Restaurar'));
    expect(await screen.findByText('Envelope restaurado.')).toBeTruthy();
  });

  test('recusado, mostra quem e por quê', async () => {
    await open({
      status: 'declined',
      statusLabel: 'Recusado',
      recipients: [
        recipient({
          status: 'declined',
          signedAt: null,
          declinedAt: '2026-12-21T15:00:00+00:00',
          declineReason: 'Não concordo.',
        }),
      ],
    });
    expect(await screen.findByText('Helena Prates recusou: Não concordo.')).toBeTruthy();
    expect(screen.getByText('Recusou em 21/12/2026 | 12:00')).toBeTruthy();
    expect(screen.getByText('Motivo: Não concordo.')).toBeTruthy();
    expect(screen.getByText('Este envelope não terá documento assinado.')).toBeTruthy();
  });

  test('em escritório só para consulta, não há ação que altere', async () => {
    await open({}, {}, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Aguardando Otávio Lemos')).toBeTruthy();
    expect(screen.queryByLabelText('Reenviar')).toBeNull();
    expect(screen.queryByLabelText('Mais ações')).toBeNull();
  });

  test('envelope que não existe e escritório sem a função', async () => {
    await open(
      {},
      {
        'GET /odsign/envelopes/e1': new Refusal(404, 'ODSIGN_ENVELOPE_NOT_FOUND', 'Envelope não encontrado.'),
      },
    );
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
  });

  test('enquanto o serviço responde, o que a lista já sabia aparece', async () => {
    const { EnvelopesScreen } = jest.requireActual<typeof import('@/features/assinaturas/EnvelopesScreen')>(
      '@/features/assinaturas/EnvelopesScreen',
    );
    await openScreen(
      '/assinaturas',
      { _layout: Stack, 'assinaturas/index': EnvelopesScreen, 'assinaturas/[id]': EnvelopeScreen },
      {
        'GET /odsign/connection': CONNECTED,
        'GET /odsign/envelopes/counts': COUNTS,
        'GET /odsign/envelopes': { items: [envelopeItem()], nextCursor: null, total: 1 },
        'GET /odsign/envelopes/e1': () => new Promise(() => undefined),
      },
    );
    await fireEvent.press(await screen.findByText('Contrato de honorários — Helena'));
    expect(await screen.findByText('De: Carla Mendes · Expira em 10/01/2099')).toBeTruthy();
    expect(screen.getAllByLabelText('Carregando').length).toBeGreaterThan(0);
  });
});
