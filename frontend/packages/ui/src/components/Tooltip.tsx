import { cloneElement, useId, useState, type ReactElement, type ReactNode } from 'react';
import { Slot } from 'radix-ui';
import {
  Tooltip as TooltipRoot,
  TooltipContent,
  TooltipProvider as ShadTooltipProvider,
  TooltipTrigger,
} from '@orvya/ui/shadcn/tooltip';

export function TooltipProvider({ children }: { children: ReactNode }) {
  return <ShadTooltipProvider>{children}</ShadTooltipProvider>;
}

/** Foco, Escape e posicionamento ficam com o Tooltip do shadcn. */
/**
 * Props extras (ref e handlers de um gatilho `asChild` externo, como o do Dropdown) seguem para o elemento filho;
 * sem isso o menu ficaria sem âncora e não abriria.
 */
export function Tooltip({ content, children, ...rest }: { content?: ReactNode; children: ReactElement } & Record<string, unknown>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  if (!content) return <Slot.Root {...rest}>{children}</Slot.Root>;
  const props = children.props as { tabIndex?: number; 'aria-hidden'?: boolean; 'aria-describedby'?: string };
  const staticElement = typeof children.type === 'string' && ['span', 'time', 'h2', 'label', 'div'].includes(children.type);
  // O Radix gera a descrição do tooltip; preservamos também descrições de erro/ajuda do controle.
  const describedBy = [...new Set([props['aria-describedby'], open ? id : undefined].filter(Boolean))].join(' ') || undefined;
  const trigger = cloneElement(children as ReactElement<{ tabIndex?: number; 'aria-describedby'?: string }>, {
    'aria-describedby': describedBy,
    ...(staticElement && props.tabIndex === undefined && !props['aria-hidden'] ? { tabIndex: 0 } : {}),
  });
  return (
    <ShadTooltipProvider>
      <TooltipRoot open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild {...rest} aria-describedby={describedBy}>{trigger}</TooltipTrigger>
        <TooltipContent id={id} side="top">{content}</TooltipContent>
      </TooltipRoot>
    </ShadTooltipProvider>
  );
}
