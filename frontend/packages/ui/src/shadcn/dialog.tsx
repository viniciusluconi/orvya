import {
  ModalNavigationProvider,
  useModalNavigation,
  useModalPresentation,
} from '../components/modal-navigation';
import { focusPanelOnOpen } from '../components/overlays';
import { XIcon } from '@orvya/ui/icons';
import * as React from 'react';
import { cn } from 'cn';
import { closeButtonClass } from '@orvya/ui/lib/utils';
import { Dialog as DialogPrimitive } from 'radix-ui';

import { Button } from '@orvya/ui/shadcn/button';

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const navigation = useModalNavigation(props);
  return (
    <ModalNavigationProvider value={navigation.state}>
      <DialogPrimitive.Root
        data-slot="dialog"
        {...props}
        open={navigation.state.active}
        onOpenChange={navigation.onOpenChange}
      />
    </ModalNavigationProvider>
  );
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ children, ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  const presentation = useModalPresentation();
  if (!presentation.open || !presentation.registered) return null;
  // Um único portal mantém o fundo antes do painel quando o modal anterior volta.
  // Com portais separados, o fundo remontado é anexado depois do painel no body.
  return (
    <DialogPrimitive.Portal forceMount {...props}>
      <div
        data-slot="dialog-portal"
        className="pointer-events-none fixed inset-0 z-50 grid grid-cols-1 grid-rows-1 place-items-center"
      >
        {children}
      </div>
    </DialogPrimitive.Portal>
  );
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  const presentation = useModalPresentation();
  if (!presentation.active) return null;
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn('pointer-events-auto fixed inset-0 isolate z-50 bg-modal-overlay/40', className)}
      {...props}
    />
  );
}

/** Entrada dos modais: só opacidade, curta; sem escala, para os menus abertos dentro deles medirem a posição certa. */
const DIALOG_ENTER = 'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150';

const DIALOG_PANEL =
  'relative grid w-full gap-4 rounded-[8px] bg-popover p-4 text-sm text-popover-foreground ring-1 ring-border dark:ring-ink-neutral/10 outline-none';

function DialogContent({
  className,
  children,
  showCloseButton = true,
  pageScroll = false,
  panelClassName,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  /**
   * Sem rolagem interna: o conteúdo do Radix ocupa a tela inteira, rola como uma página e leva o painel (`panelClassName`
   * e `style`) dentro dele, na altura do que tiver. Clicar fora do painel conta como clique fora do diálogo.
   */
  pageScroll?: boolean;
  panelClassName?: string;
}) {
  const presentation = useModalPresentation();
  const panelChildren = (
    <>
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close data-slot="dialog-close" asChild>
          <Button
            variant="ghost"
            className={cn(closeButtonClass, 'absolute top-[12px] right-[12px]')}
            size="icon-sm"
          >
            <XIcon className="size-[22px]!" />
            <span className="sr-only">Fechar</span>
          </Button>
        </DialogPrimitive.Close>
      )}
    </>
  );
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-page-scroll={pageScroll || undefined}
        className={
          pageScroll
            ? cn(
                'pointer-events-auto fixed inset-0 z-50 flex flex-col items-center overflow-y-auto overscroll-contain p-4 outline-none sm:pt-6 sm:pb-14',
                className,
              )
            : cn(
                'pointer-events-auto relative z-50 grid w-full max-w-[calc(100%-2rem)] gap-4 rounded-[8px] bg-popover p-4 text-sm text-popover-foreground ring-1 ring-border dark:ring-ink-neutral/10 outline-none sm:max-w-sm',
                DIALOG_ENTER,
                className,
              )
        }
        {...props}
        {...presentation.contentProps}
        onOpenAutoFocus={(event) => {
          if (!presentation.active) event.preventDefault();
          else (props.onOpenAutoFocus ?? focusPanelOnOpen)(event);
        }}
        style={
          pageScroll
            ? presentation.contentProps.style
            : { ...props.style, ...presentation.contentProps.style }
        }
        onPointerDown={
          pageScroll
            ? (event) => {
                props.onPointerDown?.(event);
                // A área em volta do painel pertence ao conteúdo do Radix: o clique nela equivale a clicar no fundo.
                if (event.target === event.currentTarget && presentation.active)
                  props.onPointerDownOutside?.(event as never);
              }
            : props.onPointerDown
        }
        onFocusCapture={(event) => {
          presentation.contentProps.onFocusCapture(event);
          props.onFocusCapture?.(event);
        }}
        onEscapeKeyDown={(event) => {
          if (!presentation.active) event.preventDefault();
          else props.onEscapeKeyDown?.(event);
        }}
        onPointerDownOutside={(event) => {
          if (!presentation.active) event.preventDefault();
          else props.onPointerDownOutside?.(event);
        }}
        onInteractOutside={(event) => {
          if (!presentation.active) event.preventDefault();
          else props.onInteractOutside?.(event);
        }}
      >
        {pageScroll ? (
          <div
            data-slot="dialog-panel"
            className={cn(DIALOG_PANEL, DIALOG_ENTER, panelClassName)}
            style={props.style}
          >
            {panelChildren}
          </div>
        ) : (
          panelChildren
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="dialog-header" className={cn('flex flex-col gap-1', className)} {...props} />;
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Fechar</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('text-base font-semibold', className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        'text-sm font-light text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground',
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
