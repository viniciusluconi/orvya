import { router, Stack } from 'expo-router';
import { EditDocumentScreen } from '@/features/documentos/EditDocumentScreen';
import { openFile, pickDocuments, shareFile } from '@/lib/files';
import { documentItem, LINK, MEMBERS, pickedFile, STANDARD } from '../dados/documentos';
import { answerAlert } from '../dados/processos';
import { chooseFromMenus } from '../menu';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  openFile: jest.fn(async () => undefined),
  shareFile: jest.fn(async () => undefined),
  pickDocuments: jest.fn(),
  appendFile: (form: FormData, field: string, file: { name: string }) => form.append(field, file.name),
}));

const open = async (document = documentItem(), answers: Record<string, unknown> = {}, options = {}) => {
  await openScreen(
    '/documentos',
    { _layout: Stack, 'documentos/[id]/editar': EditDocumentScreen },
    {
      'GET /lookups/members': MEMBERS,
      [`GET /documents/${document.id}`]: document,
      [`PUT /documents/${document.id}`]: document,
      [`POST /documents/${document.id}/file`]: document,
      ...answers,
    },
    { others: ['documentos'], ...options },
  );
  await act(async () => router.push(`/documentos/${document.id}/editar`));
};
const save = () => fireEvent.press(screen.getByLabelText('Salvar'));
const put = (id = 'd1') => server.sent(`PUT /documents/${id}`).map(({ body }) => body);

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('editar documento', () => {
  test('envia só o que mudou e volta para a lista', async () => {
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Descrição'), 'Petição inicial assinada');
    await fireEvent(screen.getByLabelText('Visível para o cliente'), 'valueChange', true);
    await save();
    expect(await screen.findByText('O documento foi alterado.')).toBeTruthy();
    expect(put()).toEqual([{ description: 'Petição inicial assinada', shareWithClient: true }]);
    expect(screen).toHavePathname('/documentos');
    expect(server.missing).toEqual([]);
  });

  test('trocar o processo por um atendimento desfaz o vínculo anterior', async () => {
    await open(documentItem(), {
      'GET /suggest': [{ id: 'a1', label: 'Revisão de contrato', kind: 'CONSULTATION' }],
    });
    await fireEvent.press(await screen.findByLabelText('Processo ou atendimento'));
    await fireEvent.press(await screen.findByLabelText('Revisão de contrato'));
    await fireEvent.press(screen.getByLabelText('Limpar Pessoa'));
    await save();
    await waitFor(() => expect(put()).toEqual([{ matterId: null, consultationId: 'a1', contactId: null }]));
  });

  test('sem alterações, fecha sem gravar de novo', async () => {
    await open();
    await screen.findByLabelText('Descrição');
    await save();
    await waitFor(() => expect(screen).toHavePathname('/documentos'));
    expect(put()).toEqual([]);
  });

  test('substitui o arquivo junto da descrição e grava a visibilidade em seguida', async () => {
    await open();
    await screen.findByLabelText('Descrição');
    chooseFromMenus('Arquivos');
    jest.mocked(pickDocuments).mockResolvedValueOnce([pickedFile({ name: 'inicial v2.docx' })]);
    await fireEvent.press(screen.getByLabelText('Substituir arquivo'));
    expect(await screen.findByLabelText('inicial v2.docx, 118 KB')).toBeTruthy();
    expect(screen.getByText('Sai quando você salvar')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Descrição'), 'Inicial, versão 2');
    await fireEvent(screen.getByLabelText('Visível para o cliente'), 'valueChange', true);
    await save();
    expect(await screen.findByText('O documento foi alterado.')).toBeTruthy();
    const [upload] = server.sent('POST /documents/d1/file');
    expect(Object.fromEntries((upload.body as FormData).entries())).toEqual({
      file: 'inicial v2.docx',
      description: 'Inicial, versão 2',
    });
    expect(put()).toEqual([{ shareWithClient: true }]);
  });

  test('trocar o arquivo e esconder do cliente: esconde antes de enviar o arquivo novo', async () => {
    await open(documentItem({ shareWithClient: true }), {
      'POST /documents/d1/file': new Refusal(500, 'INTERNAL', 'Falhou.'),
    });
    await screen.findByLabelText('Descrição');
    chooseFromMenus('Arquivos');
    jest.mocked(pickDocuments).mockResolvedValueOnce([pickedFile({ name: 'interno.docx' })]);
    await fireEvent.press(screen.getByLabelText('Substituir arquivo'));
    await screen.findByLabelText('interno.docx, 118 KB');
    await fireEvent(screen.getByLabelText('Visível para o cliente'), 'valueChange', false);
    await save();
    expect(await screen.findByText('Falhou.')).toBeTruthy();
    expect(
      server.requests.filter(({ method }) => method !== 'GET').map(({ method, path }) => `${method} ${path}`),
    ).toEqual(['PUT /documents/d1', 'POST /documents/d1/file']);
    expect(put()).toEqual([{ shareWithClient: false }]);
  });

  test('o arquivo grande demais é recusado antes do envio', async () => {
    await open();
    await screen.findByLabelText('Descrição');
    chooseFromMenus('Arquivos');
    jest
      .mocked(pickDocuments)
      .mockResolvedValueOnce([pickedFile({ name: 'vídeo.mov', size: 30 * 1024 * 1024 })]);
    await fireEvent.press(screen.getByLabelText('Substituir arquivo'));
    expect(await screen.findByText('vídeo.mov: excede o limite de 25 MB.')).toBeTruthy();
    expect(server.sent('POST /documents/d1/file')).toHaveLength(0);
  });

  test('a via assinada antiga não é trocada: o motivo aparece e nada se perde', async () => {
    await open(documentItem(), {
      'POST /documents/d1/file': new Refusal(
        409,
        'SIGNED_DOCUMENT_IMMUTABLE',
        'A via assinada não pode ser substituída. Envie o novo arquivo como outro documento.',
      ),
    });
    await screen.findByLabelText('Descrição');
    chooseFromMenus('Arquivos');
    jest.mocked(pickDocuments).mockResolvedValueOnce([pickedFile()]);
    await fireEvent.press(screen.getByLabelText('Substituir arquivo'));
    await screen.findByLabelText(/^contrato\.pdf/);
    await save();
    expect(await screen.findByText(/^A via assinada não pode ser substituída/)).toBeTruthy();
    expect(screen.getByLabelText(/^contrato\.pdf/)).toBeTruthy();
  });

  test('o link tem o endereço, que abre ao lado e é conferido', async () => {
    await open(LINK);
    expect(await screen.findByDisplayValue('https://exemplo.com.br/provas')).toBeTruthy();
    expect(screen.getByLabelText('Abrir link')).toBeTruthy();
    expect(screen.queryByLabelText('Substituir arquivo')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Link'), 'ftp://x');
    await save();
    expect(await screen.findByText('Link inválido')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Link'), 'exemplo.com.br/novo');
    await save();
    expect(await screen.findByText('O link foi alterado.')).toBeTruthy();
    expect(put('d2')).toEqual([{ url: 'https://exemplo.com.br/novo' }]);
  });

  test('o documento escrito no Orvya baixa em PDF ou Word, e o texto dele nunca vai no pedido', async () => {
    await open(STANDARD);
    expect(await screen.findByLabelText('Título')).toBeTruthy();
    expect(screen.getByText('O texto deste documento é editado pelo computador.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Baixar em PDF'));
    expect(openFile).toHaveBeenCalledWith(expect.objectContaining({ query: { format: 'pdf' } }));
    await fireEvent.press(screen.getByLabelText('Baixar em Word'));
    expect(shareFile).toHaveBeenCalledWith(expect.objectContaining({ query: { format: 'docx' } }));
    await fireEvent.changeText(screen.getByLabelText('Título'), 'Procuração geral');
    await save();
    await waitFor(() => expect(put('d3')).toEqual([{ description: 'Procuração geral' }]));
  });

  test('exclui depois da pergunta, mesmo com alterações por salvar', async () => {
    await open(documentItem(), { 'DELETE /documents/d1': undefined });
    await fireEvent.changeText(await screen.findByLabelText('Descrição'), 'Outra coisa');
    const alert = answerAlert('Excluir');
    await fireEvent.press(screen.getByLabelText('Excluir documento'));
    expect(await screen.findByText('O documento foi excluído.')).toBeTruthy();
    await waitFor(() => expect(screen).toHavePathname('/documentos'));
    // Só a pergunta da exclusão: a das alterações não faz sentido num documento que já saiu.
    expect(alert).toHaveBeenCalledTimes(1);
  });

  test('o erro de um vínculo aparece no campo dele', async () => {
    await open(documentItem(), {
      'PUT /documents/d1': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'responsibleId', message: 'Responsável não encontrado' }],
      }),
    });
    await fireEvent.changeText(await screen.findByLabelText('Descrição'), 'Nova');
    await save();
    expect(await screen.findByText('Responsável não encontrado')).toBeTruthy();
    expect(screen).toHavePathname('/documentos/d1/editar');
  });

  test('quem não pode alterar vê o documento e ainda o abre e baixa', async () => {
    await open(documentItem({ canEdit: false }));
    expect(await screen.findByText('Helena Prates x Banco Horizonte')).toBeTruthy();
    expect(screen.queryByLabelText('Salvar')).toBeNull();
    expect(screen.queryByLabelText('Excluir documento')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Petição inicial – ação.pdf, 245 KB'));
    expect(openFile).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('Baixar'));
    expect(shareFile).toHaveBeenCalledTimes(1);
  });

  test('em escritório só para consulta, também', async () => {
    await open(documentItem(), {}, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByLabelText('Baixar')).toBeTruthy();
    expect(screen.queryByLabelText('Salvar')).toBeNull();
  });

  test('o que não existe mais é explicado', async () => {
    await open(documentItem(), {
      'GET /documents/d1': new Refusal(404, 'NOT_FOUND', 'Documento não encontrado.'),
    });
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
  });
});
