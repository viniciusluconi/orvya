import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { Alert, Linking } from 'react-native';
import { SETTINGS, THIS_DEVICE } from './device';
import { api, queryString } from './api';
import { NetworkError, StaleSessionError } from './errors';
import {
  BINARY,
  downloadName,
  pickerTypes,
  sanitizeFileName,
  typeOf,
  withExtension,
  type FileRequest,
  type PickedFile,
  type PickOptions,
} from './file-rules';
import { date, time } from './format';
import { session } from './session';

export {
  acceptsPhotos,
  totalBytes,
  validateFiles,
  type FileLimits,
  type FileRequest,
  type PickedFile,
  type PickOptions,
} from './file-rules';

/**
 * Arquivos do escritório no aparelho. Tudo fica numa pasta só do cache, fora do backup do iPhone, apagada na saída da
 * conta: `abertos` guarda o que veio do servidor e `escolhidos`, o que ainda vai ser enviado.
 */
const ROOT = 'arquivos';
/** Gerar um PDF ou buscar uma via assinada pode levar até 2 minutos antes de a resposta começar. */
const DOWNLOAD_TIMEOUT = 180_000;

/** Muda a cada limpeza: um download que termina depois dela não deixa arquivo para trás. */
let cleanups = 0;
/** Pasta de cada arquivo aberto: nomes se repetem entre registros, e abrir de novo substitui o anterior. */
const folders = new Map<string, string>();
const downloads = new Map<string, Promise<File>>();
const presentations = new Map<string, Promise<void>>();

/** Pedidos simultâneos da mesma chave dividem o mesmo trabalho. */
function once<T>(running: Map<string, Promise<T>>, key: string, work: () => Promise<T>): Promise<T> {
  const current = running.get(key);
  if (current) return current;
  const next = work().finally(() => {
    if (running.get(key) === next) running.delete(key);
  });
  running.set(key, next);
  return next;
}

const keyOf = ({ path, query }: FileRequest) => `${path}${queryString(query)}`;

async function fetchToCache(request: FileRequest): Promise<File> {
  const before = { cleanups, generation: session.generation() };
  const assertCurrent = () => {
    if (before.cleanups !== cleanups || before.generation !== session.generation())
      throw new StaleSessionError();
  };
  const response = await api.response('GET', request.path, undefined, {
    query: request.query,
    timeout: DOWNLOAD_TIMEOUT,
  });
  const content = await response.arrayBuffer().catch(() => {
    throw new NetworkError();
  });
  assertCurrent();

  const key = keyOf(request);
  const folderName = folders.get(key) ?? String(folders.size + 1);
  folders.set(key, folderName);
  const folder = new Directory(Paths.cache, ROOT, 'abertos', folderName);
  if (folder.exists) folder.delete();
  folder.create({ intermediates: true });
  const file = new File(
    folder,
    downloadName(
      response.headers.get('Content-Disposition'),
      response.headers.get('Content-Type'),
      request.name,
    ),
  );
  await file.write(new Uint8Array(content));
  try {
    assertCurrent();
  } catch (error) {
    if (folder.exists) folder.delete();
    throw error;
  }
  return file;
}

const download = (request: FileRequest) => once(downloads, keyOf(request), () => fetchToCache(request));

/** Baixa o arquivo e mostra no visualizador do iPhone. O que ele não abre (ex.: .zip) vai para o compartilhamento. */
export const openFile = (request: FileRequest): Promise<void> =>
  once(presentations, `abrir ${keyOf(request)}`, async () => {
    const file = await download(request);
    if (await file.canPreview().catch(() => false)) await file.preview({ title: request.title });
    else await Sharing.shareAsync(file.uri);
  });

/** Baixa o arquivo e abre as opções de salvar, enviar e imprimir do iPhone. Termina quando elas se fecham. */
export const shareFile = (request: FileRequest): Promise<void> =>
  once(presentations, `compartilhar ${keyOf(request)}`, async () => {
    const file = await download(request);
    await Sharing.shareAsync(file.uri);
  });

/**
 * Apaga do aparelho os arquivos abertos, os escolhidos e as imagens já mostradas: a foto da pessoa tem o mesmo endereço em
 * qualquer conta e apareceria para a próxima. Chamada na saída da conta.
 */
export function clearOpenedFiles(): void {
  cleanups++;
  folders.clear();
  downloads.clear();
  presentations.clear();
  try {
    const folder = new Directory(Paths.cache, ROOT);
    if (folder.exists) folder.delete();
  } catch {
    // A saída da conta não pode parar por isto: o iOS também esvazia o cache.
  }
  void Image.clearMemoryCache().catch(() => undefined);
  void Image.clearDiskCache().catch(() => undefined);
}

/** Leva a cópia feita pelo seletor para a pasta do app, para sair junto na limpeza. */
async function adopt(uri: string): Promise<File> {
  const file = new File(uri);
  try {
    const folder = new Directory(Paths.cache, ROOT, 'escolhidos');
    folder.create({ intermediates: true, idempotent: true });
    await file.move(folder);
  } catch {
    return new File(uri);
  }
  return file;
}

async function toPicked(uri: string, name: string, mime?: string, size?: number): Promise<PickedFile> {
  const file = await adopt(uri);
  const finalName = withExtension(sanitizeFileName(name) || 'Arquivo', mime);
  return {
    uri: file.uri,
    name: finalName,
    mime: mime && mime !== BINARY ? mime.toLowerCase() : typeOf(finalName),
    size: size || file.size,
  };
}

/** Abre o app Arquivos (iCloud, Drive e outros). Lista vazia quando a pessoa desiste. */
export async function pickDocuments({ multiple = true, accept }: PickOptions = {}): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple,
    type: pickerTypes(accept),
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];
  return Promise.all(
    result.assets.map((asset) => toPicked(asset.uri, asset.name, asset.mimeType, asset.size)),
  );
}

const photoName = (now = new Date()) =>
  `Foto ${date(now).replace(/\//g, '-')} ${time(now).replace(':', '.')}.${String(now.getSeconds()).padStart(2, '0')}`;

const fromPhotos = (result: ImagePicker.ImagePickerResult): Promise<PickedFile[]> =>
  Promise.all(
    (result.assets ?? []).map((asset, index) =>
      toPicked(
        asset.uri,
        asset.fileName || `${photoName()}${index ? ` (${index + 1})` : ''}`,
        asset.mimeType ?? 'image/jpeg',
        asset.fileSize,
      ),
    ),
  );

/**
 * O servidor guarda HEIC sem reconhecer o tipo, e o web não o mostra. Com o modo compatível o iOS entrega JPEG, e a
 * qualidade abaixo de 1 regrava a foto, o que também tira dela o local onde foi feita.
 */
const PHOTO: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  quality: 0.85,
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
};

/** Abre as fotos do iPhone. O seletor do sistema entrega só as escolhidas, por isso não há pedido de permissão. */
export async function pickPhotos({
  multiple = true,
  square = false,
}: Pick<PickOptions, 'multiple' | 'square'> = {}): Promise<PickedFile[]> {
  return fromPhotos(
    await ImagePicker.launchImageLibraryAsync({
      ...PHOTO,
      allowsMultipleSelection: multiple && !square,
      orderedSelection: multiple && !square,
      allowsEditing: square,
    }),
  );
}

/** Abre a câmera. Sem permissão, explica e leva aos Ajustes. */
export async function takePhoto({ square = false }: Pick<PickOptions, 'square'> = {}): Promise<PickedFile[]> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      'Câmera sem permissão',
      `Para ${square ? 'tirar a sua foto' : 'fotografar um documento'}, permita o uso da câmera pelo Orvya ${SETTINGS.inside} do ${THIS_DEVICE}.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: SETTINGS.open, onPress: () => void Linking.openSettings().catch(() => undefined) },
      ],
    );
    return [];
  }
  return fromPhotos(
    await ImagePicker.launchCameraAsync(
      square ? { ...PHOTO, allowsEditing: true, cameraType: ImagePicker.CameraType.front } : PHOTO,
    ),
  );
}

/**
 * Põe o arquivo no formulário. O `FormData` do Expo troca acentos e espaços do nome por códigos ("Peti%C3%A7%C3%A3o"),
 * e o servidor guardaria o nome assim. O nome do campo segue como está: por isso o nome do arquivo entra junto dele, no
 * mesmo cabeçalho que um navegador escreve. O conteúdo é lido só na hora do envio.
 */
export function appendFile(form: FormData, field: string, picked: PickedFile): void {
  const base = `${field}"; filename="${sanitizeFileName(picked.name).replace(/"/g, "'")}`;
  // Chaves repetidas ganham `[]` no fim (veja `api.upload`), o que cairia no nome do arquivo.
  let key = base;
  for (let copy = 2; form.has(key); copy++) key = `${base}"; copy="${copy}`;
  const part = {
    type: /^[\w.+-]+\/[\w.+-]+$/.test(picked.mime) ? picked.mime : BINARY,
    bytes: () => new File(picked.uri).bytes(),
  };
  form.append(key, part as unknown as Blob);
}
