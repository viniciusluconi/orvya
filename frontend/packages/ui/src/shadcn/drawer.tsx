import { useCallback, useRef, type ComponentProps } from 'react';
import { Drawer as Primitive } from 'vaul';
import { cn } from 'cn';
import {
  ModalNavigationProvider,
  useModalNavigation,
  useModalPresentation,
} from '../components/modal-navigation';
import { slideIn, slideOut } from '../components/drawer-slide';

export function Drawer(props: ComponentProps<typeof Primitive.Root>) {
  const navigation = useModalNavigation(props);
  return (
    <ModalNavigationProvider value={navigation.state}>
      <Primitive.Root
        direction="right"
        handleOnly
        noBodyStyles
        repositionInputs={false}
        onRelease={(event, remainsOpen) => {
          // A confirmação de descarte pode manter o formulário aberto após o gesto.
          if (!remainsOpen)
            event.currentTarget.closest<HTMLElement>('[data-vaul-drawer]')?.style.removeProperty('transform');
        }}
        {...props}
        open={navigation.state.active}
        onOpenChange={navigation.onOpenChange}
      />
    </ModalNavigationProvider>
  );
}

export function DrawerContent({
  ref,
  className,
  style,
  onFocusCapture,
  ...props
}: ComponentProps<typeof Primitive.Content>) {
  const presentation = useModalPresentation();
  const panel = useRef<HTMLDivElement | null>(null);
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      if (node) slideIn(node);
      else if (panel.current) slideOut(panel.current);
      panel.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  if (!presentation.open || !presentation.registered) return null;
  return (
    <Primitive.Portal forceMount>
      {/* Um único filho no portal, como no Dialog: o fundo remontado ao voltar de uma camada de cima (ex.: uma
          confirmação) continua antes do painel. Com portais separados ele era anexado depois do painel no body e, com o
          mesmo z-index, ficava por cima dele e interceptava os cliques. */}
      <div data-slot="drawer-portal" className="contents">
        {presentation.active && (
          <Primitive.Overlay data-slot="drawer-overlay" className="fixed inset-0 z-50 bg-transparent" />
        )}
        <Primitive.Content
          {...props}
          {...presentation.contentProps}
          ref={attach}
          data-slot="drawer-content"
          data-vaul-animate="false"
          className={cn(
            'fixed inset-y-0 right-0 z-50 flex h-dvh touch-pan-y! flex-col border-l bg-popover text-sm text-popover-foreground outline-none',
            className,
          )}
          style={{ ...style, ...presentation.contentProps.style }}
          onFocusCapture={(event) => {
            presentation.contentProps.onFocusCapture(event);
            onFocusCapture?.(event);
          }}
          onOpenAutoFocus={(event) => {
            if (presentation.active) props.onOpenAutoFocus?.(event);
            else event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            if (presentation.active) props.onEscapeKeyDown?.(event);
            else event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (presentation.active) props.onPointerDownOutside?.(event);
            else event.preventDefault();
          }}
        />
      </div>
    </Primitive.Portal>
  );
}

export function DrawerHeader({ className, children, ...props }: ComponentProps<'div'>) {
  return (
    <div data-slot="drawer-header" className={cn('relative flex flex-col gap-1.5', className)} {...props}>
      {/* Sem a alça do vaul: o CSS dele a põe no fluxo do cabeçalho e ela empurrava o título. */}
      {children}
    </div>
  );
}

export function DrawerFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div data-slot="drawer-footer" className={cn('mt-auto flex flex-col gap-2', className)} {...props} />
  );
}

export function DrawerTitle({ className, ...props }: ComponentProps<typeof Primitive.Title>) {
  return (
    <Primitive.Title
      data-slot="drawer-title"
      className={cn('text-base font-semibold text-foreground', className)}
      {...props}
    />
  );
}

export function DrawerDescription({ className, ...props }: ComponentProps<typeof Primitive.Description>) {
  return (
    <Primitive.Description
      data-slot="drawer-description"
      className={cn('text-sm font-light text-muted-foreground', className)}
      {...props}
    />
  );
}
