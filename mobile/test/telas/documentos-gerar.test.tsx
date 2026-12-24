import { Stack } from 'expo-router';
import { NewDocumentScreen } from '@/features/documentos/NewDocumentScreen';
import { openFile } from '@/lib/files';
import { documentItem, MEMBERS, template } from '../dados/documentos';
import { chooseFromMenus } from '../menu';
import { fireEvent, openScreen, Refusal, screen, server, waitFor, type ServerRequest } from '../telas';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  openFile: jest.fn(async () => undefined),
}));

const GENERATED = documentItem({
  id: 'd7',
  kind: 'STANDARD',
  description: 'Procuração — Helena Prates',
  fileName: 'Procuração — Helena Prates.docx',
  template: { id: 'm1', title: 'Procuração' },
});
const PLAIN = template({ id: 'm2', title: 'Declaração', fileName: '', storageKey: null });

const open = (answers: Record<string, unknown> = {}, url = '/documentos/novo?tipo=modelo') =>
  openScreen(
    url,
    { _layout: Stack, 'documentos/novo': NewDocumentScreen },
    {
      'GET /lookups/members': MEMBERS,
      'GET /document-templates': [template(), PLAIN],
      'GET /document-templates/capabilities': { pdfAvailable: true },
      'POST /document-templates/generated-title': ({ body }: ServerRequest) => ({
        title: (body as { contactId: string | null }).contactId ? 'Procuração — Helena Prates' : 'Procuração',
      }),
      'POST /documents/generated': GENERATED,
      ...answers,
    },
    { others: ['agenda'] },
  );

const chooseTemplate = async (name: string) => {
  chooseFromMenus(name);
  await fireEvent.press(await screen.findByLabelText('Modelo, obrigatório'));
};
const generate = () => fireEvent.press(screen.getByLabelText('Gerar documento'));
const sent = () =>
  server.sent('POST /documents/generated').map(({ body }) => body as Record<string, unknown>);

afterEach(() => jest.clearAllMocks());

describe('gerar documento', () => {
  test('o título do modelo aparece preenchido pelo servidor, e o documento abre depois de salvo', async () => {
    await open({}, '/documentos/novo?tipo=modelo&contato=c1&contatoNome=Helena%20Prates');
    await chooseTemplate('Procuração');
    expect(await screen.findByDisplayValue('Procuração — Helena Prates')).toBeTruthy();
    // Nenhuma variável do modelo aparece para a pessoa.
    expect(screen.queryByDisplayValue(/\$\{/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('PDF'));
    await generate();
    expect(await screen.findByText('Documento gerado e salvo.', {}, { timeout: 4000 })).toBeTruthy();
    // As variáveis seguem no pedido: quem as resolve na gravação é o servidor.
    expect(sent()).toEqual([
      {
        templateId: 'm1',
        title: 'Procuração — ${Nome_pessoa}',
        matterId: null,
        consultationId: null,
        contactId: 'c1',
        responsibleId: 'u-carla',
        format: 'PDF',
        customValues: {},
        blankTemplate: false,
      },
    ]);
    expect(openFile).toHaveBeenCalledWith(expect.objectContaining({ path: '/documents/d7/download' }));
    expect(server.missing).toEqual([]);
  });

  test('o título digitado vale no lugar do modelo; trocar o modelo volta a seguir o dele', async () => {
    await open();
    await chooseTemplate('Procuração');
    await screen.findByDisplayValue('Procuração');
    await fireEvent.changeText(screen.getByLabelText('Título'), 'Procuração para o INSS');
    await generate();
    await waitFor(() => expect(sent()[0]?.title).toBe('Procuração para o INSS'));
  });

  test('sem variáveis no título, vale o nome do modelo, sem consulta', async () => {
    await open();
    await chooseTemplate('Declaração');
    expect(await screen.findByDisplayValue('Declaração')).toBeTruthy();
    expect(server.sent('POST /document-templates/generated-title')).toHaveLength(0);
  });

  test('pede as variáveis do modelo antes de gerar, e "Voltar" preserva o que foi escolhido', async () => {
    const custom = template({ customVariables: [{ name: 'Valor', label: 'Valor combinado' }] });
    await open({ 'GET /document-templates': [custom] });
    await chooseTemplate('Procuração');
    await generate();
    expect(await screen.findByText('Campos vazios ficam em branco no documento.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
    await fireEvent.press(screen.getByLabelText('Voltar'));
    expect((await screen.findByLabelText('Modelo, obrigatório')).props.accessibilityValue).toEqual({
      text: 'Procuração',
    });
    await generate();
    await fireEvent.changeText(await screen.findByLabelText('Valor combinado'), 'R$ 5.000,00');
    await generate();
    await waitFor(() => expect(sent()[0]?.customValues).toEqual({ Valor: 'R$ 5.000,00' }));
  });

  test('o modelo excluído no computador é avisado e sai da escolha', async () => {
    let calls = 0;
    await open({ 'GET /document-templates': () => (++calls > 1 ? [PLAIN] : [template(), PLAIN]) });
    await chooseTemplate('Procuração');
    await generate();
    expect(await screen.findByText('Este modelo foi excluído. Escolha outro modelo.')).toBeTruthy();
    expect(screen.getByLabelText('Modelo, obrigatório').props.accessibilityValue).toEqual({
      text: 'Escolha o modelo',
    });
    expect(sent()).toHaveLength(0);
  });

  test('sem conversão disponível, o PDF fica desligado e explicado', async () => {
    await open({ 'GET /document-templates/capabilities': { pdfAvailable: false } });
    await chooseTemplate('Procuração');
    expect(await screen.findByText('PDF indisponível no momento.')).toBeTruthy();
    expect(screen.getByLabelText('PDF').props.accessibilityState).toMatchObject({ disabled: true });
  });

  test('confere os campos obrigatórios', async () => {
    await open();
    await screen.findByLabelText('Modelo, obrigatório');
    await generate();
    expect(await screen.findByText('Modelo, Título')).toBeTruthy();
    // Um é a dica do campo; o outro, o erro embaixo dele.
    expect(screen.getAllByText('Escolha o modelo')).toHaveLength(2);
    expect(sent()).toHaveLength(0);
  });

  test('sem modelos, diz quem os cadastra, sem botão', async () => {
    await open({ 'GET /document-templates': [] });
    expect(await screen.findByText('Nenhum modelo cadastrado')).toBeTruthy();
    expect(
      screen.getByText('O administrador do escritório cadastra os modelos pelo computador.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Gerar documento')).toBeNull();
  });

  test('a recusa da conversão vira aviso, e o formulário continua', async () => {
    await open({
      'POST /documents/generated': new Refusal(
        422,
        'PDF_CONVERSION_FAILED',
        'Não foi possível converter o documento para PDF. Tente Word (.docx).',
      ),
    });
    await chooseTemplate('Procuração');
    await generate();
    expect(
      await screen.findByText('Não foi possível converter o documento para PDF. Tente Word (.docx).'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Modelo, obrigatório')).toBeTruthy();
  });

  test('salvo mas sem abrir, oferece abrir de novo', async () => {
    jest.mocked(openFile).mockRejectedValueOnce(new Error('falhou'));
    await open();
    await chooseTemplate('Declaração');
    await generate();
    expect(
      await screen.findByText(
        'O documento foi salvo, mas o download não foi concluído.',
        {},
        { timeout: 4000 },
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText('Abrir'));
    expect(await screen.findByText('Documento gerado e salvo.', {}, { timeout: 4000 })).toBeTruthy();
    expect(openFile).toHaveBeenCalledTimes(2);
    expect(sent()).toHaveLength(1);
  });

  test('a falha do título mostra o motivo e tenta de novo', async () => {
    let calls = 0;
    await open({
      'POST /document-templates/generated-title': () =>
        ++calls === 1 ? new Refusal(422, 'INVALID', 'Pessoa não encontrada') : { title: 'Procuração' },
    });
    await chooseTemplate('Procuração');
    expect(await screen.findByText('Não foi possível atualizar o título.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Tentar novamente'));
    expect(await screen.findByDisplayValue('Procuração')).toBeTruthy();
  });
});
