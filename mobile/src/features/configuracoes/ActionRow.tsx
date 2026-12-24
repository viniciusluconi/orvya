import type { MenuIcon } from '@/components/Menu';
import { Row, type RowProps } from '@/components/Row';
import { SwipeRow } from '@/components/SwipeRow';
import { colors } from '@/theme';

export interface RowAction {
  label: string;
  /** Nome curto, para o botão que aparece ao arrastar a linha. */
  short?: string;
  icon: MenuIcon;
  danger?: boolean;
  /** Só no menu que abre ao segurar: não aparece ao arrastar. */
  menuOnly?: boolean;
  onPress: () => void;
}

/**
 * Linha com ações rápidas: arrastando para a esquerda ou no menu que abre ao segurar. As mesmas ações têm sempre um botão à
 * vista em outro lugar (a tela do registro, o fim do formulário ou a própria linha). Sem ações (escritório só para consulta,
 * feriado nacional), a linha só informa.
 */
export function ActionRow({
  actions,
  children,
  ...row
}: Omit<RowProps, 'menu'> & {
  actions: RowAction[];
}) {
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
      <Row
        {...row}
        menu={{
          actions: actions.map(({ label, icon, danger, onPress }) => ({
            label,
            icon,
            destructive: danger,
            onPress,
          })),
        }}
      >
        {children}
      </Row>
    </SwipeRow>
  );
}
