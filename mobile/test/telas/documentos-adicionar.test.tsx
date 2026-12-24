import { Stack } from 'expo-router';
import { NewDocumentScreen } from '@/features/documentos/NewDocumentScreen';
import { api } from '@/lib/api';
import { NetworkError } from '@/lib/errors';
import { pickDocuments, pickPhotos, takePhoto, type PickedFile } from '@/lib/files';
import { documentItem, LINK, MEMBERS, pickedFile } from '../dados/documentos';
import { answerAlert } from '../dados/processos';
import { chooseFromMenus } from '../menu';
import {
  fireEvent,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  waitFor,
  type ServerRequest,
} from '../telas';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  pickDocuments: jest.fn(),
  pickPhotos: jest.fn(),
  takePhoto: jest.fn(),
  appendFile: (form: FormData, field: string, file: { name: string }) => form.append(field, file.name),
}));

const FROM_MATTER = '/documentos/novo?processo=p1&processoNome=Helena%20Prates%20x%20Banco%20Horizonte';

const open = (url = '/documentos/novo', answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    url,
    { _layout: Stack, 'documentos/novo': NewDocumentScreen },
    { 'GET /lookups/members': MEMBERS, 'POST /documents': [documentItem()], ...answers },
    { others: ['agenda'], ...options },
  );

const choose = async (label: string, files: PickedFile[]) => {
  const pick = { Arquivos: pickDocuments, Fotos: pickPhotos, Câmera: takePhoto }[label]!;
  jest.mocked(pick).mockResolvedValueOnce(files);
  await fireEvent.press(await screen.findByLabelText(label));
};
const save = () => fireEvent.press(screen.getByLabelText('Salvar'));
/** Campos de um envio de arquivo, na ordem em que foram. */
const fieldsOf = (request: ServerRequest) => Object.fromEntries((request.body as FormData).entries());

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('adicionar documento', () => {
  test('oferece arquivos, fotos, câmera, modelo e link', async () => {
    await open();
    for (const label of ['Arquivos', 'Fotos', 'Câmera', 'Gerar documento', 'Adicionar link'])
      expect(await screen.findByLabelText(label)).toBeTruthy();
  });

  test('envia o arquivo escolhido, já ligado ao processo de origem', async () => {
    await open(FROM_MATTER);
    await choose('Arquivos', [pickedFile({ name: 'Petição inicial – ação.pdf' })]);
    // A descrição sai do nome do arquivo, e dá para trocar.
    expect(screen.getByDisplayValue('Petição inicial – ação')).toBeTruthy();
    expect(screen.getByLabelText('Processo ou atendimento').props.accessibilityValue).toEqual({
      text: 'Helena Prates x Banco Horizonte',
    });
    await fireEvent.changeText(screen.getByLabelText('Descrição'), 'Inicial assinada');
    await save();
    expect(await screen.findByText('O documento foi adicionado.')).toBeTruthy();
    const [sent] = server.sent('POST /documents');
    expect(fieldsOf(sent)).toEqual({
      files: 'Petição inicial – ação.pdf',
      description: 'Inicial assinada',
      matterId: 'p1',
      responsibleId: 'u-carla',
    });
    expect(server.missing).toEqual([]);
  });

  test('do atendimento e do contato, liga a eles', async () => {
    await open('/documentos/novo?atendimento=a1&atendimentoNome=Revis%C3%A3o&contato=c1&contatoNome=Helena');
    await choose('Câmera', [pickedFile({ name: 'Foto 22-12-2026.jpg', mime: 'image/jpeg' })]);
    await save();
    await waitFor(() => expect(server.sent('POST /documents')).toHaveLength(1));
    expect(fieldsOf(server.sent('POST /documents')[0])).toMatchObject({
      consultationId: 'a1',
      contactId: 'c1',
    });
  });

  test('vários arquivos vão um por envio, com a mesma descrição', async () => {
    await open();
    await choose('Fotos', [
      pickedFile({ name: 'frente.jpg', mime: 'image/jpeg' }),
      pickedFile({ name: 'verso.jpg', mime: 'image/jpeg' }),
    ]);
    expect(screen.getByText('A descrição e os vínculos valem para os 2 arquivos.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Descrição'), 'RG da cliente');
    await save();
    expect(await screen.findByText('2 documentos foram adicionados.')).toBeTruthy();
    expect(server.sent('POST /documents').map((request) => fieldsOf(request).files)).toEqual([
      'frente.jpg',
      'verso.jpg',
    ]);
  });

  test('recusa o arquivo grande e o vazio, dizendo o motivo, e segue na escolha', async () => {
    await open();
    await choose('Arquivos', [
      pickedFile({ name: 'audiência.mp4', size: 26 * 1024 * 1024 }),
      pickedFile({ name: 'nota.txt', size: 0 }),
    ]);
    expect(await screen.findByText('Nenhum arquivo foi adicionado')).toBeTruthy();
    expect(screen.getByText('audiência.mp4: excede o limite de 25 MB.')).toBeTruthy();
    expect(screen.getByText('nota.txt: o arquivo está vazio.')).toBeTruthy();
    expect(screen.getByLabelText('Fotos')).toBeTruthy();
  });

  test('com um bom e um grande, entra o bom e o motivo do outro continua à vista', async () => {
    await open();
    await choose('Arquivos', [pickedFile(), pickedFile({ name: 'vídeo.mov', size: 80 * 1024 * 1024 })]);
    expect(await screen.findByLabelText('contrato.pdf, 118 KB')).toBeTruthy();
    expect(screen.getByText('vídeo.mov: excede o limite de 25 MB.')).toBeTruthy();
  });

  test('desistir da escolha não muda nada; a falha do seletor é explicada', async () => {
    await open();
    await choose('Arquivos', []);
    expect(screen.getByLabelText('Câmera')).toBeTruthy();
    expect(screen.queryByText('Nenhum arquivo foi adicionado')).toBeNull();
    jest.mocked(pickPhotos).mockRejectedValueOnce(new Error('falhou'));
    await fireEvent.press(screen.getByLabelText('Fotos'));
    expect(
      await screen.findByText('Não foi possível abrir o que você escolheu. Tente de novo.'),
    ).toBeTruthy();
  });

  test('acrescenta e tira arquivos do formulário, sem repetir', async () => {
    await open();
    await choose('Arquivos', [pickedFile()]);
    chooseFromMenus('Arquivos');
    jest.mocked(pickDocuments).mockResolvedValueOnce([pickedFile(), pickedFile({ name: 'anexo.docx' })]);
    await fireEvent.press(screen.getByLabelText('Adicionar mais arquivos'));
    expect(await screen.findByLabelText('anexo.docx, 118 KB')).toBeTruthy();
    expect(screen.getByText('contrato.pdf: arquivo já selecionado.')).toBeTruthy();
    // Com mais de um, a sugestão tirada do nome sai: a descrição vale para todos.
    expect(screen.getByLabelText('Descrição').props.value).toBe('');
    await fireEvent.press(screen.getByLabelText('Remover contrato.pdf'));
    await fireEvent.press(screen.getByLabelText('Remover anexo.docx'));
    await save();
    expect(await screen.findByText('Selecione ao menos um arquivo')).toBeTruthy();
    expect(screen.getByText('Arquivos, Descrição')).toBeTruthy();
    expect(server.sent('POST /documents')).toHaveLength(0);
  });

  test('com uma falha no meio, os que faltam continuam no formulário', async () => {
    let count = 0;
    await open('/documentos/novo', {
      'POST /documents': () => (++count === 2 ? new Refusal(500, 'INTERNAL', 'Falhou.') : [documentItem()]),
    });
    await choose(
      'Arquivos',
      ['a.pdf', 'b.pdf', 'c.pdf'].map((name) => pickedFile({ name })),
    );
    await fireEvent.changeText(screen.getByLabelText('Descrição'), 'Provas');
    await save();
    expect(await screen.findByText('1 de 3 documentos foram adicionados.')).toBeTruthy();
    expect(screen.queryByLabelText(/^a\.pdf/)).toBeNull();
    expect(screen.getByLabelText(/^b\.pdf/)).toBeTruthy();
    await save();
    expect(await screen.findByText('2 documentos foram adicionados.')).toBeTruthy();
    expect(server.sent('POST /documents').map((request) => fieldsOf(request).files)).toEqual([
      'a.pdf',
      'b.pdf',
      'b.pdf',
      'c.pdf',
    ]);
  });

  test('sem resposta a tempo, o arquivo pode ter entrado: manda conferir a lista, e não repetir', async () => {
    await open();
    await choose(
      'Arquivos',
      ['a.pdf', 'b.pdf'].map((name) => pickedFile({ name })),
    );
    await fireEvent.changeText(screen.getByLabelText('Descrição'), 'Provas');
    jest
      .spyOn(api, 'upload')
      .mockResolvedValueOnce([documentItem()])
      .mockRejectedValueOnce(new NetworkError(true));
    await save();
    expect(await screen.findByText('1 de 2 documentos foram adicionados.')).toBeTruthy();
    expect(
      screen.getByText('Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.'),
    ).toBeTruthy();
  });

  test('o arquivo que o servidor acha grande não segura os outros', async () => {
    await open('/documentos/novo', {
      'POST /documents': ({ body }: ServerRequest) =>
        (body as FormData).get('files') === 'b.pdf'
          ? new Refusal(413, 'FILE_TOO_LARGE', 'O arquivo excede o limite de 25 MB.')
          : [documentItem()],
    });
    await choose(
      'Arquivos',
      ['a.pdf', 'b.pdf', 'c.pdf'].map((name) => pickedFile({ name })),
    );
    await fireEvent.changeText(screen.getByLabelText('Descrição'), 'Provas');
    await save();
    expect(await screen.findByText('2 de 3 documentos foram adicionados.')).toBeTruthy();
    expect(screen.getByText('O arquivo excede o limite de 25 MB.')).toBeTruthy();
    // Só o recusado continua no formulário.
    expect(screen.getByLabelText(/^b\.pdf/)).toBeTruthy();
    expect(screen.queryByLabelText(/^[ac]\.pdf/)).toBeNull();
  });

  test('cancelar o envio para nos que já entraram', async () => {
    let release: () => void = () => undefined;
    await open('/documentos/novo', {
      'POST /documents': ({ body }: ServerRequest) =>
        (body as FormData).get('files') === 'a.pdf'
          ? [documentItem()]
          : new Promise((resolve) => {
              release = () => resolve([documentItem()]);
            }),
    });
    await choose(
      'Arquivos',
      ['a.pdf', 'b.pdf', 'c.pdf'].map((name) => pickedFile({ name })),
    );
    await fireEvent.changeText(screen.getByLabelText('Descrição'), 'Provas');
    await save();
    expect(await screen.findByText('Enviando 2 de 3 documentos…')).toBeTruthy();
    expect(screen.getByLabelText('Enviado')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Cancelar envio'));
    release();
    await waitFor(() => expect(screen.queryByText(/^Enviando/)).toBeNull());
    expect(server.sent('POST /documents')).toHaveLength(2);
    expect(screen.queryByText('3 documentos foram adicionados.')).toBeNull();
  });

  test('o erro do servidor aparece no campo certo', async () => {
    await open(FROM_MATTER, {
      'POST /documents': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'matterId', message: 'Processo ou caso não encontrado' }],
      }),
    });
    await choose('Arquivos', [pickedFile()]);
    await save();
    expect(await screen.findByText('Processo ou caso não encontrado')).toBeTruthy();
    // Trocar o processo apaga o erro dele.
    await fireEvent.press(screen.getByLabelText('Limpar Processo ou atendimento'));
    expect(screen.queryByText('Processo ou caso não encontrado')).toBeNull();
  });

  test('sair com arquivos escolhidos pergunta antes', async () => {
    await open();
    await choose('Arquivos', [pickedFile()]);
    const alert = answerAlert('Continuar editando');
    await fireEvent.press(screen.getByText('Cancelar'));
    expect(alert.mock.lastCall?.[0]).toBe('Descartar alterações?');
    expect(screen.getByLabelText(/^contrato\.pdf/)).toBeTruthy();
  });

  test('o link é conferido e completado', async () => {
    await open('/documentos/novo?contato=c1&contatoNome=Helena%20Prates', { 'POST /documents/link': LINK });
    await fireEvent.press(await screen.findByLabelText('Adicionar link'));
    await fireEvent.changeText(screen.getByLabelText('Link'), 'javascript:alert(1)');
    await save();
    expect(await screen.findByText('Link inválido')).toBeTruthy();
    expect(screen.getByText('Obrigatório')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Link'), 'exemplo.com.br/provas');
    await fireEvent.changeText(screen.getByLabelText('Descrição'), 'Pasta de provas');
    await save();
    expect(await screen.findByText('O link foi adicionado.')).toBeTruthy();
    expect(server.sent('POST /documents/link')[0].body).toEqual({
      url: 'https://exemplo.com.br/provas',
      description: 'Pasta de provas',
      matterId: null,
      consultationId: null,
      contactId: 'c1',
      responsibleId: 'u-carla',
    });
  });

  test('em escritório só para consulta, explica no lugar das opções', async () => {
    await open('/documentos/novo', {}, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Escritório em modo somente leitura')).toBeTruthy();
    expect(screen.queryByLabelText('Arquivos')).toBeNull();
  });
});
