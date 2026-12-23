import { useRef, useState } from 'react';
import type { TagEntity, TagRef } from './api';
import { TagChoiceModal, type TagChoice } from './BulkTagModal';

/**
 * Pergunta as etiquetas como uma promessa, para o `prepare` das ações em lote do `BulkTable` (Atendimentos). `null`:
 * o usuário cancelou.
 */
export function useTagPrompt(entity: TagEntity) {
  const resolver = useRef<((choice: TagChoice | null) => void) | null>(null);
  const [records, setRecords] = useState<string[][] | null>(null);
  const finish = (choice: TagChoice | null) => {
    resolver.current?.(choice);
    resolver.current = null;
    setRecords(null);
  };
  const prompt = (rows: { tags?: TagRef[] }[]) =>
    new Promise<TagChoice | null>((resolve) => {
      resolver.current = resolve;
      setRecords(rows.map((row) => (row.tags ?? []).map((tag) => tag.id)));
    });
  const element =
    records === null ? null : (
      <TagChoiceModal entity={entity} records={records} onClose={() => finish(null)} onConfirm={finish} />
    );
  return { prompt, element };
}
