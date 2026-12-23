import { useEffect, useState } from 'react';
import { readPreference, useSavePreference } from '@/lib/accountPreference';
import { useMe } from '@/lib/auth';

/**
 * Escolha de um card do Início (oculto, período, valores à mostra), salva na conta: vale em qualquer computador (23/12/2026,
 * pedido do dono; antes, só no navegador). `localKey` guarda uma cópia neste navegador, que também traz para a conta o que
 * foi escolhido antes desta mudança.
 */
export function useCardPreference<T extends string>(
  name: string,
  choices: readonly T[],
  fallback: T,
  localKey: string,
) {
  const me = useMe();
  const save = useSavePreference();
  const config = me.preferences?.widgetsConfig;
  const saved = readPreference(config, name, choices);
  const [local] = useState(() => {
    try {
      const value = localStorage.getItem(localKey);
      return choices.find((choice) => choice === value);
    } catch {
      return undefined;
    }
  });
  const [chosen, setChosen] = useState<T>();

  function select(next: T) {
    setChosen(next);
    try {
      localStorage.setItem(localKey, next);
    } catch {
      /* A conta guarda a escolha. */
    }
    save(name, choices, next);
  }
  // Escolha feita só neste navegador, antes de a conta guardá-la: sobe uma vez.
  useEffect(() => {
    if (config && !saved && local && !me.impersonation) save(name, choices, local);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return [chosen ?? saved ?? local ?? fallback, select] as const;
}
