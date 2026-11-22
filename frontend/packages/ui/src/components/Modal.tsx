import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useDraftGuard } from './drafts';
import { Button as ActionButton } from './Button';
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
  /** Classes da superfície, inclusive no portal (ex.: o tema do mural público). */
  className?: string;
  smallTitle?: boolean;
  labelledBy?: string;
  ariaLabel?: string;
  unpadded?: boolean;
  placement?: 'center' | 'drawer' | 'screen';
  /** Largura padronizada das gavetas: `narrow` (480 px, formulários curtos), `medium` (640 px) ou a padrão (720 px). */
  size?: 'narrow' | 'medium';
}

const DRAWER_WIDTH = { narrow: 'var(--size-sa-drawer-w)', medium: 'var(--size-sa-drawer-w-wide)' } as const;

/**
 * Cabeçalho da gaveta na altura do cabeçalho do shell em que ela abre (60 px no aplicativo, 64 px no Super Admin), com o
 * título e as ações no meio: a divisória da gaveta continua a linha do cabeçalho da página. Título longo quebra e o
 * cabeçalho cresce; o texto de apoio (`description`) vai para o topo do corpo.
 */
const DRAWER_HEADER = 'min-h-(--size-header-h) items-center py-2 [[data-shell=superadmin]_&]:min-h-(--size-sa-header-h)';

/** Dialog e Sheet usam integralmente o visual do preset; este adaptador só mantém os contratos de formulário. */
export function Modal({ open, onClose, requestClose, title, description, headerExtra, headerActions, footer, children, width: widthProp, size, className, accent, smallTitle, unpadded, dividers = true, placement = 'center', labelledBy, ariaLabel, role = 'dialog', dismissible = true }: ModalProps) {
  const width = widthProp ?? (size && placement === 'drawer' ? DRAWER_WIDTH[size] : undefined);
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
        // Superfícies com 10 px de raio (--radius); a gaveta e a tela cheia encostam nas bordas e não têm cantos.
        className={cn('flex min-w-0 flex-col gap-0 overflow-hidden p-0', placement === 'center' ? 'max-h-[calc(100dvh-2rem)] rounded-lg' : 'max-h-dvh rounded-none', placement === 'screen' && 'h-dvh', className)}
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
        <Header className={cn("flex min-w-0 shrink-0 flex-row items-start justify-between gap-3 p-4 text-left sm:pl-6", dividers && "border-b", drawer && DRAWER_HEADER)}>
          <div className="min-w-0 flex-[1_1_12rem] self-center space-y-2">
            <Title className={cn('leading-snug [overflow-wrap:anywhere]', !title && 'sr-only', smallTitle && 'text-base')}>{title ?? ariaLabel ?? 'Detalhes'}</Title>
            {description && !drawer && <Description>{description}</Description>}
            {headerExtra && <div className="flex flex-wrap items-center gap-2">{headerExtra}</div>}
          </div>
          {/* Ações do cabeçalho e o "x" na mesma linha, com caixas de 38 px e ícones de 20 px, centralizados com as demais
              ações: o "x" fica a 16 px da lateral direita (24 px até o desenho) e, no modal, a 16 px do topo; na gaveta,
              no meio da altura do cabeçalho. */}
          <div data-slot="modal-header-actions" className="ml-auto flex min-h-9.5 max-w-full shrink-0 items-center justify-end gap-2 [&_:is(svg,[data-symbol])]:size-5!">
            {headerActions}
            {dismissible && <Button type="button" variant="ghost" size="icon-sm" className={closeButtonClass} aria-label="Fechar" onClick={() => void close('close-button')}><XIcon className="size-5!" /></Button>}
          </div>
        </Header>
        <div ref={body} tabIndex={-1} data-slot="modal-body" className={cn('min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 outline-none sm:p-6 [overflow-wrap:anywhere] [&>*]:min-w-0 [&>*]:max-w-full', unpadded && 'p-0 sm:p-0')}>
          {drawer && description && <Description className="m-0 mb-4">{description}</Description>}
          {children}
        </div>
        {footer && <Footer className={cn("shrink-0 flex-row flex-wrap items-center justify-end gap-2 px-4 py-4 sm:px-6 [&>*]:min-w-0 [&>*]:max-w-full max-sm:[&>button]:flex-1", dividers && "border-t")}>{footer}</Footer>}
      </Content>
    </Root>
  );
}

export interface FormModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: string;
  children?: ReactNode;
  /** Verbo da ação principal (ex.: "Salvar", "Suspender", "Criar cupom"). */
  confirmLabel?: string;
  onConfirm: () => void;
  loading?: boolean;
  disabled?: boolean;
  /** Ação destrutiva: o botão principal fica vermelho. */
  danger?: boolean;
  /** `drawer` abre a gaveta lateral (criação e edição longas); o padrão é o modal central. */
  placement?: 'center' | 'drawer';
  size?: ModalProps['size'];
  width?: number | string;
  headerActions?: ReactNode;
  /** Ação secundária à esquerda do rodapé (ex.: excluir). */
  footerStart?: ReactNode;
}

/**
 * Modal ou gaveta com formulário: "Cancelar" e o botão principal no rodapé fecham ou enviam o formulário do corpo
 * (Enter também envia). Pede confirmação antes de descartar o que foi digitado e não fecha enquanto salva. É o mesmo
 * componente nas confirmações com campos e nos cadastros do aplicativo e do Super Admin.
 */
export function FormModal({ open, onClose, title, description, children, confirmLabel = 'Confirmar', onConfirm, loading, disabled, danger, placement = 'center', size, width, headerActions, footerStart }: FormModalProps) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const baseline = useRef('');
  const [dirty, setDirty] = useState(false);
  const signature = () => JSON.stringify(Array.from(form.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea') ?? [])
    .map((field) => [field.name || field.id, field.type, field.value, 'checked' in field ? field.checked : undefined]));
  // A linha de base é tirada quando o formulário monta (a cada abertura) e confirmada no quadro seguinte, depois que
  // campos com valor inicial assíncrono (máscaras, seletores) se acomodam.
  useLayoutEffect(() => {
    if (!open) return;
    baseline.current = signature();
    setDirty(false);
    const frame = requestAnimationFrame(() => { baseline.current = signature(); });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const guard = useDraftGuard(open && dirty, !!loading);
  const changed = () => queueMicrotask(() => setDirty(signature() !== baseline.current));
  const requestClose = () => { if (!loading) void guard.close(onClose); };
  return (
    <Modal
      open={open}
      onClose={requestClose}
      title={title}
      description={description}
      placement={placement}
      size={size}
      width={width}
      headerActions={headerActions}
      footer={
        <>
          {footerStart && <div className="mr-auto">{footerStart}</div>}
          <ActionButton variant="outline" onClick={requestClose} disabled={loading}>Cancelar</ActionButton>
          <ActionButton type="submit" form={formId} variant={danger ? 'destructive' : 'default'} loading={loading} disabled={disabled}>{confirmLabel}</ActionButton>
        </>
      }
    >
      <form
        id={formId}
        ref={form}
        noValidate
        className="flex flex-col gap-4"
        onChangeCapture={changed}
        onInputCapture={changed}
        onSubmit={(event) => {
          event.preventDefault();
          if (loading || disabled) return;
          // Confirmar envia este formulário: o que foi preenchido nele não é alteração a descartar.
          guard.commit();
          onConfirm();
        }}
      >
        {children}
        {/* Envio implícito pelo Enter num campo de texto. */}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}
