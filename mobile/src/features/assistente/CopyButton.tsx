import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { IconButton } from '@/components/Button';
import { useToast } from '@/components/Toast';
import { haptics } from '@/lib/haptics';
import { colors } from '@/theme';

const DONE_MS = 1600;

/** Copia um texto e confirma. Devolve se deu certo. */
export function useCopy() {
  const toast = useToast();
  return async (text: string, message?: string): Promise<boolean> => {
    try {
      await Clipboard.setStringAsync(text);
    } catch {
      toast.error('Não foi possível copiar.');
      return false;
    }
    if (message) toast.success(message);
    else haptics.success();
    return true;
  };
}

/** Botão de copiar: mostra que deu certo por um instante. Com `message`, também num aviso. */
export function CopyButton({
  label,
  text,
  message,
}: {
  label: string;
  text: () => string;
  message?: string;
}) {
  const copy = useCopy();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), DONE_MS);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <IconButton
      icon={done ? 'copy-check' : 'copy'}
      label={label}
      color={done ? colors.success : colors.muted}
      iconSize={18}
      onPress={() =>
        void copy(text(), message).then((copied) => {
          setDone(copied);
          if (copied && !message) AccessibilityInfo.announceForAccessibility('Copiado');
        })
      }
    />
  );
}
