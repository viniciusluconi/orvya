import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { SearchFieldIcon, X } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@orvya/ui/shadcn/input-group';

/** Texto de apoio padrão das buscas (o mesmo da pesquisa do cabeçalho), com a reticência tipográfica dos demais textos. */
export const SEARCH_PLACEHOLDER = 'Pesquise algo…';

/** Espera depois da última tecla antes de aplicar a busca (o mesmo tempo do `useDebounced` das listas). */
export const SEARCH_COMMIT_DELAY = 350;

export type SearchBoxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  /** Termo exibido. Com `onCommit`, é o termo aplicado (ex.: o da URL); o rascunho fica no próprio campo. */
  value: string;
  /** A cada tecla. */
  onChange?: (value: string) => void;
  inputLabel: string;
  placeholder?: string;
  /**
   * `filled` (o padrão, nas páginas): o desenho do botão Filtrar. `outline`: o desenho da barra do cabeçalho da Central
   * de Ajuda — fundo branco, 38 px de altura, sombra discreta e os tokens `identity-search-*` da barra de pesquisa
   * (borda, texto, placeholder, ícone e selo).
   */
  appearance?: 'filled' | 'outline';
  /** Selo de atalho exibido à direita do campo vazio (ex.: "Ctrl K"), como na barra da Central de Ajuda. */
  shortcutHint?: string;
  onClear?: () => void;
  /** Em uma combobox o Escape pertence à lista; o botão de limpar continua disponível. */
  clearOnEscape?: boolean;
  /**
   * Aplica o termo (filtros da URL, consultas à API): depois de `commitDelay` sem digitar, no Enter, ao sair do campo e
   * ao limpar. O termo vai sem espaços nas pontas e vazio quando tem menos de `minLength` caracteres.
   */
  onCommit?: (value: string) => void;
  /** Espera antes de aplicar; `0` aplica só no Enter, ao sair do campo e ao limpar. */
  commitDelay?: number;
  minLength?: number;
};

/**
 * Campo de busca das telas: sempre visível e com largura fixa (`--size-search-box-w`), sem expandir; só a pesquisa do
 * cabeçalho expande. Nas páginas (`filled`, o padrão, desde 29/11/2026) tem o desenho do botão Filtrar ao lado: fundo
 * cinza claro, sem borda, que escurece no hover e enquanto a barra tem o foco. No cabeçalho (`outline`), sem fundo em
 * nenhum estado, só a borda `--search-border`, com a moldura de foco dos campos. Lupa à esquerda e, com termo digitado,
 * "x" para limpar à direita. Escape limpa o termo; com o campo vazio, o Escape segue para o modal ou painel em volta. É
 * sempre um campo de busca (`type="search"`, papel `searchbox`), igual no aplicativo, no Super Admin e nas telas
 * públicas, sem depender de cada tela informar.
 */
export function SearchBox({
  value,
  onChange,
  onClear,
  clearOnEscape = true,
  onCommit,
  commitDelay = SEARCH_COMMIT_DELAY,
  minLength = 0,
  inputLabel,
  placeholder = SEARCH_PLACEHOLDER,
  appearance = 'filled',
  shortcutHint,
  className,
  onKeyDown,
  onBlur,
  disabled,
  type = 'search',
  ...inputProps
}: SearchBoxProps) {
  const input = useRef<HTMLInputElement>(null);
  const committing = !!onCommit;
  const [draft, setDraft] = useState(value);
  const applied = useRef(value);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  useEffect(() => {
    setDraft(value);
    applied.current = value;
  }, [value]);
  const current = committing ? draft : value;
  const commit = (next: string) => {
    const term = next.trim();
    const result = term.length >= minLength ? term : '';
    if (result === applied.current) return;
    applied.current = result;
    commitRef.current?.(result);
  };
  useEffect(() => {
    if (!committing || !commitDelay || draft === value) return;
    const timer = window.setTimeout(() => commit(draft), commitDelay);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, committing, commitDelay]);
  const change = (next: string) => {
    if (committing) setDraft(next);
    onChange?.(next);
  };
  const clear = () => {
    if (committing) {
      setDraft('');
      onChange?.('');
      commit('');
      onClear?.();
    } else if (onClear) onClear();
    else onChange?.('');
  };
  return (
    <div
      data-slot="search-box"
      data-appearance={appearance}
      className={cn(
        appearance === 'outline' ? 'h-[38px]' : 'h-(--control-h-md)',
        'w-(--size-search-box-w) max-w-full flex-none',
        className,
      )}
    >
      {/* Nas páginas, o mesmo desenho do botão Filtrar (desde 29/11/2026): cinza claro sem borda, ícone e texto no cinza 600
          e o hover um pouco mais escuro, que continua enquanto a barra tem o foco, sem anel. No cabeçalho, sem fundo em nenhum estado: só a borda, em cinza
          claro, marca a barra, com o mesmo anel de foco dos campos. */}
      <InputGroup
        className={
          appearance === 'outline'
            ? 'h-[38px] border-(--identity-search-border) bg-white shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:bg-background [&_[data-slot=input-group-control]]:text-(--identity-search-text) [&_[data-slot=input-group-control]]:placeholder:text-(--identity-search-placeholder)'
            : 'border-transparent bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--ink-neutral)_6%)] focus-within:bg-[color-mix(in_oklch,var(--secondary),var(--ink-neutral)_6%)] dark:bg-secondary [&_[data-slot=input-group-control]]:placeholder:text-secondary-foreground'
        }
      >
        {/* Espaços iguais em todas as buscas (páginas, cabeçalho e Área de trabalho, desde 28/11/2026): 12 px da borda até
            a lupa e 10 px (o padding do campo) da lupa até o texto. */}
        <InputGroupAddon
          className={
            appearance === 'outline'
              ? 'pl-3 text-(--identity-search-icon)'
              : // Nas páginas, lupa de 14 px (24/12/2026, pedido do dono); no cabeçalho, 16 px.
                'pl-3 [&_[data-slot=icon]:is([data-symbol=search],[data-symbol=search-field])]:size-3.5!'
          }
        >
          <SearchFieldIcon className="size-(--icon-md)!" aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          {...inputProps}
          ref={input}
          type={type}
          disabled={disabled}
          aria-label={inputLabel}
          placeholder={placeholder}
          value={current}
          onChange={(event) => change(event.target.value)}
          onBlur={(event) => {
            onBlur?.(event);
            if (committing) commit(draft);
          }}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (inputProps.readOnly || event.defaultPrevented) return;
            if (committing && event.key === 'Enter') {
              event.preventDefault();
              commit(draft);
              return;
            }
            if (event.key !== 'Escape' || !clearOnEscape || !current) return;
            event.preventDefault();
            event.stopPropagation();
            clear();
          }}
        />
        {shortcutHint && !current && !inputProps.readOnly && (
          <InputGroupAddon align="inline-end" className="pr-3">
            <span className="flex items-center rounded border border-(--identity-search-badge-border) bg-(--identity-search-badge-bg) px-1.5 py-0.5 text-xs font-medium text-(--identity-search-badge-text)">
              {shortcutHint}
            </span>
          </InputGroupAddon>
        )}
        {current && !inputProps.readOnly && (
          <InputGroupAddon align="inline-end">
            {/* O mousedown não tira o foco do campo: limpar não aplica antes o rascunho anterior. */}
            <InputGroupButton
              type="button"
              size="icon-xs"
              aria-label="Limpar busca"
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                clear();
                input.current?.focus();
              }}
            >
              <X aria-hidden />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  );
}
