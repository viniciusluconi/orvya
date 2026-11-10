import { Icon } from '@orvya/ui';

/** Ícones próprios por extensão (em public/file-icons); as demais usam o clipe do pacote de ícones. */
const FILE_ICON: Record<string, string> = {
  doc: '/file-icons/word.svg',
  docx: '/file-icons/word.svg',
  pdf: '/file-icons/pdf.svg',
};

/** Ícone do tipo do arquivo pela extensão do nome: Word, PDF ou o clipe genérico. */
export function FileTypeIcon({ fileName, size = 20 }: { fileName: string; size?: number }) {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  const src = fileName.includes('.') ? FILE_ICON[ext] : undefined;
  if (!src) return <Icon name="attach_file" size={size} aria-hidden />;
  return <img src={src} alt="" aria-hidden width={size} height={size} className="shrink-0" style={{ width: size, height: size }} />;
}
