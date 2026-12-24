import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useDraftGuard } from './drafts';
import { Button as ActionButton } from './Button';
import { closeButtonClass, cn } from '@orvya/ui/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@orvya/ui/shadcn/dialog';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@orvya/ui/shadcn/drawer';
import { focusInitial, restoreFocus } from './overlays';
import { Button } from '@orvya/ui/shadcn/button';
import { XIcon } from '@orvya/ui/icons';

export type CloseReason = 'close-button' | 'escape' | 'backdrop' | 'cancel' | 'navigation' | 'programmatic';

export interface ModalProps {
  open: boolean;
  dismissible?: boolean;
  onClose: () => void;
  requestClose?: (reason: CloseReason) => Promise<'allow' | 'keep-editing'>;
  description?: ReactNode;
  role?: 'dialog' | 'alertdialog';
  title?: ReactNode;
  /** Ação pequena logo depois do título, no alto à direita do texto, como um sobrescrito. */
  titleAction?: ReactNode;
  headerExtra?: ReactNode;
  /** Ações do cabeçalho, alinhadas ao título e ao botão Fechar. */
  headerActions?: ReactNode;
  footer?: ReactNode;
  /**
   * Divisória sob o cabeçalho. Desligada por padrão (desde 28/11/2026), como nas atividades: todos os modais seguem o
   * desenho do modal das atividades. O rodapé nunca tem borda.
   */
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
  /**
   * Sem cabeçalho visível (mídia na superfície inteira, como o player de vídeo): o título fica só para leitores de tela
   * e o X flutua no canto superior direito, num círculo escuro sobre o conteúdo. Use com `unpadded`.
   */
  headless?: boolean;
  placement?: 'center' | 'drawer' | 'screen';
  /** Modal central: `top` (o padrão, como nas atividades, desde 28/11/2026) abre perto do topo da tela; `center`, no meio. */
  align?: 'center' | 'top';
  /**
   * Largura da escala do design system, no lugar de `width`. Modal central: `narrow` (480 px: confirmações com campos e
   * formulários curtos), `medium` (560 px), a padrão (680 px), `wide` (760 px: formulários em duas colunas), `xwide`
   * (920 px: tabelas e grades) e `full` (1080 px: editores e prévias). Gaveta: `narrow` (480 px), `medium` (640 px) ou a
   * padrão (720 px).
   */
  size?: ModalSize;
}

export type ModalSize = 'narrow' | 'medium' | 'wide' | 'xwide' | 'full';

const MODAL_WIDTH: Record<ModalSize, string> = {
  narrow: 'var(--size-modal-w-sm)',
  medium: 'var(--size-modal-w-md)',
  wide: 'var(--size-modal-w-lg)',
  xwide: 'var(--size-modal-w-xl)',
  full: 'var(--size-modal-w-2xl)',
};
const DRAWER_WIDTH: Partial<Record<ModalSize, string>> = {
  narrow: 'var(--size-sa-drawer-w)',
  medium: 'var(--size-sa-drawer-w-wide)',
};

/**
 * Cabeçalho da gaveta na altura do cabeçalho do shell em que ela abre (60 px no aplicativo, 64 px no Super Admin), com o
 * título e as ações no meio: a divisória da gaveta continua a linha do cabeçalho da página. Título longo quebra e o
 * cabeçalho cresce; o texto de apoio (`description`) vai para o topo do corpo.
 */
const DRAWER_HEADER =
  'min-h-(--size-header-h) items-center py-2 [[data-shell=superadmin]_&]:min-h-(--size-sa-header-h)';

/** Dialog e Drawer usam integralmente o visual do preset; este adaptador só mantém os contratos de formulário. */
export function Modal({
  open,
  onClose,
  requestClose,
  title,
  titleAction,
  description,
  headerExtra,
  headerActions,
  footer,
  children,
  width: widthProp,
  size,
  className,
  accent,
  smallTitle,
  unpadded,
  headless = false,
  dividers = false,
  placement = 'center',
  align = 'top',
  labelledBy,
  ariaLabel,
  role = 'dialog',
  dismissible = true,
}: ModalProps) {
  const width =
    widthProp ??
    (!size
      ? undefined
      : placement === 'drawer'
        ? DRAWER_WIDTH[size]
        : placement === 'center'
          ? MODAL_WIDTH[size]
          : undefined);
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
    try {
      if (!requestClose || (await requestClose(reason)) === 'allow') onClose();
    } finally {
      closing.current = false;
    }
  };
  const drawer = placement === 'drawer';
  const center = placement === 'center';
  const Root = drawer ? Drawer : Dialog;
  const Content = drawer ? DrawerContent : DialogContent;
  const Header = drawer ? DrawerHeader : DialogHeader;
  const Title = drawer ? DrawerTitle : DialogTitle;
  const Description = drawer ? DrawerDescription : DialogDescription;
  const Footer = drawer ? DrawerFooter : DialogFooter;
  return (
    <Root
      open={open}
      {...(drawer && { dismissible })}
      onOpenChange={(next) => {
        if (!next) void close('close-button');
      }}
    >
      {/* O Radix liga o diálogo ao título por aria-labelledby, que prevalece sobre aria-label: um `ariaLabel`
          explícito (ex.: "Tarefa: título") só nomeia o diálogo se essa ligação automática for retirada. */}
      <Content
        ref={content}
        role={role}
        aria-label={ariaLabel}
        {...(labelledBy
          ? { 'aria-labelledby': labelledBy }
          : ariaLabel
            ? { 'aria-labelledby': undefined }
            : {})}
        {...(!drawer && { showCloseButton: false })}
        {...(center && {
          pageScroll: true,
          // Sem rolagem interna (desde 29/11/2026): o modal cresce com o conteúdo e a tela rola inteira, como uma página.
          panelClassName: cn(
            'flex min-w-0 flex-col gap-0 overflow-clip rounded-lg p-0',
            headless && 'relative',
            align === 'center' && 'my-auto',
            className,
          ),
        })}
        {...(description ? {} : { 'aria-describedby': undefined })}
        data-overlay-layer={open ? '' : undefined}
        // Superfícies com 10 px de raio (--radius); a gaveta e a tela cheia encostam nas bordas e não têm cantos.
        className={
          center
            ? undefined
            : cn(
                'flex min-w-0 flex-col gap-0 overflow-clip p-0 max-h-dvh rounded-none',
                placement === 'screen' && 'h-dvh',
                className,
              )
        }
        style={
          {
            width:
              placement === 'screen'
                ? '100vw'
                : (width ?? (drawer ? 'var(--size-drawer-w)' : 'var(--size-modal-w)')),
            maxWidth: drawer || placement === 'screen' ? '100vw' : '100%',
            '--modal-accent': accent,
          } as CSSProperties
        }
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusInitial(body.current ?? content.current);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus(returnTo.current);
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          void close('escape');
        }}
        onPointerDownOutside={(event) => {
          event.preventDefault();
          // Clicar num aviso (fechar, "Tentar novamente") não fecha o modal aberto.
          if ((event.target as Element | null)?.closest?.('[data-sonner-toaster]')) return;
          void close('backdrop');
        }}
      >
        {headless && dismissible && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            data-modal-close
            aria-label="Fechar"
            onClick={() => void close('close-button')}
            className="absolute top-2 right-2 z-10 rounded-full bg-black/55 text-white hover:bg-black/75! hover:text-white!"
          >
            <XIcon className="size-5!" />
          </Button>
        )}
        <Header
          className={cn(
            'flex min-w-0 shrink-0 flex-row items-start justify-between gap-3 p-4 text-left sm:pl-6',
            dividers && 'border-b',
            drawer && DRAWER_HEADER,
            headless && 'sr-only',
          )}
        >
          {/* Sem rolagem própria (desde 28/11/2026): título longo quebra a linha e o cabeçalho cresce. */}
          <div className="min-w-0 flex-[1_1_12rem] self-center space-y-2 [overflow-wrap:anywhere]">
            <div>
              {/* Título em 24 px, como os modais do Astrea; `smallTitle` mantém os 16 px. */}
              <Title
                className={cn(
                  'text-2xl leading-tight [overflow-wrap:anywhere]',
                  !title && 'sr-only',
                  smallTitle && 'text-base leading-snug',
                  titleAction && 'inline',
                )}
              >
                {title ?? ariaLabel ?? 'Detalhes'}
              </Title>
              {titleAction && (
                <span className="relative -top-1.5 ml-1.5 inline-flex align-baseline">{titleAction}</span>
              )}
            </div>
            {description && !drawer && (
              <Description className="[overflow-wrap:anywhere]">{description}</Description>
            )}
            {headerExtra && <div className="flex flex-wrap items-center gap-2">{headerExtra}</div>}
          </div>
          <div
            data-slot="modal-header-actions"
            className="ml-auto flex min-h-7 max-w-full shrink-0 items-center justify-end gap-2"
          >
            {headerActions}
            {/* O X fica no cabeçalho, no canto superior direito, depois das ações, no botão só de ícone do app (redondo e
                cinza, como as ações ao lado), em todos os formatos. */}
            {dismissible && !headless && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                data-modal-close
                className={closeButtonClass}
                aria-label="Fechar"
                onClick={() => void close('close-button')}
              >
                <XIcon />
              </Button>
            )}
          </div>
        </Header>
        <div
          ref={body}
          tabIndex={-1}
          data-slot="modal-body"
          className={cn(
            'min-w-0 flex-auto p-4 outline-none sm:p-6 [overflow-wrap:anywhere] [&>*]:min-w-0 [&>*]:max-w-full',
            !center && 'min-h-0 overflow-y-auto overscroll-contain',
            unpadded && 'p-0 sm:p-0',
          )}
        >
          {drawer && description && <Description className="m-0 mb-4">{description}</Description>}
          {children}
        </div>
        {/* Sem respiro no topo do rodapé: o fim do corpo (16/24 px) já separa o último campo dos botões (29/11/2026). */}
        {footer && (
          <Footer
            className={cn(
              'shrink-0 flex-row flex-wrap items-center justify-end gap-2 px-4 pt-0 pb-4 sm:px-6 [&>*]:min-w-0 [&>*]:max-w-full max-sm:[&>:is(button,a)]:flex-1',
              !center && 'max-h-[35dvh] overflow-y-auto overscroll-contain',
            )}
          >
            {footer}
          </Footer>
        )}
      </Content>
    </Root>
  );
}

export interface ModalActionsProps {
  /** "Cancelar" (ou "Voltar"): fecha sem salvar. */
  onCancel: () => void;
  cancelLabel?: ReactNode;
  cancelDisabled?: boolean;
  cancelLoading?: boolean;
  /** Verbo da ação principal (ex.: "Salvar", "Enviar convite", "Excluir"). */
  confirmLabel: ReactNode;
  /** Clique na ação principal; com `form`, ela envia esse formulário (Enter também). */
  onConfirm?: () => void;
  form?: string;
  loading?: boolean;
  disabled?: boolean;
  /** Ação destrutiva: o botão principal fica vermelho. */
  danger?: boolean;
  /** Ação secundária à esquerda do rodapé (ex.: excluir). */
  start?: ReactNode;
}

/**
 * Rodapé padrão dos modais e das gavetas: "Cancelar" só em texto (variante `cancel`) à esquerda do botão principal (azul, ou vermelho com
 * `danger`) e, opcionalmente, uma ação no início. É o rodapé do `FormModal`; os demais modais o usam em `footer`. No
 * celular os botões dividem a linha (regra do rodapé do `Modal`).
 */
export function ModalActions({
  onCancel,
  cancelLabel = 'Cancelar',
  cancelDisabled,
  cancelLoading,
  confirmLabel,
  onConfirm,
  form,
  loading,
  disabled,
  danger,
  start,
}: ModalActionsProps) {
  return (
    <>
      {start && <div className="mr-auto">{start}</div>}
      <ActionButton variant="cancel" onClick={onCancel} disabled={cancelDisabled} loading={cancelLoading}>
        {cancelLabel}
      </ActionButton>
      <ActionButton
        type={form ? 'submit' : 'button'}
        form={form}
        variant={danger ? 'destructive' : 'default'}
        loading={loading}
        disabled={disabled}
        onClick={onConfirm}
      >
        {confirmLabel}
      </ActionButton>
    </>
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
  /**
   * Ao mudar com o formulário aberto, o que está preenchido passa a ser a linha de base: o que uma etapa salvou sem
   * fechar (ex.: as notas da troca de versão) deixa de contar como alteração a descartar.
   */
  baselineKey?: string | number;
}

/**
 * Modal ou gaveta com formulário: "Cancelar" e o botão principal no rodapé fecham ou enviam o formulário do corpo
 * (Enter também envia). Pede confirmação antes de descartar o que foi digitado e não fecha enquanto salva. É o mesmo
 * componente nas confirmações com campos e nos cadastros do aplicativo e do Super Admin.
 */
export function FormModal({
  open,
  onClose,
  title,
  description,
  children,
  confirmLabel = 'Confirmar',
  onConfirm,
  loading,
  disabled,
  danger,
  placement = 'center',
  size,
  width,
  headerActions,
  footerStart,
  baselineKey,
}: FormModalProps) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const baseline = useRef('');
  const [dirty, setDirty] = useState(false);
  const signature = () =>
    JSON.stringify(
      Array.from(
        form.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          'input, select, textarea',
        ) ?? [],
      ).map((field) => [
        field.name || field.id,
        field.type,
        field.value,
        'checked' in field ? field.checked : undefined,
      ]),
    );
  // A linha de base é tirada quando o formulário monta (a cada abertura, ou quando `baselineKey` muda) e confirmada no
  // quadro seguinte, depois que campos com valor inicial assíncrono (máscaras, seletores) se acomodam.
  useLayoutEffect(() => {
    if (!open) return;
    baseline.current = signature();
    setDirty(false);
    const frame = requestAnimationFrame(() => {
      baseline.current = signature();
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, baselineKey]);
  const guard = useDraftGuard(open && dirty, !!loading);
  const changed = () => queueMicrotask(() => setDirty(signature() !== baseline.current));
  const requestClose = () => {
    if (!loading) void guard.close(onClose);
  };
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
        <ModalActions
          start={footerStart}
          onCancel={requestClose}
          cancelDisabled={loading}
          confirmLabel={confirmLabel}
          form={formId}
          loading={loading}
          disabled={disabled}
          danger={danger}
        />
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
