import { useEffect, useState } from 'react';
import { goBack } from '@/lib/navigation';

/**
 * Exclusão no fim de um formulário de edição. Com o registro excluído não há mais o que salvar: use `dirty && !removed`, e
 * a folha fecha sem perguntar pelas alterações.
 */
export function useFormRemoval(remove: () => Promise<boolean>) {
  const [removed, setRemoved] = useState(false);
  // Só depois de desenhar de novo a tela deixa de segurar a saída.
  useEffect(() => {
    if (removed) goBack();
  }, [removed]);
  return { removed, start: () => void remove().then(setRemoved) };
}
