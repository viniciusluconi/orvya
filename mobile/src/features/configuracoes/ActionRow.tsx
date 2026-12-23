import type { IconName } from '@/components/Icon';
import { Row, type RowProps } from '@/components/Row';
import { SwipeRow } from '@/features/processos/SwipeRow';
import { showMenu } from '@/lib/dialogs';
import { colors } from '@/theme';

export interface RowAction {
  label: string;
  /** Nome curto, para o botão que aparece ao arrastar a linha. */
  short?: string;
  icon: IconName;
  danger?: boolean;
  /** Só no toque longo e no VoiceOver: não aparece ao arrastar. */
  menuOnly?: boolean;
  onPress: () => void;
}

/**
 * Linha com ações rápidas: arrastando para a esquerda, com o toque longo ou pelas ações do VoiceOver. As mesmas ações têm
 * sempre um botão à vista em outro lugar (a tela do registro, o fim do formulário ou a própria linha).
 */
export function ActionRow({
  name,
  actions,
  children,
  ...row
}: RowProps & {
  /** Nome do item, no título do menu que abre com o toque longo. */
  name: string;
  actions: RowAction[];
}) {
  // Sem ações (escritório só para consulta, feriado nacional), a linha só informa.
  const interactive = actions.length > 0 && {
    onLongPress: () =>
      showMenu(
        actions.map(({ label, danger, onPress }) => ({ label, destructive: danger, onPress })),
        { title: name },
      ),
    accessibilityActions: actions.map(({ label }) => ({ name: label, label })),
    onAccessibilityAction: (chosen: string) => actions.find(({ label }) => label === chosen)?.onPress(),
  };
  return (
    <SwipeRow
      trailing={actions
        .filter((action) => !action.menuOnly)
        .map(({ label, short = label, icon, danger, onPress }) => ({
          label: short,
          icon,
          color: danger ? colors.danger : colors.muted,
          onPress,
        }))}
    >
      <Row {...row} {...interactive}>
        {children}
      </Row>
    </SwipeRow>
  );
}
