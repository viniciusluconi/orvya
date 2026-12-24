import { Alert } from 'react-native';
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

/**
 * Pergunta com mais de uma resposta (ex.: "Somente esta" ou "Esta e as próximas"). Resolve `null` quando a pessoa desiste.
 * Lista de ações ou de opções não é pergunta: é um `Menu`, que sai do próprio botão.
 */
export function ask<T extends string>({
  title,
  message,
  answers,
  cancelLabel = 'Cancelar',
}: {
  title: string;
  message?: string;
  answers: { value: T; label: string; destructive?: boolean }[];
  cancelLabel?: string;
}): Promise<T | null> {
  if (answers.some(({ destructive }) => destructive)) haptics.warning();
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        ...answers.map(({ value, label, destructive }) => ({
          text: label,
          style: destructive ? ('destructive' as const) : ('default' as const),
          onPress: () => resolve(value),
        })),
        { text: cancelLabel, style: 'cancel' as const, onPress: () => resolve(null) },
      ],
      { cancelable: true, onDismiss: () => resolve(null) },
    );
  });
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
