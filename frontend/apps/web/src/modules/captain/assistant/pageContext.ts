import { useEffect } from 'react';

/**
 * A página aberta na tela, mandada com cada mensagem do Assistente: "o processo", "este cliente" ou "analise os
 * andamentos" valem para o registro dela. Vai só o endereço; qual é o registro, e se a pessoa pode vê-lo, é o servidor que
 * confere (OfficePage, no backend).
 */
export interface PageContext {
  path: string;
  /** Chat em tela cheia: a página é aquela em que a pessoa estava antes de abri-lo. */
  full?: boolean;
  /** Registro aberto em janela sem endereço próprio. */
  record?: OpenRecord;
}

export interface OpenRecord {
  type: 'charge';
  /** Id no provedor; o carnê inteiro é `carnet:<id>`, como nas ferramentas do Assistente. */
  id: string;
  accountId: string;
}

/** Parâmetros que dizem o que está aberto (aba e janelas); os demais, como buscas e filtros, não saem da tela. */
const KEPT = ['tab', 'aba', 'activity', 'entry', 'bill'];

/** Janelas abertas agora, da mais antiga à mais recente. */
const openRecords: OpenRecord[] = [];

/** Avisa o Assistente do registro aberto numa janela que não muda o endereço, enquanto ela estiver aberta. */
export function useOpenRecord({ type, id, accountId }: OpenRecord) {
  useEffect(() => {
    const record = { type, id, accountId };
    openRecords.push(record);
    return () => {
      openRecords.splice(openRecords.indexOf(record), 1);
    };
  }, [type, id, accountId]);
}

/** O contexto de um endereço do app (`pathname` e `search`), no momento do envio. */
export function pageContext(pathname: string, search: string, full = false): PageContext {
  const from = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const key of KEPT) {
    const value = from.get(key);
    if (value && value.length <= 80) kept.set(key, value);
  }
  const query = kept.toString();
  const record = openRecords.at(-1);
  return {
    path: `${pathname.slice(0, 200)}${query ? `?${query}` : ''}`.slice(0, 500),
    ...(full ? { full: true } : {}),
    ...(record ? { record } : {}),
  };
}
