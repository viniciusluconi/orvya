import {
  cloneElement,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  Tooltip as TooltipRoot,
  TooltipContent,
  TooltipProvider as ShadTooltipProvider,
  TooltipTrigger,
} from '@orvya/ui/shadcn/tooltip';

export function TooltipProvider({ children }: { children: ReactNode }) {
  return <ShadTooltipProvider>{children}</ShadTooltipProvider>;
}

/** Espera que nunca se cumpre (o maior tempo aceito pelo navegador): sem texto, o mouse não abre a dica. */
const NEVER = 2 ** 31 - 1;

/** Foco, Escape e posicionamento ficam com o Tooltip do shadcn. */
/**
 * Props extras (ref e handlers de um gatilho `asChild` externo, como o do Dropdown) seguem para o elemento filho;
 * sem isso o menu ficaria sem âncora e não abriria.
 */
/**
 * `side` escolhe o lado da dica: em cima (o padrão) ou, no menu lateral recuado, à direita do alvo (o aviso do plano e o
 * lembrete da OAB), para não cobrir o item de cima.
 */
export function Tooltip({
  content,
  children,
  side = 'top',
  sideOffset,
  ...rest
}: {
  content?: ReactNode;
  children: ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Distância entre a ponta da seta e o alvo, em px (padrão 0: a seta encosta no alvo). */
  sideOffset?: number;
} & Record<string, unknown>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const hasContent = !!content;
  // O Radix só abre no primeiro movimento desde a entrada do mouse. Se ele já estava sobre o elemento quando o texto
  // chegou (o clique que desabilita o botão), esse movimento passou sem dica: o seguinte a abre aqui.
  const arriving = useRef(false);
  useEffect(() => {
    if (!hasContent) arriving.current = true;
  }, [hasContent]);
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    (rest.onPointerMove as ((event: PointerEvent<HTMLElement>) => void) | undefined)?.(event);
    if (!hasContent || !arriving.current || event.pointerType === 'touch') return;
    arriving.current = false;
    setOpen(true);
  };
  const props = children.props as { tabIndex?: number; 'aria-hidden'?: boolean; 'aria-describedby'?: string };
  const staticElement =
    typeof children.type === 'string' && ['span', 'time', 'h2', 'label', 'div'].includes(children.type);
  // O Radix gera a descrição do tooltip; preservamos também descrições de erro/ajuda do controle.
  const describedBy =
    [...new Set([props['aria-describedby'], open ? id : undefined].filter(Boolean))].join(' ') || undefined;
  // Sem texto, o elemento segue como veio, mas na mesma árvore: trocar de árvore quando a dica aparece ou some (o botão
  // que passa a dizer por que está desabilitado) recriaria o elemento e perderia o foco.
  const trigger = content
    ? cloneElement(children as ReactElement<{ tabIndex?: number; 'aria-describedby'?: string }>, {
        'aria-describedby': describedBy,
        ...(staticElement && props.tabIndex === undefined && !props['aria-hidden'] ? { tabIndex: 0 } : {}),
      })
    : children;
  const triggerProps = content
    ? { ...rest, 'aria-describedby': describedBy }
    : { ...rest, 'data-state': rest['data-state'] };
  return (
    <ShadTooltipProvider>
      <TooltipRoot
        open={open && !!content}
        onOpenChange={(next) => setOpen(next && !!content)}
        delayDuration={content ? undefined : NEVER}
      >
        <TooltipTrigger asChild {...triggerProps} onPointerMove={onPointerMove}>
          {trigger}
        </TooltipTrigger>
        {content && (
          <TooltipContent id={id} side={side} sideOffset={sideOffset}>
            {content}
          </TooltipContent>
        )}
      </TooltipRoot>
    </ShadTooltipProvider>
  );
}
