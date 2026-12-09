import { useRef } from 'react';

/** A mesma carga mantém sua chave após timeout; nova intenção só após confirmação ou edição. */
export function useRequestIntent() {
  const keys = useRef(new Map<string, string>());
  return {
    headers(input: unknown) {
      const fingerprint = JSON.stringify(input, (_key, item) =>
        item instanceof File ? [item.name, item.size, item.lastModified] : item,
      );
      let key = keys.current.get(fingerprint);
      if (!key) {
        key = crypto.randomUUID();
        keys.current.set(fingerprint, key);
      }
      return { 'Idempotency-Key': key };
    },
    commit() {
      keys.current.clear();
    },
  };
}
