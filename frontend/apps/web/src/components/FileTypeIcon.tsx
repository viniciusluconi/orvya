import { Icon, type IconName, type IconSize } from '@orvya/ui';

const FILE_ICON = new Map<string, IconName>([
  ['doc', 'file-word'], ['docx', 'file-word'], ['pdf', 'file-pdf'],
  ['xls', 'file-excel'], ['xlsx', 'file-excel'], ['csv', 'file-csv'],
  ['png', 'file-image'], ['jpg', 'file-image'], ['jpeg', 'file-image'],
  ['webp', 'file-image'], ['gif', 'file-image'], ['zip', 'file-zipper'],
]);

export function FileTypeIcon({ fileName, size = 'md' }: { fileName: string; size?: IconSize }) {
  const ext = /\.([^.]+)$/.exec(fileName)?.[1].toLowerCase();
  const name = FILE_ICON.get(ext ?? '') ?? 'paperclip';
  return <Icon name={name} size={size} aria-hidden />;
}
