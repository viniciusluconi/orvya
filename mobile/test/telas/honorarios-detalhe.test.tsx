import { Stack } from 'expo-router';
import { expense, honorary, MEMBERS, RECEIVED, SUCCESS } from '../dados/cobrancas';
import { answerAlert } from '../dados/financeiro';
import { chooseFromMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { FeeScreen } from '@/features/honorarios/FeeScreen';
import * as files from '@/lib/files';

const open = (
  path: string,
  answers: Record<string, unknown>,
  options: { me?: ReturnType<typeof person> } = {},
) =>
  openScreen(
    path,
    // Editar e Excluir ficam na barra de navegação da pilha.
    { _layout: Stack, 'honorarios/[id]/index': FeeScreen },
    { 'GET /lookups/members': MEMBERS, ...answers },
    {
      others: [
        'agenda',
        'honorarios/[id]/editar',
        'processos/[id]',
        'contatos/[id]',
        'atendimentos/[id]',
        'financeiro/faturas/[id]',
      ],
      ...options,
    },
  );

afterEach(() => jest.restoreAllMocks());

test('honorário a faturar: dados, responsável e atalhos para o processo e o cliente', async () => {
  await open('/honorarios/h-1?tipo=honorario', { 'GET /honoraries/h-1': honorary() });
  expect(await screen.findByText('R$ 1.500,00')).toBeTruthy();
  expect(screen.getByText('A faturar')).toBeTruthy();
  expect(screen.getByText('10/01/2027')).toBeTruthy();
  expect(await screen.findByText('Carla Mendes')).toBeTruthy();
  expect(screen.queryByText('Alertar ao encerrar o processo')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Marina Duarte x Banco Lagoa Clara'));
  expect(screen).toHavePathname('/processos/m-1');
  expect(server.missing).toEqual([]);
});

test('honorário por êxito mostra o percentual e o alerta', async () => {
  await open('/honorarios/h-2?tipo=honorario', { 'GET /honoraries/h-2': SUCCESS });
  expect(await screen.findByText('12,5% no êxito')).toBeTruthy();
  expect(screen.getByText('12,5%')).toBeTruthy();
  expect(screen.getByText('Sim')).toBeTruthy();
  expect(screen.queryByText('Vencimento')).toBeNull();
});

test('depois de faturado, explica e leva à fatura, sem editar nem excluir', async () => {
  await open('/honorarios/h-3?tipo=honorario', { 'GET /honoraries/h-3': RECEIVED });
  expect(await screen.findByText('Já faturado. Para alterar, cancele a fatura antes.')).toBeTruthy();
  expect(screen.getByText('R$ 2.815,50')).toBeTruthy();
  expect(screen.queryByLabelText('Editar')).toBeNull();
  expect(screen.queryByLabelText('Excluir')).toBeNull();
  await fireEvent.press(screen.getByText('Ver fatura'));
  expect(screen).toHavePathname('/financeiro/faturas/f-7');
});

test('quem não tem o financeiro não recebe o atalho da fatura', async () => {
  await open(
    '/honorarios/h-3?tipo=honorario',
    { 'GET /honoraries/h-3': RECEIVED },
    { me: person({ membership: { canAccessFinancial: false } as never }) },
  );
  expect(await screen.findByText(/^Já faturado/)).toBeTruthy();
  expect(screen.queryByText('Ver fatura')).toBeNull();
});

test('edita pela barra', async () => {
  await open('/honorarios/h-1?tipo=honorario', { 'GET /honoraries/h-1': honorary() });
  await fireEvent.press(await screen.findByLabelText('Editar'));
  expect(screen).toHavePathname('/honorarios/h-1/editar');
});

test('excluir pergunta, exclui e sai da tela', async () => {
  await open('/honorarios/h-1?tipo=honorario', {
    'GET /honoraries/h-1': honorary(),
    'DELETE /honoraries/h-1': undefined,
  });
  const asked = answerAlert('Excluir');
  await fireEvent.press(await screen.findByLabelText('Excluir'));
  await waitFor(() => expect(screen).toHavePathname('/agenda'));
  expect(asked).toEqual(['Deseja excluir este honorário? Honorários iniciais']);
  expect(server.sent('DELETE /honoraries/h-1')).toHaveLength(1);
});

test('em escritório só para consulta, não há o que alterar', async () => {
  await open(
    '/honorarios/d-1?tipo=despesa',
    { 'GET /expenses/d-1': expense() },
    { me: person({ tenant: { readOnly: true } }) },
  );
  expect(await screen.findByText('Custas iniciais')).toBeTruthy();
  expect(screen.getByText('Nenhum anexo.')).toBeTruthy();
  expect(screen.queryByLabelText('Editar')).toBeNull();
  expect(screen.queryByLabelText('Carregar documento (comprovante)')).toBeNull();
});

test('registro que não existe mais', async () => {
  await open('/honorarios/h-9?tipo=honorario', {
    'GET /honoraries/h-9': new Refusal(404, 'NOT_FOUND', 'Honorário não encontrado.'),
  });
  expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
});

describe('anexos da despesa', () => {
  const attachments = [
    { id: 'marca-guia', index: 0, name: 'guia.pdf' },
    { id: 'marca-foto', index: 1, name: 'recibo.jpg' },
  ];
  const picked = { uri: 'file:///nota.pdf', name: 'nota.pdf', mime: 'application/pdf', size: 1000 };

  test('abre, compartilha e remove com a marca do arquivo', async () => {
    let current = expense({ attachments });
    await open('/honorarios/d-1?tipo=despesa', {
      'GET /expenses/d-1': () => current,
      'DELETE /expenses/d-1/attachments/1': () => (current = expense({ attachments: [attachments[0]] })),
    });
    const openFile = jest.spyOn(files, 'openFile').mockResolvedValue();
    const shareFile = jest.spyOn(files, 'shareFile').mockResolvedValue();
    await fireEvent.press(await screen.findByLabelText('guia.pdf'));
    expect(openFile).toHaveBeenCalledWith({ path: '/expenses/d-1/attachments/0', name: 'guia.pdf' });
    chooseFromMenus('Compartilhar', 'Remover');
    await fireEvent.press(await screen.findByLabelText('Mais ações de recibo.jpg'));
    expect(shareFile).toHaveBeenCalledWith({ path: '/expenses/d-1/attachments/1', name: 'recibo.jpg' });
    const asked = answerAlert('Remover');
    await fireEvent.press(await screen.findByLabelText('Mais ações de recibo.jpg'));
    expect(await screen.findByText('Anexo removido.')).toBeTruthy();
    expect(asked).toEqual(['Remover anexo? O arquivo "recibo.jpg" será excluído da despesa.']);
    const [sent] = server.sent('DELETE /expenses/d-1/attachments/1');
    expect(Object.fromEntries(sent.query)).toEqual({ id: 'marca-foto' });
    await waitFor(() => expect(screen.queryByLabelText('recibo.jpg')).toBeNull());
  });

  test('uma lista desatualizada é recusada, e a tela passa a mostrar a atual', async () => {
    let current = expense({ attachments });
    await open('/honorarios/d-1?tipo=despesa', {
      'GET /expenses/d-1': () => current,
      'DELETE /expenses/d-1/attachments/0': () => {
        current = expense({ attachments: [{ ...attachments[1], index: 0 }] });
        return new Refusal(
          409,
          'ATTACHMENTS_CHANGED',
          'Os anexos foram alterados. Atualize a lista e tente novamente.',
        );
      },
    });
    chooseFromMenus('Remover');
    answerAlert('Remover');
    await fireEvent.press(await screen.findByLabelText('Mais ações de guia.pdf'));
    expect(
      await screen.findByText('Os anexos foram alterados. Atualize a lista e tente novamente.'),
    ).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText('guia.pdf')).toBeNull());
  });

  test('envia o comprovante na hora', async () => {
    let current = expense();
    await open('/honorarios/d-1?tipo=despesa', {
      'GET /expenses/d-1': () => current,
      'POST /expenses/d-1/attachments': () =>
        (current = expense({ attachments: [{ id: 'nova', index: 0, name: 'nota.pdf' }] })),
    });
    jest.spyOn(files, 'pickDocuments').mockResolvedValue([picked]);
    chooseFromMenus('Arquivos');
    await fireEvent.press(await screen.findByLabelText('Carregar documento (comprovante)'));
    expect(await screen.findByText('Anexo salvo.')).toBeTruthy();
    expect(await screen.findByLabelText('nota.pdf')).toBeTruthy();
    const [sent] = server.sent('POST /expenses/d-1/attachments');
    expect([...(sent.body as unknown as { keys(): Iterable<string> }).keys()]).toEqual([
      'files"; filename="nota.pdf',
    ]);
  });
});
