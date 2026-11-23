import { FeedbackCtx } from './feedbackContext';
import {
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { toast as sonner, type ToasterProps } from 'sonner';
import { Toaster } from '@orvya/ui/shadcn/sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@orvya/ui/shadcn/alert-dialog';
import { Input } from '@orvya/ui/shadcn/input';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { TooltipProvider } from './Tooltip';

// ---------------- Toast (doc 02 §4.6) ----------------
export type ToastId = string | number;
export type ToastAction = { label: string; onClick: () => void };
export type ToastTone = 'success' | 'error' | 'warning' | 'info';
/** Canto da tela em que os avisos aparecem. */
export type ToastPosition = NonNullable<ToasterProps['position']>;

export interface ToastOptions {
  /** Identificação estável: um aviso com o mesmo `id` substitui o anterior (processando → resultado). */
  id?: ToastId;
  description?: ReactNode;
  action?: ToastAction;
  /** Oferece "Tentar novamente" (erros e resultados parciais). */
  retry?: () => void;
  duration?: number;
}

/** Resultado de uma operação com o tom escolhido pelo próprio resultado (ex.: sucesso parcial → atenção). */
export interface ToastResult {
  tone: ToastTone;
  message: ReactNode;
  description?: ReactNode;
  action?: ToastAction;
  retry?: () => void;
}

export interface ToastMessages<T> {
  /** Texto do aviso "processando", exibido assim que a operação começa. */
  loading: ReactNode;
  description?: ReactNode;
  success: ReactNode | ToastResult | ((data: T) => ReactNode | ToastResult);
  /** Sem `error`, mostra a mensagem amigável do erro (`errorMessage` do provedor). */
  error?: ReactNode | ((error: unknown) => ReactNode);
  retry?: () => void;
  /** Reaproveita um aviso já aberto (ex.: o "processando" criado antes de uma etapa anterior). */
  id?: ToastId;
}

export interface ToastApi {
  success: (m: ReactNode, options?: ToastOptions | ToastAction) => ToastId;
  error: (m: ReactNode, options?: ToastOptions | ToastAction) => ToastId;
  warning: (m: ReactNode, options?: ToastOptions | ToastAction) => ToastId;
  info: (m: ReactNode, options?: ToastOptions | ToastAction) => ToastId;
  /** Operação em andamento: ícone animado, sem fechamento automático até o resultado (mesmo `id`). */
  loading: (m: ReactNode, options?: Pick<ToastOptions, 'id' | 'description'>) => ToastId;
  /** Mostra o resultado no tom indicado por ele, substituindo o aviso `id`. */
  result: (result: ToastResult, options?: Pick<ToastOptions, 'id'>) => ToastId;
  dismiss: (id?: ToastId) => void;
  /**
   * Ciclo completo de uma operação no mesmo aviso: processando → sucesso/atenção/erro. Rejeita com o erro
   * original (já avisado) para o chamador decidir o fluxo; cancelamentos (`AbortError`) só fecham o aviso.
   */
  promise: <T>(task: Promise<T> | (() => Promise<T>), messages: ToastMessages<T>) => Promise<T>;
}

/** Duração de cada tom: erros e atenções ficam mais tempo para leitura; o "processando" não fecha sozinho. */
const TOAST_DURATION: Record<ToastTone, number> = { success: 4000, info: 5000, warning: 7000, error: 8000 };

const isToastAction = (o: ToastOptions | ToastAction | undefined): o is ToastAction => !!o && 'onClick' in o;
const isToastResult = (o: unknown): o is ToastResult =>
  !!o && typeof o === 'object' && !isValidElement(o) && 'tone' in o && 'message' in o;
export const isAbortError = (e: unknown) => !!e && typeof e === 'object' && (e as { name?: unknown }).name === 'AbortError';

// ---------------- Confirmação (doc 02 §4.5) ----------------
export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  warning?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** Exige digitar este texto para confirmar (ações irreversíveis de alto impacto). */
  typeToConfirm?: string;
  accent?: string;
}

const DEFAULT_ERROR_MESSAGE = 'Não foi possível concluir a operação. Tente novamente.';

export function FeedbackProvider({
  children,
  errorMessage = () => DEFAULT_ERROR_MESSAGE,
}: {
  children: ReactNode;
  /** Mensagem amigável (sem detalhes técnicos) para erros sem texto próprio em `toast.promise`. */
  errorMessage?: (error: unknown) => ReactNode;
}) {
  const toasterId = useId();
  const [toastPosition, setToastPosition] = useState<ToastPosition | undefined>();
  const seq = useRef(0);
  const toastSeq = useRef(0);
  const describeError = useRef(errorMessage);
  describeError.current = errorMessage;
  const pending = useRef<((value: boolean) => void) | null>(null);
  useEffect(
    () => () => {
      pending.current?.(false);
    },
    [],
  );
  const toast = useMemo<ToastApi>(() => {
    const show = (tone: ToastTone, message: ReactNode, second?: ToastOptions | ToastAction): ToastId => {
      const o: ToastOptions = isToastAction(second) ? { action: second } : (second ?? {});
      const action = o.action ?? (o.retry ? { label: 'Tentar novamente', onClick: o.retry } : undefined);
      // As chaves vão sempre explícitas: ao reaproveitar o `id`, nada do aviso anterior (descrição, ação) fica para trás.
      return sonner[tone](message, {
        toasterId,
        id: o.id ?? `toast-${++toastSeq.current}`,
        description: o.description,
        action: action ? { label: action.label, onClick: action.onClick } : undefined,
        // Com ação (Desfazer, Tentar novamente), o aviso fica ao menos 10 s: dá tempo de alcançá-la pelo teclado ou leitor de tela.
        duration: o.duration ?? (action ? Math.max(TOAST_DURATION[tone], 10_000) : TOAST_DURATION[tone]),
      });
    };
    const api: ToastApi = {
      success: (message, options) => show('success', message, options),
      error: (message, options) => show('error', message, options),
      warning: (message, options) => show('warning', message, options),
      info: (message, options) => show('info', message, options),
      loading: (message, options = {}) =>
        sonner.loading(message, {
          toasterId,
          id: options.id ?? `toast-${++toastSeq.current}`,
          description: options.description,
          action: undefined,
          duration: Infinity,
        }),
      result: ({ tone, message, ...rest }, options = {}) => show(tone, message, { ...rest, id: options.id }),
      dismiss: (id) => { sonner.dismiss(id); },
      promise: async (task, m) => {
        const id = api.loading(m.loading, { id: m.id, description: m.description });
        try {
          const data = await (typeof task === 'function' ? task() : task);
          const out = typeof m.success === 'function' ? m.success(data) : m.success;
          if (isToastResult(out)) api.result(out, { id });
          else if (out === null || out === undefined || out === false) api.dismiss(id); // o chamador mostra outro desfecho
          else api.success(out, { id });
          return data;
        } catch (error) {
          if (isAbortError(error)) api.dismiss(id);
          else api.error(typeof m.error === 'function' ? m.error(error) : (m.error ?? describeError.current(error)), { id, retry: m.retry });
          throw error;
        }
      },
    };
    return api;
  }, [toasterId]);

  const [dialog, setDialog] = useState<(ConfirmOptions & { id: number }) | null>(null);
  const [open, setOpen] = useState(false);
  const confirm = useCallback(
    (o: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        pending.current?.(false);
        pending.current = resolve;
        setDialog({ ...o, id: ++seq.current });
        setOpen(true);
      }),
    [],
  );
  const close = (v: boolean) => {
    pending.current?.(v);
    pending.current = null;
    setOpen(false);
  };
  const ctx = useRef({ toast, confirm, setToastPosition }).current;

  return (
    <FeedbackCtx.Provider value={ctx}>
      <TooltipProvider>
        {children}
        {/* No celular os avisos ocupam a largura toda: sobem 80 px para não cobrir o rodapé dos modais e das gavetas, onde
            fica o botão principal (Salvar, Tentar novamente). */}
        <Toaster id={toasterId} position={toastPosition} mobileOffset={{ bottom: '5rem' }} closeButton visibleToasts={4} toastOptions={{ closeButtonAriaLabel: "Fechar aviso" }} containerAriaLabel="Notificações" />
        {dialog && <ConfirmDialog key={dialog.id} {...dialog} open={open} onConfirm={() => close(true)} onCancel={() => close(false)} />}
      </TooltipProvider>
    </FeedbackCtx.Provider>
  );
}

export interface ConfirmDialogProps extends Omit<ConfirmOptions, 'accent'> {
  open: boolean;
  /** Ação em andamento: o diálogo continua aberto, com o botão principal carregando e sem fechar, até a tela fechá-lo. */
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmação única do aplicativo, do Super Admin e do portal: título, mensagem, aviso opcional (em cinza) e, nas ações
 * irreversíveis de alto impacto, o texto a digitar. "Cancelar" à esquerda do botão principal (vermelho com `danger`),
 * como no rodapé dos modais. É o desenho do `useConfirm`; a tela usa este componente quando a ação continua com o
 * diálogo aberto (`loading`). Confirmações com campos (motivo, senha, escolha) usam o `FormModal`.
 */
export function ConfirmDialog({ open, title, message, warning, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger, typeToConfirm, loading, onConfirm, onCancel }: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  useEffect(() => { if (open) setTyped(''); }, [open]);
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next && !loading) onCancel(); }}>
      <AlertDialogContent
        role="dialog"
        data-overlay-layer=""
        aria-busy={loading || undefined}
        {...(message ? {} : { 'aria-describedby': undefined })}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {typeof message === 'string' ? (
            <AlertDialogDescription>{message}</AlertDialogDescription>
          ) : (
            message && (
              <AlertDialogDescription asChild>
                <div>{message}</div>
              </AlertDialogDescription>
            )
          )}
        </AlertDialogHeader>
        {warning && (
          <div data-slot="confirm-warning" className="rounded-md bg-muted px-4 py-3 text-sm text-foreground">
            {warning}
          </div>
        )}
        {typeToConfirm && (
          <div className="grid gap-2 text-sm">
            <p className="m-0">
              Digite <strong>{typeToConfirm}</strong> para confirmar:
            </p>
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              aria-label="Texto de confirmação"
              autoComplete="off"
              disabled={loading}
            />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            variant={danger ? 'destructive' : 'default'}
            disabled={loading || (!!typeToConfirm && typed.trim() !== typeToConfirm)}
            aria-busy={loading || undefined}
            onClick={(event) => {
              // A tela decide quando fechar (o Radix fecharia o diálogo no clique).
              event.preventDefault();
              onConfirm();
            }}
          >
            {loading && <Spinner role={undefined} aria-label={undefined} aria-hidden />}
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const useFeedback = () => {
  const c = useContext(FeedbackCtx);
  if (!c) throw new Error('FeedbackProvider ausente');
  return c;
};
export const useToast = () => useFeedback().toast;
export const useConfirm = () => useFeedback().confirm;

/**
 * Muda o canto dos avisos enquanto o componente estiver montado (ao desmontar, volta ao padrão, inferior direito).
 * Uma área com gavetas à direita usa o canto inferior esquerdo: assim um aviso não cobre o rodapé da gaveta, onde
 * fica o botão principal.
 */
export function useToastPosition(position: ToastPosition) {
  const { setToastPosition } = useFeedback();
  useEffect(() => {
    setToastPosition(position);
    return () => setToastPosition(undefined);
  }, [setToastPosition, position]);
}
