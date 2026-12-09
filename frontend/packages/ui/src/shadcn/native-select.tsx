import * as React from 'react';
import { ChevronDownIcon } from '@orvya/ui/icons';
import { cn } from 'cn';
import { BoxIconButton } from '../components/Button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu';

type NativeSelectProps = Omit<React.ComponentProps<'select'>, 'size'> & {
  size?: 'sm';
  leadingIcon?: React.ReactNode;
  /**
   * Cadastro de uma opção nova pelo botão "+" ao lado do seletor (a lista nativa não aceita ações). `true` devolve o
   * foco ao seletor; um erro lançado aparece abaixo do campo.
   */
  onCreate?: (term: string) => boolean | void | Promise<boolean | void>;
  createLabel?: string;
};

type MenuOption = { value: string; label: string; disabled: boolean };
type MenuGroup = { label?: string; options: MenuOption[] };

/** Opções visíveis do `<select>` no momento em que a lista abre, agrupadas pelos `<optgroup>`. */
function readGroups(select: HTMLSelectElement): MenuGroup[] {
  const groups: MenuGroup[] = [];
  const toOption = (option: HTMLOptionElement): MenuOption | null =>
    option.hidden
      ? null
      : { value: option.value, label: option.label || option.text, disabled: option.disabled };
  for (const child of Array.from(select.children)) {
    if (child instanceof HTMLOptGroupElement) {
      groups.push({
        label: child.label,
        options: Array.from(child.children)
          .filter((node): node is HTMLOptionElement => node instanceof HTMLOptionElement)
          .map(toOption)
          .filter((option): option is MenuOption => !!option),
      });
    } else if (child instanceof HTMLOptionElement) {
      const option = toOption(child);
      if (!option) continue;
      const last = groups[groups.length - 1];
      if (last && last.label === undefined) last.options.push(option);
      else groups.push({ options: [option] });
    }
  }
  return groups.filter((group) => group.options.length > 0);
}

/** Grava o valor como o navegador faria: o setter nativo (o React percebe a troca) e os eventos `input` e `change`. */
function commitValue(select: HTMLSelectElement, value: string) {
  if (select.value === value) return;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, value);
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Teclas que abrem a lista: espaço, Enter, F4 e Alt com as setas, como no `<select>` do navegador. */
const opensList = (event: React.KeyboardEvent) =>
  event.key === ' ' ||
  event.key === 'Enter' ||
  event.key === 'F4' ||
  (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp'));

/**
 * Seletor com o controle nativo e a lista do design system: o `<select>` continua sendo o campo (valor, nome, register,
 * reset, foco de erro, FormData e as letras do teclado, que levam à opção sem abrir a lista), mas o clique com o botão
 * principal do mouse e as teclas de abrir mostram o menu compartilhado (`DropdownMenu`, o mesmo do Adicionar e dos
 * menus de ação), com a opção atual marcada, as desabilitadas apagadas e os grupos com título. A escolha grava no
 * `<select>` e dispara `input` e `change`, como o navegador. No toque (celular e tablet), fica a lista do aparelho.
 */
function NativeSelect({
  className,
  size = 'sm',
  ref,
  children,
  leadingIcon,
  onCreate,
  createLabel = 'Cadastrar novo',
  ...props
}: NativeSelectProps) {
  const control = React.useRef<HTMLSelectElement>(null);
  React.useImperativeHandle(ref, () => control.current!, []);
  const id = React.useId();
  const creationLock = React.useRef(false);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState('');
  const [groups, setGroups] = React.useState<MenuGroup[] | null>(null);
  const [current, setCurrent] = React.useState('');
  const pointerType = React.useRef('');
  const menu = React.useRef<HTMLDivElement>(null);
  const open = groups !== null;

  const openList = () => {
    const select = control.current;
    if (!select || select.disabled) return;
    select.focus({ preventScroll: true });
    setCurrent(select.value);
    setGroups(readGroups(select));
  };
  // Ao abrir, o foco vai para a opção atual (ou a primeira habilitada), como na lista do navegador.
  React.useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const items = menu.current?.querySelectorAll<HTMLElement>(
        '[role="menuitemradio"]:not([data-disabled])',
      );
      const target =
        menu.current?.querySelector<HTMLElement>(
          '[role="menuitemradio"][aria-checked="true"]:not([data-disabled])',
        ) ?? items?.[0];
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const create = async () => {
    if (!onCreate || creationLock.current || props.disabled) return;
    creationLock.current = true;
    setCreateError('');
    try {
      const request = onCreate('');
      if (request instanceof Promise) setCreating(true);
      if ((await request) === true) control.current?.focus({ preventScroll: true });
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Não foi possível cadastrar. Tente novamente.');
    } finally {
      creationLock.current = false;
      setCreating(false);
    }
  };

  const field = (
    <>
      <select
        {...props}
        onPointerDown={(event) => {
          pointerType.current = event.pointerType;
          props.onPointerDown?.(event);
        }}
        onMouseDown={(event) => {
          props.onMouseDown?.(event);
          // Clique do mouse: o menu do design system no lugar da lista do navegador. No toque, a lista do aparelho.
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            pointerType.current === 'touch' ||
            pointerType.current === 'pen'
          )
            return;
          event.preventDefault();
          if (open) setGroups(null);
          else openList();
        }}
        onKeyDown={(event) => {
          props.onKeyDown?.(event);
          if (event.defaultPrevented || !opensList(event)) return;
          event.preventDefault();
          openList();
        }}
        onChange={(event) => {
          setGroups(null);
          props.onChange?.(event);
        }}
        ref={control}
        disabled={props.disabled || creating}
        aria-busy={creating || props['aria-busy']}
        aria-describedby={
          [props['aria-describedby'], createError && `${id}-error`].filter(Boolean).join(' ') || undefined
        }
        data-field-frame=""
        // Com a lista aberta, o foco fica no menu: a marca mantém a borda de campo ativo (styles/chatwoot.css).
        data-open={open || undefined}
        data-slot="native-select"
        data-size={size}
        className={cn(
          'h-(--control-h-md) w-full min-w-0 appearance-none rounded-control-md border border-input bg-background py-1 pr-8 pl-2.5 text-sm transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:cursor-not-allowed aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:bg-muted dark:hover:bg-filter-hover dark:aria-invalid:border-destructive dark:aria-invalid:ring-destructive/40',
          leadingIcon && 'pl-9',
        )}
      >
        {children}
      </select>
      {leadingIcon && (
        <span
          aria-hidden
          data-slot="select-leading-icon"
          className="pointer-events-none absolute top-1/2 left-2.5 flex -translate-y-1/2 text-muted-foreground [&_svg]:size-(--icon-sm)"
        >
          {leadingIcon}
        </span>
      )}
      <ChevronDownIcon
        className="pointer-events-none absolute top-1/2 right-2.5 size-(--icon-sm) -translate-y-1/2 text-muted-foreground"
        aria-hidden
        data-slot="native-select-icon"
      />
      <DropdownMenu
        open={open}
        onOpenChange={(next) => {
          if (!next) setGroups(null);
        }}
      >
        {/* Âncora do menu, do tamanho do campo; o clique e o teclado continuam no `<select>`. */}
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden
            tabIndex={-1}
            data-slot="native-select-anchor"
            className="pointer-events-none absolute inset-0"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          ref={menu}
          data-native-select-menu=""
          className="min-w-(--radix-dropdown-menu-trigger-width)"
          // O menu tem o nome do campo: o rótulo do `Field` (`aria-labelledby`) ou o `aria-label`. Sem isso, o Radix o
          // ligaria à âncora, que é oculta e sem texto, e o menu ficaria sem nome.
          aria-labelledby={props['aria-labelledby']}
          aria-label={props['aria-labelledby'] ? undefined : (props['aria-label'] ?? 'Opções')}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            control.current?.focus({ preventScroll: true });
          }}
        >
          <DropdownMenuRadioGroup
            value={current}
            onValueChange={(value) => {
              setGroups(null);
              if (control.current) commitValue(control.current, value);
            }}
          >
            {groups?.map((group, index) => (
              <React.Fragment key={group.label ?? `grupo-${index}`}>
                {index > 0 && <DropdownMenuSeparator />}
                {group.label && <DropdownMenuLabel>{group.label}</DropdownMenuLabel>}
                {group.options.map((option) => (
                  <DropdownMenuRadioItem
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    textValue={option.label}
                  >
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </React.Fragment>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  if (!onCreate) {
    return (
      <div
        className={cn(
          'group/native-select relative w-fit max-w-full has-[select:disabled]:opacity-50',
          className,
        )}
        data-slot="native-select-wrapper"
        data-size={size}
      >
        {field}
      </div>
    );
  }
  return (
    <div
      className={cn(
        'group/native-select flex w-fit max-w-full flex-wrap items-center gap-x-2 gap-y-1',
        className,
      )}
      data-slot="native-select-wrapper"
      data-size={size}
    >
      <div className="relative min-w-0 flex-1 has-[select:disabled]:opacity-50">{field}</div>
      <BoxIconButton
        type="button"
        data-native-select-create=""
        label={creating ? 'Cadastrando…' : createLabel}
        disabled={props.disabled || creating}
        onClick={() => void create()}
      />
      {createError && (
        <p role="alert" id={`${id}-error`} className="m-0 basis-full text-sm text-destructive">
          {createError}
        </p>
      )}
    </div>
  );
}

function NativeSelectOption(props: React.ComponentProps<'option'>) {
  return <option data-slot="native-select-option" {...props} />;
}
function NativeSelectOptGroup(props: React.ComponentProps<'optgroup'>) {
  return <optgroup data-slot="native-select-optgroup" {...props} />;
}
export { NativeSelect, NativeSelectOptGroup, NativeSelectOption };
