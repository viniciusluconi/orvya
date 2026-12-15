import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Button, IconButton } from './Button';
import { useToast, type ToastApi, type ToastId } from './Feedback';
import { Icon, type IconName } from './Icon';
import { cn } from '../lib/utils';

/** Aviso de falha da cópia, o mesmo em todas as telas (inclusive quando o navegador nega a permissão). */
export const COPY_FAILED_MESSAGE = 'Não foi possível copiar. Selecione o texto e copie manualmente.';

/**
 * Copia para a área de transferência com o aviso único de sucesso ou falha. Com `toastId`, conclui o aviso
 * "processando" que buscou o texto (ex.: um link gerado pela API). Devolve se a cópia foi aceita pelo navegador.
 */
export async function copyText(
  text: string,
  toast: Pick<ToastApi, 'success' | 'error'>,
  message = 'Copiado.',
  toastId?: ToastId,
) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message, { id: toastId });
    return true;
  } catch {
    toast.error(COPY_FAILED_MESSAGE, { id: toastId });
    return false;
  }
}

/**
 * Só ícone: botão e ícone com 12 px em todo o app (27/11/2026), sem o padding dos botões. A camada invisível dá 24 px de
 * área de clique (36 px no toque) sem mudar o desenho.
 */
const ICON_ONLY =
  "relative size-3! min-w-0 p-0 [&_:is(svg,[data-symbol])]:size-3! after:absolute after:-inset-1.5 after:content-[''] pointer-coarse:after:-inset-3";

/** Tempo em que o botão mostra o ✓ depois de copiar. */
export const COPY_DONE_MS = 1500;

/**
 * Botão de copiar, o mesmo no aplicativo, no Super Admin e no portal: só ícone (`iconOnly`, com o rótulo como nome
 * acessível e dica) ou com texto, ao lado do valor copiado. Depois da cópia aceita, o ícone vira `copy-check` por um instante e o
 * aviso `message` confirma; a falha mostra a alternativa manual. Sem `text` (e sem `disabled`), não aparece.
 */
export function CopyButton({
  text,
  label = 'Copiar',
  message,
  iconOnly,
  icon: symbol = 'copy',
  variant,
  size,
  block,
  disabled,
  className,
}: {
  text: string | null | undefined;
  /** Texto do botão (ou nome acessível e dica, com `iconOnly`). */
  label?: string;
  /** Aviso de sucesso; o padrão é "Copiado.". */
  message?: string;
  iconOnly?: boolean;
  /** Ícone antes da cópia; `copy` em todo o app, inclusive no número do processo (15/12/2026). */
  icon?: IconName;
  variant?: ComponentProps<typeof Button>['variant'];
  size?: ComponentProps<typeof Button>['size'];
  block?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!text && disabled === undefined) return null;
  const copy = async () => {
    if (!text) return;
    if (await copyText(text, toast, message)) {
      setDone(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), COPY_DONE_MS);
    }
  };
  const icon = <Icon name={done ? 'copy-check' : symbol} />;
  const off = disabled || !text;
  if (iconOnly)
    return (
      <IconButton
        label={label}
        variant={variant}
        size={size}
        disabled={off}
        className={cn(ICON_ONLY, className)}
        onClick={copy}
        data-copied={done || undefined}
      >
        {icon}
      </IconButton>
    );
  return (
    <Button
      variant={variant ?? 'outline'}
      size={size}
      block={block}
      icon={icon}
      disabled={off}
      className={className}
      onClick={copy}
      data-copied={done || undefined}
    >
      {label}
    </Button>
  );
}
