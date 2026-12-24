import { useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { UPLOAD_LIMITS } from '@orvya/shared';
import {
  acceptsPhotos,
  pickDocuments,
  pickPhotos,
  takePhoto,
  validateFiles,
  type FileLimits,
  type PickedFile,
} from '@/lib/files';
import { bytes } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { colors, radius, size as sizes, space } from '@/theme';
import { Button, IconButton } from './Button';
import { Icon, type IconName } from './Icon';
import type { MenuContent, MenuIcon } from './Menu';
import { useFill } from './Surface';
import { Text } from './Text';

const EXTENSION_ICON: Record<string, IconName> = {
  pdf: 'file-pdf',
  doc: 'file-word',
  docx: 'file-word',
  xls: 'file-excel',
  xlsx: 'file-excel',
  csv: 'file-csv',
  zip: 'file-zipper',
};

/** Ícone do arquivo, com os mesmos grupos do web. A extensão decide; o tipo só ajuda nas imagens. */
export function fileIcon(name: string, mime?: string | null): IconName {
  const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';
  if (EXTENSION_ICON[extension]) return EXTENSION_ICON[extension];
  if (mime?.startsWith('image/') || /^(png|jpe?g|webp|gif|hei[cf]|tiff?|bmp)$/.test(extension))
    return 'file-image';
  return mime === 'application/pdf' ? 'file-pdf' : 'paperclip';
}

export interface AttachmentRowProps {
  name: string;
  /** Tamanho em bytes. */
  size?: number | null;
  mime?: string | null;
  /** Texto no lugar do tamanho (ex.: "Documento do Orvya"). */
  description?: string;
  /** Abre o arquivo. */
  onPress?: () => void;
  onRemove?: () => void;
  /** Nome da ação de tirar o arquivo, lido pelo VoiceOver; "Excluir {nome}" quando ele sai do servidor. */
  removeLabel?: string;
  /** Outras ações do arquivo, no "…". */
  menu?: MenuContent;
  /** Baixando, enviando ou excluindo: gira no lugar do ícone e trava os toques. */
  loading?: boolean;
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** Linha de um arquivo: ícone, nome, tamanho e as ações. */
export function AttachmentRow({
  name,
  size,
  mime,
  description,
  onPress,
  onRemove,
  removeLabel = `Remover ${name}`,
  menu,
  loading,
  trailing,
  style,
}: AttachmentRowProps) {
  const detail = description ?? (size ? bytes(size) : '');
  return (
    <View style={[styles.row, style]}>
      {/* Os botões ficam ao lado da área de abrir, e não dentro dela, para o VoiceOver alcançar cada um. */}
      <Pressable
        accessible
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={detail ? `${name}, ${detail}` : name}
        accessibilityHint={onPress ? 'Abre o arquivo' : undefined}
        accessibilityState={{ busy: !!loading, disabled: onPress ? !!loading : undefined }}
        disabled={!onPress || loading}
        onPress={onPress}
        style={({ pressed }) => [styles.main, pressed && { backgroundColor: colors.pressed }]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={colors.muted} style={styles.spinner} />
        ) : (
          <Icon name={fileIcon(name, mime)} color={colors.muted} />
        )}
        <View style={styles.texts}>
          <Text numberOfLines={2}>{name}</Text>
          {!!detail && (
            <Text variant="small" tone="muted">
              {detail}
            </Text>
          )}
        </View>
      </Pressable>
      {trailing}
      {onRemove && (
        <IconButton icon="trash-alt" label={removeLabel} small disabled={loading} onPress={onRemove} />
      )}
      {menu && (
        <IconButton icon="ellipsis-h" label={`Mais ações de ${name}`} small disabled={loading} menu={menu} />
      )}
    </View>
  );
}

/** Arquivos escolhidos e ainda não enviados. */
export function PickedFiles({
  files,
  onRemove,
  disabled,
  style,
}: {
  files: PickedFile[];
  onRemove: (file: PickedFile) => void;
  /** Durante o envio. */
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const fill = useFill();
  if (!files.length) return null;
  return (
    <View style={[styles.list, style]}>
      {files.map((file) => (
        <AttachmentRow
          key={file.uri}
          name={file.name}
          size={file.size}
          mime={file.mime}
          onRemove={disabled ? undefined : () => onRemove(file)}
          style={[styles.framed, { backgroundColor: fill }]}
        />
      ))}
    </View>
  );
}

export type Source = 'camera' | 'photos' | 'files';
/** De onde vem um arquivo: a mesma lista, na mesma ordem, em todo botão que anexa. */
export const SOURCES: { source: Source; label: string; icon: MenuIcon }[] = [
  { source: 'camera', label: 'Câmera', icon: 'camera' },
  { source: 'photos', label: 'Fotos', icon: 'file-image' },
  { source: 'files', label: 'Arquivos', icon: 'file-alt' },
];
const FAILURES: Record<Source, string> = {
  files: 'Não foi possível abrir o arquivo escolhido. Tente de novo.',
  photos: 'Não foi possível carregar as fotos. Tente de novo.',
  camera: 'Não foi possível usar a câmera. Tente de novo.',
};

async function pickFrom(
  source: Source,
  multiple: boolean,
  accept?: string,
): Promise<{ files: PickedFile[]; failure?: string }> {
  try {
    if (source === 'camera') return { files: await takePhoto() };
    return {
      files: await (source === 'photos' ? pickPhotos({ multiple }) : pickDocuments({ multiple, accept })),
    };
  } catch {
    return { files: [], failure: FAILURES[source] };
  }
}

export interface AddFileButtonProps extends Omit<FileLimits, 'current'> {
  /** Só os arquivos novos que passaram na conferência. Sem `multiple`, um só, no lugar do anterior. */
  onPick: (files: PickedFile[]) => void;
  multiple?: boolean;
  /** Arquivos já escolhidos nesta tela, para os limites e a repetição. */
  current?: PickedFile[];
  label?: string;
  /** `box`, o botão largo dos formulários; `small`, do tamanho do texto (ex.: "Adicionar anexo"). */
  variant?: 'box' | 'small';
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Escolha de arquivos: app Arquivos, fotos ou câmera. Confere os limites e mostra embaixo o que não entrou. */
export function AddFileButton({
  onPick,
  multiple = true,
  accept,
  maxFiles = UPLOAD_LIMITS.maxFiles,
  maxBytesEach = UPLOAD_LIMITS.maxSize,
  maxBytesTotal = UPLOAD_LIMITS.maxTotalSize,
  current,
  label = 'Adicionar arquivo',
  variant = 'box',
  loading,
  disabled,
  style,
}: AddFileButtonProps) {
  const [picking, setPicking] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);
  const busy = picking || !!loading;

  const pick = async (source: Source) => {
    setPicking(true);
    const { files, failure } = await pickFrom(source, multiple, accept);
    setPicking(false);
    if (!files.length && !failure) return;
    const result = validateFiles(files, {
      accept,
      maxFiles: multiple ? maxFiles : 1,
      maxBytesEach,
      maxBytesTotal,
      current: multiple ? current : undefined,
    });
    const refused = failure ? [failure] : result.messages;
    setMessages(refused);
    if (refused.length) {
      haptics.warning();
      AccessibilityInfo.announceForAccessibility(refused.join(' '));
    }
    if (result.accepted.length) onPick(result.accepted);
  };

  // Formatos que não incluem imagens vão direto aos arquivos.
  const sources = acceptsPhotos(accept) && {
    actions: SOURCES.map(({ source, ...option }) => ({ ...option, onPress: () => void pick(source) })),
  };

  return (
    <View style={style}>
      <Button
        title={label}
        variant="neutral"
        size={variant === 'small' ? 'md' : 'lg'}
        icon="paperclip"
        loading={busy}
        disabled={disabled}
        menu={sources || undefined}
        onPress={() => void pick('files')}
        style={variant === 'small' && styles.small}
      />
      {messages.length > 0 && (
        <View style={styles.messages}>
          {messages.map((message, index) => (
            <Text key={`${index} ${message}`} tone="danger">
              {message}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: sizes.touch,
    paddingVertical: space.xs,
    borderRadius: radius.control,
  },
  spinner: { width: 20, height: 20 },
  texts: { flex: 1 },
  list: { gap: space.sm },
  framed: { paddingLeft: space.md, paddingRight: space.sm, borderRadius: radius.control },
  small: { alignSelf: 'flex-start' },
  messages: { gap: space.xs, paddingTop: space.sm },
});
