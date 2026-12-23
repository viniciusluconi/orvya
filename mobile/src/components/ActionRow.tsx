import { StyleSheet, View } from 'react-native';
import { IconButton } from './Button';
import type { IconName } from './Icon';
import { Row, type RowProps } from './Row';
import { SwipeRow } from './SwipeRow';
import { colors, space } from '@/theme';

/** Ação que aparece ao arrastar a linha para a esquerda; está também no menu. */
export interface QuickAction {
  label: string;
  icon: IconName;
  tone?: 'neutral' | 'primary' | 'danger';
  onPress: () => void;
}

const TONES = { neutral: colors.muted, primary: colors.primary, danger: colors.danger };

/**
 * Linha de documento ou de envelope com as ações por perto: o "…" e o toque longo abrem o menu, e arrastar para a esquerda
 * mostra as mais usadas. O "…" fica por cima da linha, e não dentro dela, para o VoiceOver alcançar os dois.
 */
export function ActionRow({
  name,
  busy,
  onMenu,
  quick = [],
  children,
  ...row
}: Pick<RowProps, 'onPress' | 'leading' | 'children' | 'accessibilityLabel' | 'accessibilityHint'> & {
  /** Nome do item, para o rótulo do "…". */
  name: string;
  /** Com uma operação em andamento: o "…" gira, e nenhuma outra começa. */
  busy?: boolean;
  onMenu: () => void;
  quick?: QuickAction[];
}) {
  return (
    <SwipeRow
      enabled={!busy}
      trailing={quick.map(({ tone = 'neutral', ...action }) => ({ ...action, color: TONES[tone] }))}
    >
      <View>
        <Row
          {...row}
          onLongPress={busy ? undefined : onMenu}
          accessibilityActions={[
            ...quick.map(({ label }) => ({ name: label, label })),
            { name: 'menu', label: 'Mais ações' },
          ]}
          onAccessibilityAction={(action) => {
            if (busy) return;
            if (action === 'menu') onMenu();
            else quick.find(({ label }) => label === action)?.onPress();
          }}
          style={styles.row}
        >
          {children}
        </Row>
        <IconButton
          icon="ellipsis-h"
          label={`Mais ações de ${name}`}
          color={colors.muted}
          size={MENU}
          loading={busy}
          onPress={onMenu}
          style={styles.more}
        />
      </View>
    </SwipeRow>
  );
}

/** Botão "…", na margem do conteúdo. */
const MENU = 34;

const styles = StyleSheet.create({
  row: { paddingRight: space.lg + MENU + space.md },
  more: { position: 'absolute', top: space.sm + 2, right: space.lg },
});
