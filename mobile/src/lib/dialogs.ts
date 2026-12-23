import { ActionSheetIOS, Alert } from 'react-native';
import { haptics } from './haptics';

/** Pergunta de confirmação do sistema. Resolve `true` só quando a pessoa confirma. */
export function confirm({
  title,
  message,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  destructive,
}: {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}): Promise<boolean> {
  if (destructive) haptics.warning();
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: cancelLabel, style: 'cancel', onPress: () => resolve(false) },
        { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** Aviso do sistema com um botão só, para textos longos demais para o aviso que some sozinho. */
export function inform({ title, message }: { title: string; message?: string }) {
  Alert.alert(title, message, [{ text: 'Entendi' }]);
}

export interface MenuAction {
  label: string;
  onPress: () => void;
  destructive?: boolean;
  /** Não aparece no menu. */
  hidden?: boolean;
  disabled?: boolean;
}

/** Menu de ações na folha nativa do iPhone. Itens escondidos saem; sem itens, nada abre. */
export function showMenu(actions: MenuAction[], options: { title?: string; message?: string } = {}) {
  const visible = actions.filter((action) => !action.hidden);
  if (!visible.length) return;
  haptics.selection();
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title: options.title,
      message: options.message,
      options: [...visible.map((action) => action.label), 'Cancelar'],
      cancelButtonIndex: visible.length,
      destructiveButtonIndex: visible.flatMap((action, index) => (action.destructive ? [index] : [])),
      disabledButtonIndices: visible.flatMap((action, index) => (action.disabled ? [index] : [])),
      userInterfaceStyle: 'light',
    },
    (index) => visible[index]?.onPress(),
  );
}

/** Pergunta padrão ao sair de um formulário com alterações, com os textos do web. */
export const confirmDiscard = () =>
  confirm({
    title: 'Descartar alterações?',
    message: 'Há alterações não salvas. Descartá-las encerra esta edição.',
    confirmLabel: 'Descartar alterações',
    cancelLabel: 'Continuar editando',
    destructive: true,
  });
