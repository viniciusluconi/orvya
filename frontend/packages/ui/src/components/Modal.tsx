import { useRef, type CSSProperties, type ReactNode } from 'react';
import { closeButtonClass, cn } from '@orvya/ui/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@orvya/ui/shadcn/dialog';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@orvya/ui/shadcn/sheet';
import { focusInitial, restoreFocus } from './overlays';
import { Button } from '@orvya/ui/shadcn/button';
import { XIcon } from '@orvya/ui/icons';

export type CloseReason = 'close-button' | 'escape' | 'backdrop' | 'cancel' | 'navigation' | 'programmatic';

export interface ModalProps {
  open: boolean;
  dismissible?: boolean;
  onClose: () => void;
  requestClose?: (reason: CloseReason) => Promise<'allow' | 'keep-editing'>;
  description?: string;
  role?: 'dialog' | 'alertdialog';
  title?: ReactNode;
  headerExtra?: ReactNode;
  /** Ações do cabeçalho, alinhadas ao título e ao botão Fechar. */
  headerActions?: ReactNode;
  footer?: ReactNode;
  /** Divisórias do cabeçalho/rodapé; pode ser desativado nas atividades. */
  dividers?: boolean;
  children?: ReactNode;
  /** Cor de destaque disponível para o conteúdo (ex.: indicadores de atividade). */
  accent?: string;
  width?: number | string;
  smallTitle?: boolean;
  labelledBy?: string;
  ariaLabel?: string;
  unpadded?: boolean;
  placement?: 'center' | 'drawer' | 'screen';
}

/** Dialog e Sheet usam integralmente o visual do preset; este adaptador só mantém os contratos de formulário. */
export function Modal({ open, onClose, requestClose, title, description, headerExtra, headerActions, footer, children, width, accent, smallTitle, unpadded, dividers = true, placement = 'center', labelledBy, ariaLabel, role = 'dialog', dismissible = true }: ModalProps) {
  const content = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const closing = useRef(false);
  if (open && !wasOpen.current) returnTo.current = document.activeElement as HTMLElement;
  wasOpen.current = open;
  const close = async (reason: CloseReason) => {
    if (!dismissible || closing.current) return;
    closing.current = true;
    try { if (!requestClose || await requestClose(reason) === 'allow') onClose(); }
    finally { closing.current = false; }
  };
  const drawer = placement === 'drawer';
  const Root = drawer ? Sheet : Dialog;
  const Content = drawer ? SheetContent : DialogContent;
  const Header = drawer ? SheetHeader : DialogHeader;
  const Title = drawer ? SheetTitle : DialogTitle;
  const Description = drawer ? SheetDescription : DialogDescription;
  const Footer = drawer ? SheetFooter : DialogFooter;
  return (
    <Root open={open} onOpenChange={(next) => { if (!next) void close('close-button'); }}>
      {/* O Radix liga o diálogo ao título por aria-labelledby, que prevalece sobre aria-label: um `ariaLabel`
          explícito (ex.: "Tarefa: título") só nomeia o diálogo se essa ligação automática for retirada. */}
      <Content ref={content} role={role} aria-label={ariaLabel} {...(labelledBy ? { 'aria-labelledby': labelledBy } : ariaLabel ? { 'aria-labelledby': undefined } : {})}
        showCloseButton={false}
        {...(description ? {} : { 'aria-describedby': undefined })}
        data-overlay-layer={open ? '' : undefined}
        className={cn('flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col gap-0 overflow-hidden rounded-[8px] p-0', drawer && 'max-h-dvh', placement === 'screen' && 'h-dvh max-h-dvh rounded-none')}
        style={{
          width: placement === 'screen' ? '100vw' : width ?? (drawer ? 'var(--size-drawer-w)' : 'var(--size-modal-w)'),
          maxWidth: drawer || placement === 'screen' ? '100vw' : 'calc(100vw - 2rem)',
          '--modal-accent': accent,
        } as CSSProperties}
        onOpenAutoFocus={(event) => { event.preventDefault(); focusInitial(body.current ?? content.current); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus(returnTo.current); }}
        onEscapeKeyDown={(event) => { event.preventDefault(); void close('escape'); }}
        onPointerDownOutside={(event) => {
          event.preventDefault();
          // Clicar num aviso (fechar, "Tentar novamente") não fecha o modal aberto.
          if ((event.target as Element | null)?.closest?.('[data-sonner-toaster]')) return;
          void close('backdrop');
        }}
      >
        <Header className={cn("flex min-w-0 shrink-0 flex-row items-start justify-between gap-3 p-4 text-left sm:px-6", dividers && "border-b")}>
          <div className="min-w-0 flex-[1_1_12rem] self-center space-y-2">
            <Title className={cn('leading-snug [overflow-wrap:anywhere]', !title && 'sr-only', smallTitle && 'text-base')}>{title ?? ariaLabel ?? 'Detalhes'}</Title>
            {description && <Description>{description}</Description>}
            {headerExtra && <div className="flex flex-wrap items-center gap-2">{headerExtra}</div>}
          </div>
          {/* Ícones das ações do cabeçalho sempre em 20px, qualquer que seja o tamanho passado pelo módulo. */}
          <div data-slot="modal-header-actions" className="ml-auto flex min-h-8 max-w-full shrink-0 items-center justify-end gap-2 pr-10 [&_:is(svg,[data-symbol])]:size-5!">
            {headerActions}
          </div>
        </Header>
        <div ref={body} tabIndex={-1} data-slot="modal-body" className={cn('min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 outline-none sm:p-6 [overflow-wrap:anywhere] [&>*]:min-w-0 [&>*]:max-w-full', unpadded && 'p-0 sm:p-0')}>{children}</div>
        {footer && <Footer className={cn("shrink-0 flex-row flex-wrap items-center justify-end gap-2 px-4 py-4 sm:px-6 [&>*]:min-w-0 [&>*]:max-w-full max-sm:[&>button]:flex-1", dividers && "border-t")}>{footer}</Footer>}
        {/* Área de alvo compartilhada de 32px; ícone de 20px. */}
        {dismissible && <Button type="button" variant="ghost" size="icon-sm" className={cn(closeButtonClass, 'absolute top-4 right-4 sm:right-6')} aria-label="Fechar" onClick={() => void close('close-button')}><XIcon className="size-5!" /></Button>}
      </Content>
    </Root>
  );
}
