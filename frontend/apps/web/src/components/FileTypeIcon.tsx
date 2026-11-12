import { Icon, ICON_SIZES, type IconSize } from '@orvya/ui';

/** Ícones próprios por extensão (em public/file-icons); as demais usam o clipe do pacote de ícones. */
const FILE_ICON: Record<string, string> = {
  doc: '/file-icons/word.svg',
  docx: '/file-icons/word.svg',
  pdf: '/file-icons/pdf.svg',
};

/** Ícone do tipo do arquivo pela extensão do nome: Word, PDF ou o clipe genérico, no degrau da escala de ícones. */
export function FileTypeIcon({ fileName, size = 'md' }: { fileName: string; size?: IconSize }) {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  const src = fileName.includes('.') ? FILE_ICON[ext] : undefined;
  if (!src) return <Icon name="attach_file" size={size} aria-hidden />;
  const px = ICON_SIZES[size];
  return <img src={src} alt="" aria-hidden width={px} height={px} className="shrink-0" style={{ width: px, height: px }} />;
}
