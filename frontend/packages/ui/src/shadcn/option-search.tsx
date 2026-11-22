import type { ComponentProps } from 'react';

/** Pesquisa interna de um seletor aberto. O termo filtra a lista, nunca substitui o valor do formulário. */
export function OptionSearch({ listId, activeId, ...props }: ComponentProps<'input'> & { listId: string; activeId?: string }) {
  return <div className="field-options-search"><input {...props} role="combobox" aria-label="Pesquisar opções" autoComplete="off"
    aria-expanded="true" aria-autocomplete="list" aria-controls={listId} aria-activedescendant={activeId} /></div>;
}
