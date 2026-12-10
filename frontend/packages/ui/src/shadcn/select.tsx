import { useLayoutEffect, useRef, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Select as Primitive } from 'radix-ui';
import { cn } from 'cn';
import { CheckIcon, ChevronDownIcon } from '@orvya/ui/icons';
import { OptionSearch } from './option-search';
import { restoreFocus } from '../components/overlays';
import { FloatingPanel } from './floating-panel';

export function Select({
  externalFormControl,
  ...props
}: ComponentProps<typeof Primitive.Root> & { externalFormControl?: boolean }) {
  // O adaptador de formulário já registra, valida e envia o valor pelo select nativo.
  const Root = externalFormControl ? Primitive.unstable_Provider : Primitive.Root;
  return <Root {...props} />;
}

/** O valor escolhido dentro do SelectTrigger (o texto do item, ou o `placeholder` sem escolha). */
export function SelectValue(props: ComponentProps<typeof Primitive.Value>) {
  return <Primitive.Value data-slot="select-value" {...props} />;
}

export function SelectTrigger({
  children,
  className,
  asChild,
  ...props
}: ComponentProps<typeof Primitive.Trigger>) {
  if (asChild)
    return (
      <Primitive.Trigger asChild data-slot="select-trigger" className={className} {...props}>
        {children}
      </Primitive.Trigger>
    );
  return (
    <Primitive.Trigger
      data-slot="select-trigger"
      data-field-frame=""
      className={cn(
        'inline-flex h-(--control-h-md) max-w-full items-center justify-between gap-2 rounded-control-md border border-input bg-background px-3 text-sm text-foreground outline-none disabled:opacity-50 aria-invalid:border-destructive',
        className,
      )}
      {...props}
    >
      {children}
      <Primitive.Icon asChild>
        <ChevronDownIcon size="sm" className="shrink-0 text-muted-foreground" />
      </Primitive.Icon>
    </Primitive.Trigger>
  );
}

export function SelectContent({
  children,
  className,
  viewport = true,
  ...props
}: ComponentProps<typeof Primitive.Content> & { viewport?: boolean }) {
  return (
    <Primitive.Portal>
      <FloatingPanel
        className={cn(
          'z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden',
          className,
        )}
      >
        <Primitive.Content
          data-slot="select-content"
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          {...props}
        >
          {viewport ? <Primitive.Viewport className="p-1">{children}</Primitive.Viewport> : children}
        </Primitive.Content>
      </FloatingPanel>
    </Primitive.Portal>
  );
}

export function SelectItem({ children, className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      data-slot="select-item"
      className={cn(
        'relative flex w-full cursor-default items-center gap-2 rounded-md py-1.5 pr-8 pl-2 text-left text-sm leading-5 outline-none select-none focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <Primitive.ItemText>{children}</Primitive.ItemText>
      {/* Check da opção escolhida à direita, como no Select do shadcn. */}
      <Primitive.ItemIndicator className="absolute right-2 flex size-3.5 items-center justify-center">
        <CheckIcon className="size-4!" />
      </Primitive.ItemIndicator>
    </Primitive.Item>
  );
}

type SearchContentProps = {
  trigger: RefObject<HTMLElement | null>;
  search: RefObject<HTMLInputElement | null>;
  editor: ReactNode;
  children: ReactNode;
  onClose: () => void;
  listProps: ComponentProps<typeof Primitive.Viewport>;
  invalid?: ComponentProps<'input'>['aria-invalid'];
  /**
   * Foco no campo de pesquisa ao abrir (padrão). `false` quando a lista abriu pelo toque: o foco fica na opção atual e o
   * teclado virtual não sobe sobre a lista; a pesquisa recebe o foco quando a pessoa toca no campo.
   */
  focusSearch?: boolean;
};

/** O editor ocupa a caixa do gatilho. Campo e lista ficam no mesmo escopo de foco do Radix, inclusive ao abrir acima. */
export function SelectSearchContent({
  trigger,
  search,
  editor,
  children,
  onClose,
  listProps,
  invalid,
  focusSearch = true,
}: SearchContentProps) {
  const anchor = trigger.current?.closest('[data-field-picker]') ?? trigger.current;
  const anchorHeight = anchor?.getBoundingClientRect().height ?? 0;
  useLayoutEffect(() => {
    if (focusSearch) search.current?.focus({ preventScroll: true });
  }, [search, focusSearch]);
  return (
    <SelectContent
      viewport={false}
      align="start"
      sideOffset={-anchorHeight}
      data-searchable-select=""
      data-overlay-layer=""
      role="presentation"
      className="w-(--radix-select-trigger-width) min-w-0 max-w-[calc(100vw-1rem)] overflow-visible rounded-none border-0 bg-transparent text-sm outline-none data-[side=top]:flex-col-reverse!"
      onFocusCapture={(event) => {
        if (!focusSearch) return;
        if (event.target === event.currentTarget || event.target.matches('[role="option"]'))
          search.current?.focus({ preventScroll: true });
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (document.activeElement === document.body) restoreFocus(trigger.current);
      }}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Tab') return;
        event.stopPropagation();
        const controls = [
          search.current,
          ...event.currentTarget.querySelectorAll<HTMLElement>(
            '[data-field-panel] button:not(:disabled):not([tabindex="-1"])',
          ),
        ];
        const index = controls.indexOf(document.activeElement as HTMLElement);
        const next = controls[index + (event.shiftKey ? -1 : 1)];
        if (next) {
          event.preventDefault();
          next.focus();
        } else {
          flushSync(onClose);
          trigger.current?.focus({ preventScroll: true });
        }
      }}
      onEscapeKeyDown={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div
        data-slot="select-editor"
        className="relative flex h-(--radix-select-trigger-height) shrink-0 flex-col justify-center"
        onKeyDown={(event) => event.stopPropagation()}
      >
        {editor}
      </div>
      <div
        data-field-panel=""
        data-field-invalid={invalid}
        data-field-options=""
        className="min-h-0 overflow-hidden bg-popover"
        onKeyDown={(event) => {
          if (listProps.role === 'dialog' || event.target instanceof HTMLButtonElement)
            event.stopPropagation();
        }}
      >
        <Primitive.Viewport
          role="listbox"
          {...listProps}
          className={cn('field-options-list', listProps.className)}
        >
          {children}
        </Primitive.Viewport>
      </div>
    </SelectContent>
  );
}

/** O editor mantém o foco ao apontar para as opções. Cadastro e limpeza também podem ser acionados por Enter no campo. */
export function SelectSearchItem({
  active,
  onHighlight,
  onChoose,
  disabled,
  ...props
}: ComponentProps<typeof SelectItem> & {
  active: boolean;
  onHighlight: () => void;
  onChoose: () => void;
}) {
  return (
    <SelectItem
      {...props}
      disabled={disabled}
      data-active={active || undefined}
      className={cn('field-option', props.className)}
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={(event) => {
        event.preventDefault();
        if (!disabled) onHighlight();
      }}
      onPointerUp={(event) => event.preventDefault()}
      onClick={(event) => {
        event.preventDefault();
        if (!disabled) onChoose();
      }}
    />
  );
}

/** Mesmo campo editável para opções remotas, filtros com checkboxes e listas com chips. */
export function SelectSearchControl({
  open,
  onOpenChange,
  value,
  displayValue,
  inputProps,
  listProps,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value?: string;
  displayValue: string;
  inputProps: ComponentProps<typeof OptionSearch>;
  listProps: SearchContentProps['listProps'];
  children: ReactNode;
  className?: string;
}) {
  const trigger = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasOpen.current && !open) restoreFocus(trigger.current);
    wasOpen.current = open;
  }, [open]);
  const field = (editing: boolean) => (
    <OptionSearch
      {...inputProps}
      value={editing ? inputProps.value : displayValue}
      id={open && !editing ? undefined : inputProps.id}
      ref={editing ? search : trigger}
      autoFocus={editing}
      onFocus={editing ? undefined : inputProps.onFocus}
      aria-expanded={editing}
      activeId={editing ? inputProps.activeId : undefined}
      icon={<ChevronDownIcon size="sm" aria-hidden />}
      iconLabel={editing ? 'Fechar opções' : 'Mostrar opções'}
      onIconClick={() => onOpenChange(!editing)}
    />
  );
  return (
    <Select
      externalFormControl
      open={open}
      value={value ?? ''}
      disabled={inputProps.disabled}
      onOpenChange={onOpenChange}
    >
      <SelectTrigger
        asChild
        role="presentation"
        aria-controls={undefined}
        aria-expanded={undefined}
        aria-autocomplete={undefined}
      >
        <div
          className={className}
          data-field-picker=""
          inert={open || undefined}
          aria-hidden={open || undefined}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {field(false)}
        </div>
      </SelectTrigger>
      {open && (
        <SelectSearchContent
          trigger={trigger}
          search={search}
          onClose={() => onOpenChange(false)}
          invalid={inputProps['aria-invalid'] ?? inputProps.invalid}
          listProps={listProps}
          editor={field(true)}
        >
          {children}
        </SelectSearchContent>
      )}
    </Select>
  );
}
