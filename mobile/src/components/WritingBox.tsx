import { useState, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputProps,
  type ViewProps,
} from 'react-native';
import { colors, size, space, typography } from '@/theme';
import type { TextInputRef } from './Field';
import { Glass } from './Glass';
import { Menu, type MenuContent } from './Menu';
import { PressScale } from './PressScale';

/** O mesmo limite do `Text` do app. */
const FONT_SCALE_MAX = 1.4;
/** Botões redondos da caixa e a distância deles à borda. */
const SIDE = 36;
const INSET = 10;
const LINE = typography.input.lineHeight;
/** Daqui para cima, com a letra no tamanho normal, o texto já tem a segunda linha. */
const SECOND_LINE = LINE * 1.8;

/** Altura da caixa vazia: uma linha só. */
export const WRITING_BOX_HEIGHT = SIDE + INSET * 2;

/**
 * Caixa de escrever, como a do app do Claude: uma pílula de vidro de uma linha, com um botão redondo em cada ponta. O texto
 * fica entre os botões enquanto cabe numa linha. Quando passa dela, ou há algo em cima, ele sobe e ganha a largura toda; a caixa
 * só volta a uma linha ao esvaziar, para não pular enquanto a pessoa escreve.
 */
export function WritingBox({
  value,
  inputRef,
  above,
  start,
  middle,
  end,
  onLayout,
  ...input
}: Omit<TextInputProps, 'style' | 'multiline' | 'onContentSizeChange' | 'onLayout'> & {
  value: string;
  inputRef?: Ref<TextInputRef>;
  /** Acima do texto: anexos e selos. */
  above?: ReactNode;
  /** `RoundAction` do começo. */
  start: ReactNode;
  /** Entre os dois botões, embaixo do texto. */
  middle?: ReactNode;
  /** `RoundAction` de enviar. */
  end: ReactNode;
  onLayout?: ViewProps['onLayout'];
}) {
  const { height, fontScale } = useWindowDimensions();
  const scale = Math.min(fontScale, FONT_SCALE_MAX);
  const [textHeight, setTextHeight] = useState(0);
  const [wrapped, setWrapped] = useState(false);
  if (!wrapped && value && textHeight > SECOND_LINE * scale) setWrapped(true);
  if (wrapped && !value) setWrapped(false);
  const roomy = wrapped || !!above || !!middle;
  return (
    <Glass onLayout={onLayout} style={styles.box}>
      {above}
      <TextInput
        placeholderTextColor={colors.muted}
        selectionColor={colors.primary}
        maxFontSizeMultiplier={FONT_SCALE_MAX}
        {...input}
        ref={inputRef}
        multiline
        value={value}
        onContentSizeChange={({ nativeEvent }) => setTextHeight(nativeEvent.contentSize.height)}
        style={[
          styles.input,
          roomy ? styles.above : styles.between,
          // Cresce com o texto até umas seis linhas, e depois rola.
          { maxHeight: Math.min(150, height * 0.2) * scale },
        ]}
      />
      <View pointerEvents="box-none" style={[styles.actions, roomy ? styles.under : styles.beside]}>
        {start}
        <View pointerEvents="box-none" style={styles.middle}>
          {middle}
        </View>
        {end}
      </View>
    </Glass>
  );
}

/** Botão redondo da caixa: cinza ou, com `strong`, preto, o de enviar quando há o que mandar. */
export function RoundAction({
  label,
  strong,
  disabled,
  loading,
  menu,
  onPress,
  children,
}: {
  /** Nome da ação, lido pelo VoiceOver. */
  label: string;
  strong?: boolean;
  disabled?: boolean;
  loading?: boolean;
  /** Abre este menu do iPhone, no lugar de `onPress`. */
  menu?: MenuContent;
  onPress?: () => void;
  children: ReactNode;
}) {
  const off = !!(disabled || loading);
  const slop = (size.touch - SIDE) / 2;
  const look = [styles.round, strong ? styles.strong : styles.quiet];
  const content = loading ? (
    <ActivityIndicator size="small" color={strong ? colors.inverse : colors.action} />
  ) : (
    children
  );
  if (menu)
    return (
      <Menu
        menu={menu}
        disabled={off}
        busy={loading}
        slop={slop}
        accessibilityLabel={label}
        style={[look, disabled && styles.disabled]}
      >
        {content}
      </Menu>
    );
  return (
    <PressScale
      to={0.9}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy: !!loading }}
      disabled={off}
      hitSlop={slop}
      onPress={onPress}
      style={look}
    >
      {content}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  box: { minHeight: WRITING_BOX_HEIGHT, borderRadius: WRITING_BOX_HEIGHT / 2, borderCurve: 'continuous' },
  input: { ...typography.input, color: colors.text },
  between: {
    marginVertical: INSET,
    marginHorizontal: INSET + SIDE + space.md,
    paddingVertical: (SIDE - LINE) / 2,
  },
  above: {
    marginBottom: INSET + SIDE + space.xs,
    paddingHorizontal: space.lg + 2,
    paddingTop: space.lg,
    paddingBottom: space.xs,
  },
  actions: {
    position: 'absolute',
    left: INSET,
    right: INSET,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  beside: { top: 0, bottom: 0 },
  under: { bottom: INSET },
  middle: { flex: 1, flexDirection: 'row' },
  round: {
    width: SIDE,
    height: SIDE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: SIDE / 2,
  },
  quiet: { backgroundColor: colors.neutral },
  strong: { backgroundColor: colors.action },
  disabled: { opacity: 0.5 },
});
