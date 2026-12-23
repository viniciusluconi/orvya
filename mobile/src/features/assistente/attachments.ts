import { extensionOf, type PickedFile } from '@/lib/file-rules';
import { ApiError } from '@/lib/errors';
import { readBase64 } from './readFile';

/** Tipos que o Assistente lê, com o limite de cada um no servidor. */
const MB = 1024 * 1024;
const IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const PDF = 'application/pdf';
const TEXTS = ['text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/xml', 'application/xml'];
/** Arquivo de texto chega muitas vezes sem tipo, ou com o do sistema: a extensão decide. */
const TEXT_BY_EXTENSION: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
};

export const MAX_FILES = 4;
/**
 * O servidor recusa mensagens acima de 2 MB, e os arquivos vão dentro dela em texto, que ocupa um terço a mais. Enquanto
 * for assim, este é o máximo que chega; as regras do servidor por arquivo (de 1 a 10 MB) ficam acima dele.
 */
export const MAX_TOTAL = 1.4 * MB;

/** Formatos para o seletor de arquivos. */
export const ACCEPT = [
  ...IMAGES,
  PDF,
  ...Object.keys(TEXT_BY_EXTENSION).map((extension) => `.${extension}`),
].join();

/** Tipo aceito do arquivo; vazio quando o Assistente não o lê. */
const typeOf = ({ mime, name }: PickedFile): string | null =>
  [...IMAGES, PDF, ...TEXTS].find((type) => type === mime) ?? TEXT_BY_EXTENSION[extensionOf(name)] ?? null;

export const isPhoto = (file: PickedFile) => file.mime.startsWith('image/');

const total = (files: PickedFile[]) => files.reduce((sum, file) => sum + file.size, 0);

/** Quanto ainda cabe na mensagem. */
export const roomFor = (current: PickedFile[]) => MAX_TOTAL - total(current);

/** Confere os arquivos novos diante dos que já estão na caixa. Devolve os aceitos e o motivo do primeiro recusado. */
export function checkFiles(
  current: PickedFile[],
  files: PickedFile[],
): { accepted: PickedFile[]; error: string | null } {
  const accepted: PickedFile[] = [];
  let error: string | null = null;
  for (const file of files) {
    const mime = typeOf(file);
    const chosen = [...current, ...accepted];
    if (!mime)
      error ??= `«${file.name}»: o Assistente lê imagens (PNG, JPEG, WebP, GIF), PDF e arquivos de texto.`;
    else if (chosen.length >= MAX_FILES) error ??= `Anexe até ${MAX_FILES} arquivos por mensagem.`;
    else if (total(chosen) + file.size > MAX_TOTAL)
      error ??= 'Os anexos são grandes demais. Eles podem somar até 1,4 MB por mensagem.';
    else accepted.push({ ...file, mime });
  }
  return { accepted, error };
}

/** Começo do conteúdo (já em base64) de cada formato de imagem. */
const SIGNATURES = [
  ['/9j/', 'image/jpeg'],
  ['iVBORw0KGgo', 'image/png'],
  ['R0lGOD', 'image/gif'],
  ['UklGR', 'image/webp'],
];

/** Tipo pelo conteúdo: a foto reduzida pode ter mudado de formato, e o servidor recusa o que não bate com o informado. */
const contentType = (file: PickedFile, data: string) =>
  (isPhoto(file) && SIGNATURES.find(([start]) => data.startsWith(start))?.[1]) || file.mime;

/** Conteúdo dos anexos para o corpo da mensagem. */
export async function attachmentsBody(files: PickedFile[]) {
  try {
    return await Promise.all(
      files.map(async (file) => {
        const data = await readBase64(file.uri);
        return { name: file.name, type: contentType(file, data), data };
      }),
    );
  } catch {
    throw new ApiError(0, 'ATTACHMENTS_UNREADABLE', 'Não foi possível ler os arquivos anexados.');
  }
}
