import type { IconName } from '@orvya/ui/icons';

/**
 * Anexos do chat do Assistente (colados, arrastados ou escolhidos no "+"): os mesmos tipos e limites do servidor
 * (OfficeChatAttachments), conferidos antes de entrarem na caixa para a pessoa saber na hora o que não vai.
 */
export const MAX_ATTACHMENTS = 4;

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const PDF_TYPE = 'application/pdf';
const TEXT_TYPES = [
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'text/xml',
  'application/xml',
];
/** Arquivos de texto chegam muitas vezes sem tipo (ou com um tipo do sistema): a extensão decide. */
const TEXT_BY_EXTENSION: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
};

const MB = 1024 * 1024;
const MAX_TOTAL = 20 * MB;

/** Para o seletor de arquivos do "+". */
export const ATTACHMENT_ACCEPT = [
  ...IMAGE_TYPES,
  PDF_TYPE,
  ...TEXT_TYPES,
  ...Object.keys(TEXT_BY_EXTENSION).map((ext) => `.${ext}`),
].join(',');

export interface ComposerAttachment {
  id: string;
  file: File;
  name: string;
  type: string;
  size: number;
  /** Miniatura das imagens (URL do objeto), para a mensagem na tela até o servidor responder. */
  preview: string | null;
}

export interface AttachmentBody {
  name: string;
  type: string;
  data: string;
}

/** Tipo aceito do arquivo, ou null quando o Assistente não lê esse tipo. */
export function attachmentType(file: File): string | null {
  const type = file.type.toLowerCase();
  if (IMAGE_TYPES.includes(type) || type === PDF_TYPE || TEXT_TYPES.includes(type)) return type;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return TEXT_BY_EXTENSION[ext] ?? null;
}

function limit(type: string) {
  return IMAGE_TYPES.includes(type) ? 5 * MB : type === PDF_TYPE ? 10 * MB : MB;
}

/** Nome para o que foi colado sem nome (print de tela: "image.png"). */
function nameFor(file: File, type: string) {
  if (file.name && file.name !== 'image.png') return file.name;
  const stamp = new Date()
    .toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    .replace(/[/:,\s]+/g, '-');
  return `imagem-colada-${stamp}.${type.split('/')[1] ?? 'png'}`;
}

/**
 * Confere os arquivos novos diante dos que já estão na caixa (quantos são e quanto pesam juntos). Devolve os aceitos, com
 * o tipo conferido no próprio arquivo (o .md sem tipo vira text/markdown) e nome para o print colado ("image.png"), e, se
 * algum ficou de fora, o motivo do primeiro.
 */
export function checkAttachments(
  current: readonly { size: number }[],
  files: File[],
): { files: File[]; error: string | null } {
  const accepted: File[] = [];
  let error: string | null = null;
  let count = current.length;
  let total = current.reduce((sum, a) => sum + a.size, 0);
  for (const file of files) {
    const type = attachmentType(file);
    if (!type) {
      error ??= `«${file.name || 'arquivo'}»: o Assistente lê imagens (PNG, JPEG, WebP, GIF), PDF e arquivos de texto.`;
      continue;
    }
    if (count >= MAX_ATTACHMENTS) {
      error ??= `Anexe até ${MAX_ATTACHMENTS} arquivos por mensagem.`;
      break;
    }
    if (file.size > limit(type)) {
      error ??= `«${file.name}» passa de ${limit(type) / MB} MB.`;
      continue;
    }
    if (total + file.size > MAX_TOTAL) {
      error ??= `Os anexos passam de ${MAX_TOTAL / MB} MB juntos.`;
      continue;
    }
    total += file.size;
    count += 1;
    const name = nameFor(file, type);
    accepted.push(
      name === file.name && type === file.type
        ? file
        : new File([file], name, { type, lastModified: file.lastModified }),
    );
  }
  return { files: accepted, error };
}

/**
 * O anexo como segue para a conversa: o arquivo, o tipo conferido e uma miniatura própria das imagens (a da caixa é
 * liberada quando ela limpa; esta fica com a mensagem).
 */
export function toComposerAttachment(file: File, id: string): ComposerAttachment {
  const type = attachmentType(file) ?? file.type;
  return {
    id,
    file,
    name: file.name,
    type,
    size: file.size,
    preview:
      IMAGE_TYPES.includes(type) && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : null,
  };
}

/** Conteúdo em base64, para o corpo da mensagem. */
export async function attachmentBody(a: ComposerAttachment): Promise<AttachmentBody> {
  const bytes = new Uint8Array(await a.file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: a.name, type: a.type, data: btoa(binary) };
}

export function attachmentIcon(type: string): IconName {
  return type.startsWith('image/') ? 'file-image' : type === PDF_TYPE ? 'file-pdf' : 'file-alt';
}

export function formatSize(bytes: number) {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < MB
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / MB).toFixed(1).replace('.', ',')} MB`;
}
