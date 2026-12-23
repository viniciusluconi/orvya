import { api } from './api';
import {
  BINARY,
  downloadName,
  sanitizeFileName,
  typeOf,
  type FileRequest,
  type PickedFile,
  type PickOptions,
} from './file-rules';

// Prévia no navegador, só em desenvolvimento: arquivos abrem noutra aba e a escolha usa o seletor do navegador.
export {
  acceptsPhotos,
  totalBytes,
  validateFiles,
  type FileLimits,
  type FileRequest,
  type PickedFile,
  type PickOptions,
} from './file-rules';

const opened = new Set<string>();
const picked = new Map<string, File>();

async function download(request: FileRequest) {
  const response = await api.response('GET', request.path, undefined, {
    query: request.query,
    timeout: 180_000,
  });
  const type = response.headers.get('Content-Type') ?? BINARY;
  const url = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type }));
  opened.add(url);
  return { url, name: downloadName(response.headers.get('Content-Disposition'), type, request.name) };
}

export async function openFile(request: FileRequest): Promise<void> {
  window.open((await download(request)).url, '_blank');
}

export async function shareFile(request: FileRequest): Promise<void> {
  const { url, name } = await download(request);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
}

export function clearOpenedFiles(): void {
  for (const url of [...opened, ...picked.keys()]) URL.revokeObjectURL(url);
  opened.clear();
  picked.clear();
}

function choose(multiple: boolean, accept?: string): Promise<PickedFile[]> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), {
      type: 'file',
      multiple,
      accept: accept ?? '',
    });
    input.addEventListener('cancel', () => resolve([]));
    input.addEventListener('change', () =>
      resolve(
        Array.from(input.files ?? []).map((file) => {
          const uri = URL.createObjectURL(file);
          picked.set(uri, file);
          return { uri, name: file.name, mime: file.type || typeOf(file.name), size: file.size };
        }),
      ),
    );
    input.click();
  });
}

export const pickDocuments = ({ multiple = true, accept }: PickOptions = {}) => choose(multiple, accept);
export const pickPhotos = ({ multiple = true }: Pick<PickOptions, 'multiple'> = {}) =>
  choose(multiple, 'image/*');
export const takePhoto = () => choose(false, 'image/*');

export function appendFile(form: FormData, field: string, file: PickedFile): void {
  const content = picked.get(file.uri);
  if (content) form.append(field, content, sanitizeFileName(file.name));
}
