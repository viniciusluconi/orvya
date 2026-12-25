import { View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { colors } from '@/theme';
import { Glyph, type IconName } from './Icon';

/**
 * Desenhos coloridos de apps/web/public/assets/icons/file-types, com o estilo passado para atributos, que é o que o
 * react-native-svg lê por igual em todas as formas. O teste compara com os arquivos do web.
 */
export const FILE_DRAWINGS = {
  pdf: '<svg viewBox="0 0 512 512"><path fill="#E2E5E7" d="M128,0c-17.6,0-32,14.4-32,32v448c0,17.6,14.4,32,32,32h320c17.6,0,32-14.4,32-32V128L352,0H128z"/><path fill="#B0B7BD" d="M384,128h96L352,0v96C352,113.6,366.4,128,384,128z"/><polygon fill="#CAD1D8" points="480,224 384,128 480,128 "/><path fill="#F15642" d="M416,416c0,8.8-7.2,16-16,16H48c-8.8,0-16-7.2-16-16V256c0-8.8,7.2-16,16-16h352c8.8,0,16,7.2,16,16 V416z"/><g><path fill="#FFFFFF" d="M101.744,303.152c0-4.224,3.328-8.832,8.688-8.832h29.552c16.64,0,31.616,11.136,31.616,32.48 c0,20.224-14.976,31.488-31.616,31.488h-21.36v16.896c0,5.632-3.584,8.816-8.192,8.816c-4.224,0-8.688-3.184-8.688-8.816V303.152z M118.624,310.432v31.872h21.36c8.576,0,15.36-7.568,15.36-15.504c0-8.944-6.784-16.368-15.36-16.368H118.624z"/><path fill="#FFFFFF" d="M196.656,384c-4.224,0-8.832-2.304-8.832-7.92v-72.672c0-4.592,4.608-7.936,8.832-7.936h29.296 c58.464,0,57.184,88.528,1.152,88.528H196.656z M204.72,311.088V368.4h21.232c34.544,0,36.08-57.312,0-57.312H204.72z"/><path fill="#FFFFFF" d="M303.872,312.112v20.336h32.624c4.608,0,9.216,4.608,9.216,9.072c0,4.224-4.608,7.68-9.216,7.68 h-32.624v26.864c0,4.48-3.184,7.92-7.664,7.92c-5.632,0-9.072-3.44-9.072-7.92v-72.672c0-4.592,3.456-7.936,9.072-7.936h44.912 c5.632,0,8.96,3.344,8.96,7.936c0,4.096-3.328,8.704-8.96,8.704h-37.248V312.112z"/></g><path fill="#CAD1D8" d="M400,432H96v16h304c8.8,0,16-7.2,16-16v-16C416,424.8,408.8,432,400,432z"/></svg>',
  word: '<svg viewBox="0 0 32 32"><defs><linearGradient id="a" x1="4.494" y1="-1712.086" x2="13.832" y2="-1695.914" gradientTransform="translate(0 1720)" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2368c4"/><stop offset="0.5" stop-color="#1a5dbe"/><stop offset="1" stop-color="#1146ac"/></linearGradient></defs><path d="M28.806,3H9.705A1.192,1.192,0,0,0,8.512,4.191h0V9.5l11.069,3.25L30,9.5V4.191A1.192,1.192,0,0,0,28.806,3Z" fill="#41a5ee"/><path d="M30,9.5H8.512V16l11.069,1.95L30,16Z" fill="#2b7cd3"/><path d="M8.512,16v6.5L18.93,23.8,30,22.5V16Z" fill="#185abd"/><path d="M9.705,29h19.1A1.192,1.192,0,0,0,30,27.809h0V22.5H8.512v5.309A1.192,1.192,0,0,0,9.705,29Z" fill="#103f91"/><path d="M16.434,8.2H8.512V24.45h7.922a1.2,1.2,0,0,0,1.194-1.191V9.391A1.2,1.2,0,0,0,16.434,8.2Z" opacity="0.1"/><path d="M15.783,8.85H8.512V25.1h7.271a1.2,1.2,0,0,0,1.194-1.191V10.041A1.2,1.2,0,0,0,15.783,8.85Z" opacity="0.2"/><path d="M15.783,8.85H8.512V23.8h7.271a1.2,1.2,0,0,0,1.194-1.191V10.041A1.2,1.2,0,0,0,15.783,8.85Z" opacity="0.2"/><path d="M15.132,8.85H8.512V23.8h6.62a1.2,1.2,0,0,0,1.194-1.191V10.041A1.2,1.2,0,0,0,15.132,8.85Z" opacity="0.2"/><path d="M3.194,8.85H15.132a1.193,1.193,0,0,1,1.194,1.191V21.959a1.193,1.193,0,0,1-1.194,1.191H3.194A1.192,1.192,0,0,1,2,21.959V10.041A1.192,1.192,0,0,1,3.194,8.85Z" fill="url(#a)"/><path d="M6.9,17.988c.023.184.039.344.046.481h.028c.01-.13.032-.287.065-.47s.062-.338.089-.465l1.255-5.407h1.624l1.3,5.326a7.761,7.761,0,0,1,.162,1h.022a7.6,7.6,0,0,1,.135-.975l1.039-5.358h1.477l-1.824,7.748H10.591L9.354,14.742q-.054-.222-.122-.578t-.084-.52H9.127q-.021.189-.084.561c-.042.249-.075.432-.1.552L7.78,19.871H6.024L4.19,12.127h1.5l1.131,5.418A4.469,4.469,0,0,1,6.9,17.988Z" fill="#fff"/></svg>',
} as const;

type FileKind = keyof typeof FILE_DRAWINGS | IconName;

const BY_EXTENSION = new Map<string, FileKind>([
  ['pdf', 'pdf'],
  ['doc', 'word'],
  ['docx', 'word'],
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

const BY_MIME: [RegExp, FileKind][] = [
  [/^application\/pdf\b/, 'pdf'],
  [/^application\/(msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document)\b/, 'word'],
  [/^application\/(vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet)\b/, 'file-excel'],
  [/^text\/csv\b/, 'file-csv'],
  [/^image\//, 'file-image'],
  [/^application\/(zip|x-zip-compressed)\b/, 'file-zipper'],
];

/** Vale a extensão do nome, como no web; o tipo informado só decide quando ela falta ou não é conhecida. */
export function fileKindOf(name?: string | null, mime?: string | null): FileKind {
  const extension = /\.([^.]+)$/.exec(name ?? '')?.[1].toLowerCase() ?? '';
  const type = (mime ?? '').toLowerCase();
  return BY_EXTENSION.get(extension) ?? BY_MIME.find(([pattern]) => pattern.test(type))?.[1] ?? 'paperclip';
}

export interface FileTypeIconProps {
  /** Nome do arquivo, com a extensão. */
  name?: string | null;
  /** Tipo informado pelo servidor ou pelo seletor de arquivos, para nomes sem extensão. */
  mime?: string | null;
  /** Lado da caixa: 24 nas linhas e nos cartões; 32 onde o arquivo é o assunto. */
  size?: number;
}

/** Ícone do tipo do arquivo: PDF e Word coloridos, os demais no traço do app. Decorativo, ao lado do nome. */
export function FileTypeIcon({ name, mime, size = 24 }: FileTypeIconProps) {
  const kind = fileKindOf(name, mime);
  if (kind !== 'pdf' && kind !== 'word') return <Glyph name={kind} size={size} color={colors.muted} />;
  return (
    <View style={{ width: size, height: size }} aria-hidden pointerEvents="none">
      <SvgXml xml={FILE_DRAWINGS[kind]} width={size} height={size} />
    </View>
  );
}
