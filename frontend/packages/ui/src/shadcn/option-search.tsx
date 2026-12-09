import type { ComponentProps } from 'react';
import { TextInput } from '../components/Form';

export const normalizeOption = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLocaleLowerCase('pt-BR');

/** O campo exibe a seleção em repouso e recebe a pesquisa enquanto a lista está aberta. */
export function OptionSearch({
  listId,
  activeId,
  onKeyDown,
  ...props
}: ComponentProps<typeof TextInput> & { listId: string; activeId?: string }) {
  return (
    <TextInput
      {...props}
      role="combobox"
      autoComplete="off"
      aria-autocomplete="list"
      onKeyDown={(event) => {
        if (
          !props['aria-expanded'] &&
          event.key.length === 1 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.nativeEvent.isComposing
        ) {
          event.currentTarget.select();
        }
        onKeyDown?.(event);
      }}
      aria-controls={props['aria-expanded'] ? listId : undefined}
      aria-activedescendant={activeId}
    />
  );
}
