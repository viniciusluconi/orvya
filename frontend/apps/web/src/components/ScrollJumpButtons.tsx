import { useEffect, useState } from 'react';
import { Icon } from '@orvya/ui';
import { Button } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';

/** Distância (px) das bordas da página a partir da qual o botão daquele lado deixa de aparecer. */
const EDGE = 200;

type Edges = { top: boolean; bottom: boolean };

function readEdges(): Edges {
  const { scrollTop, scrollHeight, clientHeight } = document.documentElement;
  const scrollable = scrollHeight - clientHeight > EDGE;
  return {
    top: scrollable && scrollTop > EDGE,
    bottom: scrollable && scrollHeight - clientHeight - scrollTop > EDGE,
  };
}

const behavior = (): ScrollBehavior => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/**
 * Atalhos flutuantes para o topo e o final da página: perto do topo só aparece "ir ao final",
 * perto do final só "ir ao topo"; no meio, os dois. Páginas curtas não mostram nenhum.
 */
export function ScrollJumpButtons() {
  const [edges, setEdges] = useState<Edges>({ top: false, bottom: false });

  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setEdges((prev) => {
        const next = readEdges();
        return prev.top === next.top && prev.bottom === next.bottom ? prev : next;
      }));
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    // A altura muda com a rota e com dados carregados depois da rolagem.
    const observer = new ResizeObserver(update);
    observer.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer.disconnect();
    };
  }, []);

  if (!edges.top && !edges.bottom) return null;
  // O botão oculto só fica invisível, para o outro não mudar de lugar.
  const circle = 'size-9 rounded-full shadow-none print:hidden [&_:is(svg,[data-symbol])]:size-6';
  return (
    // No celular só o "ir ao topo", rente ao canto (acima da área segura): o par de botões cobria as ações dos cartões.
    <div data-scroll-jump className="fixed right-4 bottom-14 z-40 flex flex-col gap-2 max-md:bottom-[calc(1rem+env(safe-area-inset-bottom))]">
      <Button
        type="button"
        size="icon-sm"
        aria-label="Ir para o topo"
        className={cn(circle, !edges.top && 'invisible')}
        onClick={() => window.scrollTo({ top: 0, behavior: behavior() })}
      >
        <Icon name="keyboard_arrow_up" />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        aria-label="Ir para o final"
        className={cn(circle, 'max-md:hidden', !edges.bottom && 'invisible')}
        onClick={() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: behavior() })}
      >
        <Icon name="keyboard_arrow_down" />
      </Button>
    </div>
  );
}
