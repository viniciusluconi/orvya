import {
  createContext,
  forwardRef,
  useContext,
  type AnchorHTMLAttributes,
  type ComponentType,
  type ReactNode,
  type Ref,
} from 'react';
import { ArrowLeft } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';

/** Componente de link do roteador do aplicativo (ex.: `Link` do react-router), recebido por `LinkProvider`. */
export type RouteLinkComponent = ComponentType<
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
    to: string;
    ref?: Ref<HTMLAnchorElement>;
    children?: ReactNode;
  }
>;

const LinkContext = createContext<RouteLinkComponent | null>(null);

/**
 * Liga os links do design system ao roteador do aplicativo, sem que `packages/ui` dependa dele. Sem provedor (testes
 * isolados, telas sem roteador), os links viram `<a href>` comuns.
 */
export function LinkProvider({
  component,
  children,
}: {
  component: RouteLinkComponent;
  children: ReactNode;
}) {
  return <LinkContext.Provider value={component}>{children}</LinkContext.Provider>;
}

/** Link de navegação interna: usa o roteador do aplicativo quando há `LinkProvider`. */
export const RouteLink = forwardRef<
  HTMLAnchorElement,
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }
>(function RouteLink({ to, ...props }, ref) {
  const Component = useContext(LinkContext);
  if (Component) return <Component ref={ref} to={to} {...props} />;
  return <a ref={ref} href={to} {...props} />;
});

/** Volta para a tela de origem (listagem ou área) acima do cabeçalho da página, igual no aplicativo, no painel e no portal. */
export function BackLink({ to, label, className }: { to: string; label: string; className?: string }) {
  return (
    <RouteLink
      to={to}
      data-slot="back-link"
      className={cn(
        'mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground no-underline hover:text-foreground focus-visible:text-foreground',
        className,
      )}
    >
      <ArrowLeft size="sm" className="shrink-0" aria-hidden />
      {label}
    </RouteLink>
  );
}
