import { StyleSheet, View } from 'react-native';
import { colors, size, space } from '@/theme';
import { IconButton } from './Button';
import type { IconName } from './Icon';
import type { MenuContent } from './Menu';
import { Row, type RowProps } from './Row';
import { SwipeRow } from './SwipeRow';

/** Ação que aparece ao arrastar a linha para a esquerda; está também no menu. */
export interface QuickAction {
  label: string;
  icon: IconName;
  tone?: 'neutral' | 'primary' | 'danger';
  onPress: () => void;
}

const TONES = { neutral: colors.muted, primary: colors.primary, danger: colors.danger };

/**
 * Linha de documento ou de envelope com as ações por perto: o "…" e o toque longo abrem o mesmo menu, e arrastar para a
 * esquerda mostra as mais usadas. O "…" fica por cima da linha, e não dentro dela, para o VoiceOver alcançar os dois.
 */
export function ActionRow({
  name,
  busy,
  menu,
  quick = [],
  children,
  ...row
}: Pick<RowProps, 'onPress' | 'leading' | 'children' | 'accessibilityLabel' | 'accessibilityHint'> & {
  /** Nome do item, para o rótulo do "…". */
  name: string;
  /** Com uma operação em andamento: o "…" gira, e nenhuma outra começa. */
  busy?: boolean;
  menu: MenuContent;
  quick?: QuickAction[];
}) {
  return (
    <SwipeRow
      enabled={!busy}
      trailing={quick.map(({ tone = 'neutral', ...action }) => ({ ...action, color: TONES[tone] }))}
    >
      <View>
        <Row {...row} menu={busy ? undefined : menu} trailing={<View style={styles.room} />}>
          {children}
        </Row>
        <IconButton
          icon="ellipsis-h"
          label={`Mais ações de ${name}`}
          small
          loading={busy}
          menu={menu}
          style={styles.more}
        />
      </View>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  /** Lugar do "…", que fica por cima da linha. */
  room: { width: size.small },
  more: { position: 'absolute', top: space.sm + 2, right: space.lg },
});
