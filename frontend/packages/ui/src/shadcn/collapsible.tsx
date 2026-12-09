'use client';

import * as React from 'react';
import { Collapsible as CollapsiblePrimitive } from 'radix-ui';

function Collapsible({ ...props }: React.ComponentProps<typeof CollapsiblePrimitive.Root>) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />;
}

function CollapsibleTrigger({
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleTrigger>) {
  return <CollapsiblePrimitive.CollapsibleTrigger data-slot="collapsible-trigger" {...props} />;
}

/**
 * Painel que continua montado depois de fechado: só recebe `hidden` quando a transição de fechamento termina (ou na
 * hora, sem animação). Enquanto fecha, fica `inert`, fora do foco e da leitura. O `data-state` vem do Radix (`asChild`).
 */
function KeptPanel({ ref, ...props }: React.ComponentProps<'div'> & { 'data-state'?: string }) {
  const panel = React.useRef<HTMLDivElement | null>(null);
  const closed = props['data-state'] === 'closed';
  const [hidden, setHidden] = React.useState(closed);
  if (!closed && hidden) setHidden(false);
  // Depois dos efeitos de layout do Radix, que suspendem e devolvem a animação do painel.
  React.useEffect(() => {
    const element = panel.current;
    if (!closed || !element) return;
    const { animationName } = getComputedStyle(element);
    if (!animationName || animationName === 'none' || !element.getClientRects().length) {
      setHidden(true);
      return;
    }
    const finish = (event: AnimationEvent) => {
      if (event.target === element) setHidden(true);
    };
    element.addEventListener('animationend', finish);
    element.addEventListener('animationcancel', finish);
    return () => {
      element.removeEventListener('animationend', finish);
      element.removeEventListener('animationcancel', finish);
    };
  }, [closed]);
  return (
    <div
      {...props}
      ref={(element) => {
        panel.current = element;
        if (typeof ref === 'function') return ref(element);
        if (ref) ref.current = element;
      }}
      hidden={closed && hidden}
      inert={closed}
    />
  );
}

/**
 * Conteúdo recolhível com transição de altura ao abrir e fechar (styles/global.css). `className` vai para o conteúdo, por
 * dentro do painel animado, para o respiro também recolher. `keepMounted` mantém o conteúdo no DOM enquanto fechado.
 */
function CollapsibleContent({
  className,
  children,
  keepMounted,
  ...props
}: Omit<React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleContent>, 'asChild' | 'forceMount'> & {
  keepMounted?: boolean;
}) {
  const content = (
    <div className="min-h-0 min-w-0">
      <div className={className}>{children}</div>
    </div>
  );
  return (
    <CollapsiblePrimitive.CollapsibleContent
      data-slot="collapsible-content"
      {...props}
      asChild={keepMounted}
      forceMount={keepMounted ? true : undefined}
    >
      {keepMounted ? <KeptPanel>{content}</KeptPanel> : content}
    </CollapsiblePrimitive.CollapsibleContent>
  );
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
