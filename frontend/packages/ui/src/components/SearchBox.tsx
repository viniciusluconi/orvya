import { useRef, type InputHTMLAttributes } from 'react';
import { Search, X } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@orvya/ui/shadcn/input-group';

export const SEARCH_PLACEHOLDER = 'Pesquise algo...';

/**
 * Campo de busca das telas: sempre visível e com largura fixa (`--size-search-box-w`, 240 px), sem expandir, nas mesmas
 * cores da pesquisa global do cabeçalho (fundo `--field` e borda `--input`, nos dois temas). Lupa à esquerda e, com
 * termo digitado, "x" para limpar à direita. Escape limpa o termo; com o campo vazio, o Escape segue para o modal ou
 * painel em volta.
 */
export function SearchBox({ value, onChange, onClear, inputLabel, placeholder = SEARCH_PLACEHOLDER, className, onKeyDown, disabled, ...inputProps }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  inputLabel: string;
  placeholder?: string;
  onClear?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const clear = () => {
    if (onClear) onClear();
    else onChange('');
  };
  return (
    <div data-slot="search-box" className={cn('h-9 w-(--size-search-box-w) max-w-full flex-none', className)}>
      <InputGroup className="bg-field dark:bg-field">
        <InputGroupAddon>
          <Search className="size-[18px]!" aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          {...inputProps}
          ref={input}
          disabled={disabled}
          aria-label={inputLabel}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.defaultPrevented || event.key !== 'Escape' || !value) return;
            event.preventDefault();
            event.stopPropagation();
            clear();
          }}
        />
        {value && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton type="button" size="icon-xs" aria-label="Limpar busca" disabled={disabled} onClick={() => { clear(); input.current?.focus(); }}>
              <X aria-hidden />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  );
}
