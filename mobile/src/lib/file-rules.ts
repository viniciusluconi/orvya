import { UPLOAD_MAX_FILE_BYTES, UPLOAD_MAX_FILES, UPLOAD_MAX_TOTAL_BYTES } from '@orvya/shared';
import { bytes } from './format';

/** Regras de arquivos que não dependem do aparelho: nomes, tipos e limites, iguais aos do `FileDrop` do web. */

/** Arquivo escolhido no aparelho, ainda não enviado. */
export interface PickedFile {
  uri: string;
  name: string;
  mime: string;
  /** Tamanho em bytes. */
  size: number;
}

export interface FileRequest {
  /** Caminho na API (ex.: `/documents/{id}/download`). Links externos não passam por aqui. */
  path: string;
  query?: Record<string, string | number | boolean | null | undefined>;
  /** Nome usado quando o servidor não informa um. */
  name?: string;
  /** Título do visualizador; sem ele, aparece o nome do arquivo. */
  title?: string;
}

export interface PickOptions {
  multiple?: boolean;
  /** Formatos aceitos, como no `accept` do web: `.pdf,.docx,image/*`. */
  accept?: string;
  /** Uma foto só, com o recorte quadrado do iPhone, que a entrega reduzida: para a foto de perfil. */
  square?: boolean;
}

export const BINARY = 'application/octet-stream';

/** Tipos de cada extensão. O primeiro é o do envio; para nomear pelo tipo, vale a primeira extensão que o traz. */
const TYPES: Record<string, string[]> = {
  pdf: ['application/pdf'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  doc: ['application/msword'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  xls: ['application/vnd.ms-excel'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ppt: ['application/vnd.ms-powerpoint'],
  odt: ['application/vnd.oasis.opendocument.text'],
  ods: ['application/vnd.oasis.opendocument.spreadsheet'],
  odp: ['application/vnd.oasis.opendocument.presentation'],
  rtf: ['application/rtf', 'text/rtf'],
  txt: ['text/plain'],
  csv: ['text/csv'],
  json: ['application/json'],
  xml: ['application/xml', 'text/xml'],
  jpg: ['image/jpeg', 'image/jpg'],
  jpeg: ['image/jpeg', 'image/jpg'],
  png: ['image/png'],
  gif: ['image/gif'],
  webp: ['image/webp'],
  bmp: ['image/bmp'],
  tiff: ['image/tiff'],
  tif: ['image/tiff'],
  heic: ['image/heic'],
  heif: ['image/heif'],
  zip: ['application/zip', 'application/x-zip-compressed'],
  rar: ['application/vnd.rar', 'application/x-rar-compressed'],
  '7z': ['application/x-7z-compressed'],
  gz: ['application/gzip'],
  mp3: ['audio/mpeg'],
  m4a: ['audio/mp4', 'audio/x-m4a'],
  ogg: ['audio/ogg', 'video/ogg'],
  wav: ['audio/wav', 'audio/x-wav'],
  mp4: ['video/mp4', 'audio/mp4'],
  webm: ['video/webm', 'audio/webm'],
  mov: ['video/quicktime'],
  tsr: ['application/timestamp-reply'],
};

const EXTENSION_BY_TYPE = new Map<string, string>();
for (const [extension, types] of Object.entries(TYPES))
  for (const type of types) if (!EXTENSION_BY_TYPE.has(type)) EXTENSION_BY_TYPE.set(type, extension);

/** Conteúdos que servem a muitas extensões: .log e .md são texto, .docx é um zip. A do nome vale mais. */
const GENERIC = ['text/plain', 'application/zip', 'application/x-zip-compressed'];

/** Tipo sem parâmetros, em minúsculas (`text/csv; charset=utf-8` → `text/csv`). */
const cleanType = (type?: string | null) => (type ?? '').split(';')[0].trim().toLowerCase();

export const extensionOf = (name: string) => /\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1].toLowerCase() ?? '';

export const typeOf = (name: string) => TYPES[extensionOf(name)]?.[0] ?? BINARY;

/** O visualizador do iPhone escolhe como mostrar pela extensão: ela entra quando falta ou não combina com o conteúdo. */
export function withExtension(name: string, type?: string | null): string {
  const mime = cleanType(type);
  const expected = EXTENSION_BY_TYPE.get(mime);
  const current = extensionOf(name);
  if (!expected || TYPES[current]?.includes(mime)) return name;
  if (GENERIC.includes(mime) && /^[a-z7]/.test(current)) return name;
  return `${name}.${expected}`;
}

const utf8Length = (text: string) => new TextEncoder().encode(text).length;
/** O iOS aceita 255 bytes por nome; a folga é para a extensão que ainda pode entrar. */
const MAX_NAME_BYTES = 200;

/** Nome que pode virar arquivo no aparelho: sem pastas, sem caracteres invisíveis e no tamanho que o iOS aceita. */
export function sanitizeFileName(name: string): string {
  const clean = name
    .normalize('NFC')
    // Controles e marcas de direção de texto, que disfarçam a extensão verdadeira ("fdp.exe" lido como "exe.pdf").
    .replace(
      /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ud800-\udfff]/gu,
      '',
    )
    .replace(/[\\/:]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (utf8Length(clean) <= MAX_NAME_BYTES) return clean;
  const extension = extensionOf(clean);
  const suffix = extension ? clean.slice(-extension.length - 1) : '';
  const stem = [...clean.slice(0, clean.length - suffix.length)];
  while (stem.length && utf8Length(stem.join('')) + suffix.length > MAX_NAME_BYTES) stem.pop();
  return `${stem.join('').trimEnd()}${suffix}`;
}

/** Nome do arquivo no `Content-Disposition`: `filename*` (UTF-8) antes de `filename`. */
export function nameFromHeader(header?: string | null): string | null {
  if (!header) return null;
  const extended = /(?:^|;)\s*filename\*\s*=\s*"?([\w-]+)'[^']*'([^;"]+)/i.exec(header);
  if (extended) {
    try {
      return decodeURIComponent(extended[2].trim());
    } catch {
      // Sequência inválida: vale o `filename` simples, se houver.
    }
  }
  const quoted = /(?:^|;)\s*filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(header);
  if (quoted) return quoted[1].replace(/\\(.)/g, '$1') || null;
  return /(?:^|;)\s*filename\s*=\s*([^;"]+)/i.exec(header)?.[1].trim() || null;
}

/** Nome final de um arquivo baixado. */
export function downloadName(disposition?: string | null, type?: string | null, fallback?: string): string {
  const name =
    sanitizeFileName(nameFromHeader(disposition) ?? '') || sanitizeFileName(fallback ?? '') || 'Arquivo';
  return withExtension(name, type);
}

const rulesOf = (accept?: string) =>
  accept
    ?.toLowerCase()
    .split(',')
    .map((rule) => rule.trim())
    .filter(Boolean) ?? [];

/** A mesma conferência do `accept` do web: extensão, tipo exato ou família (`image/*`). */
export function matchesAccept(file: Pick<PickedFile, 'name' | 'mime'>, accept?: string): boolean {
  const rules = rulesOf(accept);
  return (
    !rules.length ||
    rules.some((rule) =>
      rule.startsWith('.')
        ? file.name.toLowerCase().endsWith(rule)
        : rule.endsWith('/*')
          ? file.mime.startsWith(rule.slice(0, -1))
          : file.mime === rule,
    )
  );
}

/** Fotos da câmera e da galeria chegam em JPEG. */
export const acceptsPhotos = (accept?: string) =>
  matchesAccept({ name: 'foto.jpg', mime: 'image/jpeg' }, accept);

/** Tipos para o seletor do iPhone. Com um formato que ele não conhece, mostra tudo, e a conferência vem depois. */
export function pickerTypes(accept?: string): string[] {
  const types = rulesOf(accept).map((rule) => {
    if (rule.startsWith('.')) return TYPES[rule.slice(1)]?.[0];
    return rule.endsWith('/*') || EXTENSION_BY_TYPE.has(rule) ? rule : undefined;
  });
  return types.length && types.every((type) => type !== undefined)
    ? [...new Set(types as string[])]
    : ['*/*'];
}

export interface FileLimits {
  accept?: string;
  maxFiles?: number;
  maxBytesEach?: number;
  /** Soma por envio. `Infinity` quando cada arquivo vai num envio próprio. */
  maxBytesTotal?: number;
  /** Arquivos já escolhidos: contam na quantidade, na soma e na repetição. */
  current?: PickedFile[];
}

/** Confere os arquivos novos. `accepted` traz só os que entram; `messages`, o motivo de cada recusa, como no web. */
export function validateFiles(
  files: PickedFile[],
  {
    accept,
    maxFiles = UPLOAD_MAX_FILES,
    maxBytesEach = UPLOAD_MAX_FILE_BYTES,
    maxBytesTotal = UPLOAD_MAX_TOTAL_BYTES,
    current = [],
  }: FileLimits = {},
): { accepted: PickedFile[]; messages: string[] } {
  const accepted: PickedFile[] = [];
  const messages: string[] = [];
  let total = totalBytes(current);
  for (const file of files) {
    const chosen = [...current, ...accepted];
    if (!matchesAccept(file, accept)) messages.push(`${file.name}: formato não permitido.`);
    else if (file.size > maxBytesEach)
      messages.push(`${file.name}: excede o limite de ${bytes(maxBytesEach)}.`);
    else if (chosen.some((item) => item.name === file.name && item.size === file.size))
      messages.push(`${file.name}: arquivo já selecionado.`);
    else if (chosen.length >= maxFiles) messages.push(`${file.name}: limite de arquivos atingido.`);
    else if (total + file.size > maxBytesTotal)
      messages.push(`${file.name}: ultrapassa o limite de ${bytes(maxBytesTotal)} por envio.`);
    else {
      accepted.push(file);
      total += file.size;
    }
  }
  return { accepted, messages };
}

export const totalBytes = (files: Pick<PickedFile, 'size'>[]) =>
  files.reduce((sum, file) => sum + file.size, 0);
