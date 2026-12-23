import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ME_KEY, type Me } from '@/lib/auth';

/**
 * Escolhas de tela salvas na conta (`preferences.widgetsConfig`), que valem em qualquer computador. O servidor só guarda
 * booleanos: uma chave por opção, com a escolhida em `true`.
 */
type Config = Record<string, boolean> | null | undefined;
const keyOf = (name: string, choice: string) => `home_pref_${name}_${choice}`;

export const readPreference = <T extends string>(config: Config, name: string, choices: readonly T[]) =>
  choices.find((choice) => config?.[keyOf(name, choice)] === true);

/** Um envio por vez: o que muda enquanto ele não volta segue junto no próximo, na ordem em que a pessoa escolheu. */
let pending: Record<string, boolean> = {};
let sending = false;
async function flush() {
  if (sending || !Object.keys(pending).length) return;
  const widgetsConfig = pending;
  pending = {};
  sending = true;
  try {
    await api.put('/me/preferences', { widgetsConfig });
  } catch {
    /* A escolha continua valendo nesta tela. */
  } finally {
    sending = false;
  }
  void flush();
}

export function useSavePreference() {
  const qc = useQueryClient();
  return useCallback(
    <T extends string>(name: string, choices: readonly T[], next: T) => {
      const changes = Object.fromEntries(choices.map((choice) => [keyOf(name, choice), choice === next]));
      qc.setQueryData<Me | null>(ME_KEY, (current) =>
        current?.preferences
          ? {
              ...current,
              preferences: {
                ...current.preferences,
                widgetsConfig: { ...current.preferences.widgetsConfig, ...changes },
              },
            }
          : current,
      );
      pending = { ...pending, ...changes };
      void flush();
    },
    [qc],
  );
}
