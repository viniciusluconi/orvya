import { useRef, useState } from 'react';
import type { TagEntity } from './api';
import { TagChoiceModal, type TagChoice } from './BulkTagModal';

/**
 * Pergunta as etiquetas como uma promessa, para o `prepare` das ações em lote do `BulkTable` (Atendimentos). `null`:
 * o usuário cancelou.
 */
export function useTagPrompt(entity: TagEntity) {
  const resolver = useRef<((choice: TagChoice | null) => void) | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const finish = (choice: TagChoice | null) => {
    resolver.current?.(choice);
    resolver.current = null;
    setCount(null);
  };
  const prompt = (n: number) =>
    new Promise<TagChoice | null>((resolve) => {
      resolver.current = resolve;
      setCount(n);
    });
  const element =
    count === null ? null : (
      <TagChoiceModal entity={entity} count={count} onClose={() => finish(null)} onConfirm={finish} />
    );
  return { prompt, element };
}
