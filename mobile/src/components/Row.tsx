import { createContext, use, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, View, type StyleProp, type ViewStyle } from 'react-native';
import { haptics } from '@/lib/haptics';
import { colors, hairline, iconSize, size, space } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Menu, spokenActions, visibleActions, type MenuContent } from './Menu';
import { Block, RowLine, useBackdrop, useInBlock } from './Surface';
import { Text } from './Text';

/** Diz às linhas que uma delas é a última do bloco, para ela não riscar a borda de baixo. */
export const LastRow = createContext(false);

export interface RowProps {
  onPress?: () => void;
  /** Ações da linha: segurar o dedo abre o menu do iPhone, com a linha em destaque. */
  menu?: MenuContent;
  /** Antes do texto: avatar, ícone ou caixa de marcar. */
  leading?: ReactNode;
  children: ReactNode;
  /** Depois do texto: valor, contador ou botões. */
  trailing?: ReactNode;
  /** Linha marcada numa seleção. */
  selected?: boolean;
  /** Linha aberta a partir de uma notificação. */
  highlighted?: boolean;
  /** Sem a linha divisória. */
  last?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityActions?: { name: string; label: string }[];
  onAccessibilityAction?: (name: string) => void;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** Linha de lista de ponta a ponta, com a divisória fina e recuada do iPhone, no lugar das tabelas do web. */
export function Row({
  onPress,
  menu,
  leading,
  children,
  trailing,
  selected,
  highlighted,
  last,
  accessibilityActions = [],
  onAccessibilityAction,
  style,
  ...props
}: RowProps) {
  const closing = use(LastRow);
  const inBlock = useInBlock();
  const look = [
    styles.row,
    { backgroundColor: useBackdrop() },
    highlighted && { backgroundColor: colors.primarySoft },
    selected && { backgroundColor: colors.neutral },
  ];
  const content = (
    <>
      {leading}
      <View style={styles.body}>
        <View style={styles.content}>{children}</View>
        {trailing}
        {!(last ?? closing) && (
          <View pointerEvents="none" style={[styles.line, !inBlock && styles.lineToEdge]} />
        )}
      </View>
    </>
  );
  const spoken = [...accessibilityActions, ...spokenActions(menu)];
  // Linha que só informa: como botão desligado, o VoiceOver a leria "indisponível" e não alcançaria os botões de dentro.
  if (!onPress && !spoken.length)
    return (
      <View {...props} accessible={!!props.accessibilityLabel} style={[look, style]}>
        {content}
      </View>
    );
  const row = (
    <Pressable
      {...props}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={{ selected }}
      accessibilityActions={spoken.length ? spoken : undefined}
      onAccessibilityAction={
        spoken.length
          ? ({ nativeEvent: { actionName } }) => {
              const action = menu && visibleActions(menu).find(({ label }) => label === actionName);
              if (action) action.onPress();
              else onAccessibilityAction?.(actionName);
            }
          : undefined
      }
      onPress={onPress}
      style={({ pressed }) => [look, pressed && { backgroundColor: colors.pressed }, style]}
    >
      {content}
    </Pressable>
  );
  if (!menu) return row;
  return (
    <Menu menu={menu} trigger="hold">
      {row}
    </Menu>
  );
}

/** Nome em destaque de uma linha: azul e seminegrito, como os nomes clicáveis das listas do web. */
export function RowTitle({
  children,
  lines = 1,
  done,
}: {
  children: string;
  lines?: number;
  done?: boolean;
}) {
  return (
    <Text
      variant="strong"
      tone={done ? 'muted' : 'primary'}
      numberOfLines={lines}
      style={done && styles.done}
    >
      {children}
    </Text>
  );
}

/** Texto secundário de uma linha. */
export function RowText({
  children,
  lines = 1,
  muted,
}: {
  children: string;
  lines?: number;
  muted?: boolean;
}) {
  return (
    <Text numberOfLines={lines} tone={muted ? 'muted' : 'default'}>
      {children}
    </Text>
  );
}

/** Metadado pequeno com ícone (data, hora, quantidade). */
export function RowMeta({
  icon,
  children,
  tone = 'muted',
}: {
  icon?: IconName;
  children: string;
  tone?: 'muted' | 'danger' | 'default';
}) {
  const color = { muted: colors.muted, danger: colors.danger, default: colors.text }[tone];
  return (
    <View style={styles.meta}>
      {icon && <Icon name={icon} size="small" color={color} />}
      <Text variant="small" style={{ color }} numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

/** Grupo de linhas de menu ou de ajustes, num bloco só, como nos Ajustes do iPhone. */
export function MenuGroup({
  title,
  footer,
  children,
}: {
  title?: string;
  /** Explicação embaixo do bloco. */
  footer?: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.group}>
      {!!title && (
        <Text variant="strong" tone="muted" accessibilityRole="header" style={styles.aside}>
          {title}
        </Text>
      )}
      <Block>{children}</Block>
      {!!footer && (
        <Text variant="small" tone="muted" style={styles.aside}>
          {footer}
        </Text>
      )}
    </View>
  );
}

/** Linha de menu: ícone, texto, valor atual e a seta. Com `menu`, o toque abre a lista suspensa do iPhone. */
export function MenuRow({
  icon,
  label,
  description,
  value,
  badge,
  badgeLabel,
  danger,
  disabled,
  last,
  hideArrow,
  onPress,
  menu,
  testID,
}: {
  icon?: IconName;
  label: string;
  description?: string;
  /** Valor atual, à direita. */
  value?: string;
  badge?: ReactNode;
  /** O que o selo diz, para o VoiceOver. */
  badgeLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  last?: boolean;
  hideArrow?: boolean;
  onPress?: () => void;
  menu?: MenuContent;
  testID?: string;
}) {
  // Com rótulo próprio, o VoiceOver não lê os textos de dentro da linha: a descrição e o selo vão como valor dela.
  const details = [description, badgeLabel].filter(Boolean).join(', ');
  const spoken = {
    testID,
    accessibilityLabel: value ? `${label}, ${value}` : label,
    accessibilityValue: details ? { text: details } : undefined,
  };
  const content = (
    <>
      {icon && <Icon name={icon} color={danger ? colors.danger : colors.action} />}
      <View style={styles.menuText}>
        <Text variant="input" tone={danger ? 'danger' : 'default'} numberOfLines={2}>
          {label}
        </Text>
        {!!description && (
          <Text variant="small" tone="muted">
            {description}
          </Text>
        )}
      </View>
      {!!value && (
        <Text tone="muted" numberOfLines={1} style={styles.menuValue}>
          {value}
        </Text>
      )}
      {badge}
      {!hideArrow && !danger && (
        <Icon
          name={menu ? 'angle-down' : 'angle-right'}
          size="small"
          color={menu ? colors.action : colors.subtle}
        />
      )}
      {!last && <RowLine inset={icon ? space.lg + ICON_SPACE : space.lg} end={space.lg} />}
    </>
  );
  if (menu)
    return (
      <Menu {...spoken} menu={menu} disabled={disabled} style={[styles.menu, disabled && styles.disabled]}>
        {content}
      </Menu>
    );
  return (
    <Pressable
      {...spoken}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menu,
        pressed && { backgroundColor: colors.pressed },
        disabled && styles.disabled,
      ]}
    >
      {content}
    </Pressable>
  );
}

/** Ajuste liga e desliga, com o texto à esquerda, como nos Ajustes do iPhone. */
export function SwitchRow({
  icon,
  label,
  description,
  value,
  onChange,
  disabled,
  last,
}: {
  icon?: IconName;
  label: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  last?: boolean;
}) {
  return (
    <View style={[styles.menu, disabled && styles.disabled]}>
      {icon && <Icon name={icon} />}
      <View style={styles.menuText}>
        <Text variant="input">{label}</Text>
        {!!description && (
          <Text variant="small" tone="muted">
            {description}
          </Text>
        )}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          haptics.selection();
          onChange(next);
        }}
        trackColor={{ true: colors.primary, false: colors.neutralPressed }}
        ios_backgroundColor={colors.neutralPressed}
      />
      {!last && <RowLine inset={icon ? space.lg + ICON_SPACE : space.lg} end={space.lg} />}
    </View>
  );
}

/** Largura do ícone de uma linha com o respiro dele: a divisória começa no texto. */
const ICON_SPACE = iconSize.text + space.md;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  body: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.md, minWidth: 0 },
  content: { flex: 1, gap: 3, minWidth: 0 },
  // A divisória começa no texto, e não no ícone, como nas listas do iPhone.
  line: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -space.md,
    height: hairline,
    backgroundColor: colors.border,
  },
  lineToEdge: { right: -space.lg },
  done: { textDecorationLine: 'line-through' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexShrink: 1 },
  group: { gap: space.sm },
  aside: { paddingHorizontal: space.lg },
  menu: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + 8,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 2,
  },
  menuText: { flex: 1, gap: 2 },
  menuValue: { maxWidth: '45%' },
  disabled: { opacity: 0.5 },
});
