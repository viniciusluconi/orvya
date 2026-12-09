import type { CSSProperties } from 'react';
import { Icon, type IconName, type IconSize } from '@orvya/ui';

const FILE_ICON = new Map<string, IconName>([
  ['xls', 'file-excel'],
  ['xlsx', 'file-excel'],
  ['csv', 'file-csv'],
  ['png', 'file-image'],
  ['jpg', 'file-image'],
  ['jpeg', 'file-image'],
  ['webp', 'file-image'],
  ['gif', 'file-image'],
  ['zip', 'file-zipper'],
]);

/**
 * PDF e Word com os desenhos coloridos próprios (desde 29/11/2026), em public/assets/icons/file-types: o PDF da SVG Repo
 * (svgrepo.com/show/255818) e o Word do vscode-icons (svgrepo.com/show/374187). Os demais tipos seguem o catálogo de
 * ícones do app, na cor do texto.
 */
const FILE_IMAGE = new Map<string, string>([
  ['pdf', '/assets/icons/file-types/pdf.svg'],
  ['doc', '/assets/icons/file-types/word.svg'],
  ['docx', '/assets/icons/file-types/word.svg'],
]);

export function FileTypeIcon({ fileName, size = 'md' }: { fileName: string; size?: IconSize }) {
  const ext = /\.([^.]+)$/.exec(fileName)?.[1].toLowerCase() ?? '';
  const image = FILE_IMAGE.get(ext);
  // A mesma caixa dos ícones do catálogo (`app-icon`, no degrau `size`), com a imagem ocupando a caixa inteira.
  if (image)
    return (
      <span
        aria-hidden
        data-symbol={`file-${ext}`}
        className="app-icon"
        style={{ '--icon-size': `var(--icon-${size})` } as CSSProperties}
      >
        <img src={image} alt="" draggable={false} className="block size-full object-contain" />
      </span>
    );
  return <Icon name={FILE_ICON.get(ext) ?? 'paperclip'} size={size} aria-hidden />;
}
