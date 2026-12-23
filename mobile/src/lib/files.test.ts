import * as DocumentPicker from 'expo-document-picker';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { Alert, Linking } from 'react-native';
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';
import { api } from './api';
import { ApiError, NetworkError, StaleSessionError } from './errors';
import {
  appendFile,
  clearOpenedFiles,
  openFile,
  pickDocuments,
  pickPhotos,
  shareFile,
  takePhoto,
} from './files';
import { session } from './session';
import { send } from './transport';

jest.mock('./transport', () => ({ send: jest.fn(), cookieHeader: () => ({}) }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-image', () => ({
  Image: { clearMemoryCache: jest.fn(async () => true), clearDiskCache: jest.fn(async () => true) },
}));
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
  CameraType: { front: 'front', back: 'back' },
}));

/** Disco em memória, com as operações usadas aqui. */
jest.mock('expo-file-system', () => {
  const disk = new Map<string, Uint8Array>();
  const calls = { canPreview: jest.fn(async () => true), preview: jest.fn(async () => undefined) };
  class Entry {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
  }
  class Directory extends Entry {
    get exists() {
      return [...disk.keys()].some((key) => key.startsWith(`${this.uri}/`));
    }
    create() {}
    delete() {
      for (const key of [...disk.keys()]) if (key.startsWith(`${this.uri}/`)) disk.delete(key);
    }
  }
  class File extends Entry {
    get size() {
      return disk.get(this.uri)?.length ?? 0;
    }
    async write(content: Uint8Array) {
      disk.set(this.uri, content);
    }
    async bytes() {
      return disk.get(this.uri);
    }
    async move(folder: Directory) {
      const content = disk.get(this.uri);
      if (!content) throw new Error('não existe');
      disk.delete(this.uri);
      this.uri = `${folder.uri}/${this.uri.split('/').pop()}`;
      disk.set(this.uri, content);
    }
    canPreview() {
      return calls.canPreview();
    }
    preview(options: unknown) {
      return (calls.preview as jest.Mock)(this.uri, options);
    }
  }
  return { Directory, File, Paths: { cache: { uri: 'cache' } }, disk, calls };
});

const { disk, calls } = jest.requireMock('expo-file-system') as {
  disk: Map<string, Uint8Array>;
  calls: { canPreview: jest.Mock; preview: jest.Mock };
};
const mockSend = send as jest.MockedFunction<typeof send>;
const share = Sharing.shareAsync as jest.Mock;
const bytesOf = (text: string) => new TextEncoder().encode(text);

const served = (name: string, type: string, content = 'conteúdo') =>
  ({
    ok: true,
    status: 200,
    headers: new Map([
      ['Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`],
      ['Content-Type', type],
    ]),
    arrayBuffer: async () => bytesOf(content).buffer,
  }) as never;

const NodeFormData = globalThis.FormData;
afterEach(() => {
  globalThis.FormData = NodeFormData;
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockSend.mockReset();
  calls.canPreview.mockResolvedValue(true);
  clearOpenedFiles();
  disk.clear();
  await session.start('sessao-de-teste-com-tamanho', false);
  session.setCsrf('token');
});

test('baixa com a sessão e abre no visualizador com o nome do servidor', async () => {
  mockSend.mockResolvedValue(served('Petição inicial.pdf', 'application/pdf'));
  await openFile({ path: '/documents/d1/export', query: { format: 'pdf' }, title: 'Petição' });
  expect(mockSend.mock.calls[0][0].url).toMatch(/\/documents\/d1\/export\?format=pdf$/);
  expect(calls.preview).toHaveBeenCalledWith('cache/arquivos/abertos/1/Petição inicial.pdf', {
    title: 'Petição',
  });
  expect(disk.get('cache/arquivos/abertos/1/Petição inicial.pdf')).toEqual(bytesOf('conteúdo'));
  expect(share).not.toHaveBeenCalled();
});

test('o que o visualizador não abre vai para o compartilhamento', async () => {
  calls.canPreview.mockResolvedValue(false);
  mockSend.mockResolvedValue(served('pacote.zip', 'application/zip'));
  await openFile({ path: '/a' });
  expect(calls.preview).not.toHaveBeenCalled();
  expect(share).toHaveBeenCalledWith('cache/arquivos/abertos/1/pacote.zip');
});

test('pedidos simultâneos do mesmo arquivo dividem um download', async () => {
  mockSend.mockImplementation(async () => served('a.pdf', 'application/pdf'));
  await Promise.all([openFile({ path: '/a' }), openFile({ path: '/a' }), shareFile({ path: '/a' })]);
  expect(mockSend).toHaveBeenCalledTimes(1);
  expect(calls.preview).toHaveBeenCalledTimes(1);
  expect(share).toHaveBeenCalledTimes(1);

  await openFile({ path: '/b' });
  await openFile({ path: '/a' });
  expect(mockSend).toHaveBeenCalledTimes(3);
  expect([...disk.keys()]).toEqual(['cache/arquivos/abertos/2/a.pdf', 'cache/arquivos/abertos/1/a.pdf']);
});

test('recusa do servidor e queda no meio do arquivo chegam como erro, sem abrir nada', async () => {
  mockSend.mockResolvedValueOnce({
    ok: false,
    status: 404,
    headers: new Map(),
    text: async () => JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Anexo não encontrado.' } }),
  } as never);
  await expect(openFile({ path: '/a' })).rejects.toThrow(ApiError);

  mockSend.mockResolvedValueOnce({
    ...(served('a.pdf', 'application/pdf') as object),
    arrayBuffer: () => Promise.reject(new Error('conexão caiu')),
  } as never);
  await expect(openFile({ path: '/a' })).rejects.toThrow(NetworkError);
  expect(calls.preview).not.toHaveBeenCalled();
  expect(disk.size).toBe(0);
});

test('a limpeza apaga tudo e um download em andamento não deixa arquivo', async () => {
  mockSend.mockResolvedValueOnce(served('a.pdf', 'application/pdf'));
  await openFile({ path: '/a' });
  expect(disk.size).toBe(1);

  let finish = (_: never) => {};
  mockSend.mockReturnValueOnce(new Promise((resolve) => (finish = resolve as never)));
  const pending = openFile({ path: '/b' });
  clearOpenedFiles();
  finish(served('b.pdf', 'application/pdf'));
  await expect(pending).rejects.toThrow(StaleSessionError);
  expect(disk.size).toBe(0);
});

test('a limpeza também esquece as fotos já mostradas, que têm o mesmo endereço em qualquer conta', () => {
  jest.clearAllMocks();
  clearOpenedFiles();
  expect(Image.clearMemoryCache).toHaveBeenCalledTimes(1);
  expect(Image.clearDiskCache).toHaveBeenCalledTimes(1);
});

test('documentos escolhidos entram na pasta do app, com nome e tipo certos', async () => {
  disk.set('tmp/uuid-1.pdf', bytesOf('abc'));
  disk.set('tmp/uuid-2.docx', bytesOf('abcd'));
  (DocumentPicker.getDocumentAsync as jest.Mock).mockResolvedValueOnce({
    canceled: false,
    assets: [
      { uri: 'tmp/uuid-1.pdf', name: 'Petição.pdf', mimeType: 'application/pdf', size: 3 },
      { uri: 'tmp/uuid-2.docx', name: 'Contrato.docx', mimeType: 'application/octet-stream' },
    ],
  });
  await expect(pickDocuments({ accept: '.pdf,.docx' })).resolves.toEqual([
    {
      uri: 'cache/arquivos/escolhidos/uuid-1.pdf',
      name: 'Petição.pdf',
      mime: 'application/pdf',
      size: 3,
    },
    {
      uri: 'cache/arquivos/escolhidos/uuid-2.docx',
      name: 'Contrato.docx',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size: 4,
    },
  ]);
  (DocumentPicker.getDocumentAsync as jest.Mock).mockResolvedValueOnce({ canceled: true, assets: null });
  await expect(pickDocuments()).resolves.toEqual([]);
});

test('fotos são pedidas em formato compatível, e a da câmera ganha nome', async () => {
  (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'tmp/1.jpg', fileName: 'IMG_0001.jpg', mimeType: 'image/jpeg', fileSize: 9 }],
  });
  const [photo] = await pickPhotos({ multiple: false });
  expect(photo).toMatchObject({ name: 'IMG_0001.jpg', mime: 'image/jpeg', size: 9 });
  expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(
    expect.objectContaining({
      preferredAssetRepresentationMode: 'compatible',
      quality: 0.85,
      allowsMultipleSelection: false,
    }),
  );

  (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'tmp/2.jpg', fileName: null, mimeType: 'image/jpeg', fileSize: 9 }],
  });
  const [shot] = await takePhoto();
  expect(shot.name).toMatch(/^Foto \d{2}-\d{2}-\d{4} \d{2}\.\d{2}\.\d{2}\.jpg$/);
});

test('foto de perfil sai uma só, com o recorte do iPhone e a câmera da frente', async () => {
  const chosen = { canceled: false, assets: [{ uri: 'tmp/3.jpg', mimeType: 'image/jpeg', fileSize: 9 }] };
  (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue(chosen);
  await pickPhotos({ square: true });
  expect(ImagePicker.launchImageLibraryAsync).toHaveBeenLastCalledWith(
    expect.objectContaining({ allowsEditing: true, allowsMultipleSelection: false }),
  );
  (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
  (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValue(chosen);
  await takePhoto({ square: true });
  expect(ImagePicker.launchCameraAsync).toHaveBeenLastCalledWith(
    expect.objectContaining({ allowsEditing: true, cameraType: 'front' }),
  );
});

test('câmera sem permissão explica e leva aos Ajustes', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValue({ granted: false });
  await expect(takePhoto()).resolves.toEqual([]);
  expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  const button = alert.mock.calls[0][2]?.find((item) => item.text === 'Abrir Ajustes');
  button?.onPress?.();
  expect(settings).toHaveBeenCalled();
});

test('o envio leva os nomes com acento como um navegador, também quando se repetem', async () => {
  // No aparelho o FormData é o do React Native com os acréscimos do Expo; o do Node recusa partes que não são Blob.
  const native = jest.requireActual('react-native/Libraries/Network/FormData').default;
  globalThis.FormData = jest.requireActual('expo/src/winter/FormData').installFormDataPatch(native);
  disk.set('a', bytesOf('um'));
  disk.set('b', bytesOf('dois'));
  mockSend.mockResolvedValue({ ok: true, status: 204, headers: new Map() } as never);
  const form = new FormData();
  form.append('description', 'Provas');
  appendFile(form, 'files', { uri: 'a', name: 'Petição "inicial".pdf', mime: 'application/pdf', size: 2 });
  appendFile(form, 'files', { uri: 'b', name: 'Petição "inicial".pdf', mime: 'texto\r\nx: y', size: 4 });
  await api.upload('/documents', form, 6);

  const sent = mockSend.mock.calls[0][0].body as FormData;
  const { body } = await convertFormDataAsync(sent, 'limite');
  expect(new TextDecoder().decode(body)).toBe(
    [
      '--limite',
      'content-disposition: form-data; name="description"',
      '',
      'Provas',
      '--limite',
      'content-disposition: form-data; name="files"; filename="Petição \'inicial\'.pdf"',
      'content-type: application/pdf',
      '',
      'um',
      '--limite',
      'content-disposition: form-data; name="files"; filename="Petição \'inicial\'.pdf"; copy="2"',
      'content-type: application/octet-stream',
      '',
      'dois',
      '--limite--',
      '',
    ].join('\r\n'),
  );
});
