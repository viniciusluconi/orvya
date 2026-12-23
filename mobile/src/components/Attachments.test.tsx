import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ActionSheetIOS } from 'react-native';
import { pickDocuments, pickPhotos, takePhoto, type PickedFile } from '@/lib/files';
import { AddFileButton, AttachmentRow, fileIcon, PickedFiles } from './Attachments';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/file-rules'),
  pickDocuments: jest.fn(),
  pickPhotos: jest.fn(),
  takePhoto: jest.fn(),
}));

const documents = pickDocuments as jest.MockedFunction<typeof pickDocuments>;
const photos = pickPhotos as jest.MockedFunction<typeof pickPhotos>;
const camera = takePhoto as jest.MockedFunction<typeof takePhoto>;
const pdf = (name: string, size = 2048): PickedFile => ({
  uri: `file:///${name}`,
  name,
  mime: 'application/pdf',
  size,
});

/** Responde à folha de ações com a opção de nome dado. */
const answer = (label: string) =>
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, callback) => {
    callback(options.options.indexOf(label));
  });

beforeEach(() => jest.clearAllMocks());

test('oferece arquivos, fotos e câmera, e entrega o que foi escolhido', async () => {
  const sheet = answer('Fotos');
  const onPick = jest.fn();
  photos.mockResolvedValue([pdf('a.pdf')]);
  await render(<AddFileButton onPick={onPick} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Adicionar arquivo' }));
  expect(sheet.mock.calls[0][0].options).toEqual(['Arquivos', 'Fotos', 'Câmera', 'Cancelar']);
  await waitFor(() => expect(onPick).toHaveBeenCalledWith([pdf('a.pdf')]));
});

test('cancelar não abre nada', async () => {
  answer('Cancelar');
  await render(<AddFileButton onPick={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button'));
  expect(documents).not.toHaveBeenCalled();
  expect(photos).not.toHaveBeenCalled();
  expect(camera).not.toHaveBeenCalled();
});

test('formatos sem imagem vão direto aos arquivos, e as recusas aparecem', async () => {
  const sheet = answer('Arquivos');
  const onPick = jest.fn();
  documents.mockResolvedValue([pdf('a.pdf'), pdf('b.docx'), pdf('c.pdf')]);
  await render(<AddFileButton onPick={onPick} accept=".pdf" maxFiles={2} current={[pdf('x.pdf')]} />);
  await fireEvent.press(screen.getByRole('button'));
  expect(sheet).not.toHaveBeenCalled();
  expect(await screen.findByText('b.docx: formato não permitido.')).toBeOnTheScreen();
  expect(screen.getByText('c.pdf: limite de arquivos atingido.')).toBeOnTheScreen();
  expect(onPick).toHaveBeenCalledWith([pdf('a.pdf')]);
});

test('escolha única troca o arquivo atual', async () => {
  answer('Arquivos');
  const onPick = jest.fn();
  documents.mockResolvedValue([pdf('a.pdf')]);
  await render(<AddFileButton onPick={onPick} multiple={false} current={[pdf('a.pdf')]} />);
  await fireEvent.press(screen.getByRole('button'));
  await waitFor(() => expect(onPick).toHaveBeenCalledWith([pdf('a.pdf')]));
});

test('falha da câmera vira mensagem e o botão volta', async () => {
  answer('Câmera');
  camera.mockRejectedValue(new Error('sem câmera'));
  await render(<AddFileButton onPick={jest.fn()} variant="link" label="Adicionar anexo" />);
  await fireEvent.press(screen.getByRole('button', { name: 'Adicionar anexo' }));
  expect(await screen.findByText('Não foi possível usar a câmera. Tente de novo.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Adicionar anexo' })).toBeEnabled();
});

test('linha abre o arquivo e, carregando, trava as ações', async () => {
  const onPress = jest.fn();
  const onMenu = jest.fn();
  const view = await render(
    <AttachmentRow name="Contrato.pdf" size={2.5 * 1024 * 1024} onPress={onPress} onMenu={onMenu} />,
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Contrato.pdf, 2,5 MB' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Mais ações de Contrato.pdf' }));
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(onMenu).toHaveBeenCalledTimes(1);
  await view.rerender(<AttachmentRow name="Contrato.pdf" onPress={onPress} onMenu={onMenu} loading />);
  expect(screen.getByRole('button', { name: 'Contrato.pdf' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Mais ações de Contrato.pdf' })).toBeDisabled();
});

test('remover devolve o arquivo certo', async () => {
  const onRemove = jest.fn();
  const files = [pdf('a.pdf'), pdf('b.pdf')];
  await render(<PickedFiles files={files} onRemove={onRemove} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Remover b.pdf' }));
  expect(onRemove).toHaveBeenCalledWith(files[1]);
});

test('ícone pela extensão e, sem ela, pelo tipo', () => {
  expect(fileIcon('a.PDF')).toBe('file-pdf');
  expect(fileIcon('a.docx')).toBe('file-word');
  expect(fileIcon('foto', 'image/png')).toBe('file-image');
  expect(fileIcon('desconhecido')).toBe('paperclip');
});
